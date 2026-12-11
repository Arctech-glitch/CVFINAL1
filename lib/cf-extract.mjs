import { verifyFirebaseIdToken, requireVerifiedEmail } from './firebase-auth-verify.mjs';
import { createFirestoreClient } from './firestore-rest.mjs';
import { activePrompt } from './cf-prompt.mjs';
import { archiveDocuments, storageEnabled } from './cf-r2.mjs';
import { json, HttpError, boundedRequest } from './cf-security.mjs';
import { DOCUMENT_CATEGORIES, MAX_DOCUMENTS, MAX_DOCUMENT_BYTES, documentExtension } from '../public/js/document-formats.mjs';
import { mergeDocumentFacts } from '../public/js/document-merge.mjs';
import { DocumentError } from './document-processing/errors.mjs';
import { prepareDocument } from './document-processing/index.mjs';
import { recognizeDocuments } from './document-processing/gemini.mjs';
import { createTiming, scheduleTelemetry, recognitionBatchBytes } from './extraction-performance.mjs';

const rejected = (result, code, message) => Object.assign(result, { status: 'failed', code, message });
const runtime = {
  verifyUser: verifyFirebaseIdToken,
  createStore: createFirestoreClient,
  recognize: recognizeDocuments,
};

export async function extract(request, env, dependencies = runtime, waitUntil) {
  const timing = createTiming();
  try {
    const response = await extractInternal(request, env, dependencies, waitUntil, timing);
    response.headers.set('Server-Timing', timing.header());
    return response;
  } finally {
    console.info('cvforge.extract.timing', JSON.stringify(timing.summary()));
  }
}

async function extractInternal(request, env, { verifyUser, createStore, recognize }, waitUntil, timing) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const user = await timing.measure('auth', () => verifyUser(request.headers.get('authorization') || '', { env }));
  requireVerifiedEmail(user);
  if (request.headers.get('x-document-consent') !== 'yes') throw new HttpError(400, 'Explicit document processing consent required.');
  if (!/^multipart\/form-data;/i.test(request.headers.get('content-type') || '')) throw new HttpError(415, 'Expected multipart files.');
  const store = createStore({ env });
  const requestId = crypto.randomUUID();
  await timing.measure('admission', () => store.beginExtraction(user.uid, requestId, 10));
  try {
  const safe = await timing.measure('upload', () => boundedRequest(request, MAX_DOCUMENT_BYTES + 128 * 1024));
  let form;
  try {
    form = await timing.measure('multipart', () => safe.formData());
  } catch {
    throw new HttpError(400, 'Invalid multipart data.');
  }
  const files = form.getAll('files');
  uploadLimits(files);
  const categories = form.getAll('categories');
  const results = files.map((file, index) => ({
    index,
    format: documentExtension(file.name).slice(0, 12),
    category: categories.length === files.length && DOCUMENT_CATEGORIES.includes(categories[index]) ? categories[index] : 'other',
    status: 'validated',
  }));
  const prepared = [];
  // Parse sequentially so decompression memory is bounded by one document.
  for (const result of results) {
    try {
      prepared.push({ ...await timing.measure('parse', () => prepareDocument(files[result.index])), index: result.index, category: result.category });
    } catch (error) {
      if (error instanceof DocumentError) rejected(result, error.code, error.message);
      else rejected(result, 'document-read-failed', 'Unable to read this document.');
    }
  }
  if (!prepared.length) return json({ error: 'No readable documents remain.', processing: { files: results, succeeded: 0 } }, 422);

  const start = Date.now();
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
  let status = 'failed';
  let prompt;
  try {
    let providerFailure;
    const modelFiles = prepared.filter(doc => doc.part);
    let recognized = new Map();
    if (modelFiles.length) {
      try {
        if (!env.GEMINI_API_KEY || !/^[A-Za-z0-9_.-]+$/.test(model)) {
          throw new HttpError(503, 'AI document recognition is unavailable.');
        }
        prompt = await timing.measure('prompt', () => activePrompt(store));
        recognized = await timing.measure('recognition', () => recognize(modelFiles, { fetchImpl: fetch, beforeCall:()=>timing.measure('budget', () => store.reserveAI(env)), onTiming:(name,ms)=>timing.add(name,ms), batchBytes: recognitionBatchBytes(env), key: env.GEMINI_API_KEY, model, prompt: prompt.text, requestId }));
      } catch (error) {
        providerFailure = error instanceof HttpError ? error : new HttpError(502, 'Document recognition is unavailable. Retry the affected files.');
      }
    }

    const successful = [];
    for (const doc of prepared) {
      const facts = doc.facts || recognized.get(doc.index);
      const result = results[doc.index];
      if (facts) {
        result.status = 'processed';
        successful.push({ ...doc, facts });
      } else if (!recognized.has(doc.index)) {
        const failure = recognized.failures?.get(doc.index);
        const code = failure?.code === 'recognition-incomplete' ? 'recognition-failed' : failure?.code || 'recognition-failed';
        rejected(result, code, failure?.message || providerFailure?.message || 'Recognition could not read this file. Try again or upload a clearer copy.');
      } else {
        rejected(result, 'no-cv-content', 'No readable CV information was found in this document.');
      }
    }
    if (!successful.length) {
      const failure = providerFailure || [...(recognized.failures?.values() || [])].find(item => item.status !== 422) || recognized.failures?.values().next().value;
      return json({ error: failure?.message || 'No readable CV information was found.',
        processing: { files: results, succeeded: 0 } }, failure?.status || 422, { 'X-Request-ID': requestId });
    }

    const { data, warnings } = mergeDocumentFacts(successful.map(doc => doc.facts));
    const processing = { files: results, succeeded: successful.length, warnings };
    if(request.headers.get('x-save-extraction-consent')==='yes'){
      const id='ext_'+crypto.randomUUID().replaceAll('-','');
      await timing.measure('persist', () => store.createDocumentWriteOnly('extractions',id,{userId:user.uid,extractedData:sanitizeExtractedData(data),status:'extracted',promptVersionId:prompt?.id||'deterministic',requestId,provenance:'server'},['createdAt']));
      processing.extractionId=id;
    }
    if (successful.length === 1 && successful[0].cv) processing.cv = successful[0].cv;

    let archiveStatus = 'not-requested';
    if (request.headers.get('x-archive-consent') === 'yes') {
      archiveStatus = 'unavailable';
      if (storageEnabled(env)) {
        try {
          await timing.measure('archive', () => archiveDocuments(env.CV_DOCUMENTS, user.uid, successful.map(doc => files[doc.index])));
          archiveStatus = 'stored';
        } catch {
          archiveStatus = 'failed';
        }
      }
    }
    status = 'success';
    return json({ ...data, processing }, 200, {
      'X-Prompt-Version': prompt?.id || 'deterministic',
      'X-Archive-Status': archiveStatus,
      'X-Request-ID': requestId,
    });
  } finally {
    const record = { requestId, status, model: prompt ? model : 'deterministic',
      promptVersionId: prompt?.id || 'deterministic', durationMs: Date.now() - start };
    // Only telemetry is deferred; consented storage and lease release stay awaited.
    await scheduleTelemetry(waitUntil, () => store.createDocumentWriteOnly('extraction_logs', requestId, record, ['createdAt']));
  }
  } finally {try{await timing.measure('release', () => store.releaseExtraction(user.uid,requestId));}catch{console.warn("extraction lease cleanup pending");}}
}
import {uploadLimits} from './security/policy.mjs';
import {sanitizeExtractedData} from './sanitize.mjs';
