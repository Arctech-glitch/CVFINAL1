import mammoth from 'mammoth';
import { Buffer } from 'node:buffer';
import { extract } from '../../lib/cf-extract.mjs';
import { safeError } from '../../lib/cf-security.mjs';
import { prepareDocument } from '../../lib/document-processing/index.mjs';
import { recognizeDocuments } from '../../lib/document-processing/gemini.mjs';
import { archivePrefix, deleteArchivePage } from '../../lib/cf-r2.mjs';
import { fictionalGemini } from '../fixtures/documents/gemini.mjs';

const uid = 'fictional-worker-test';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/adapters') {
        const [file] = (await request.formData()).getAll('files');
        const result = await prepareDocument(file);
        return Response.json({ format: result.format, text: result.part?.text, mime: result.part?.inline_data?.mime_type, native: Boolean(result.cv) });
      }
      if (url.pathname === '/mammoth-legacy') {
        const [file] = (await request.formData()).getAll('files');
        try {
          await mammoth.extractRawText({ buffer: Buffer.from(await file.arrayBuffer()) });
          return Response.json({ code: 'accepted-buffer' });
        } catch (error) {
          return Response.json({ code: error.message === 'Could not find file in options' ? 'buffer-option-not-supported' : 'legacy-parser-error' });
        }
      }
      if (url.pathname === '/archive') {
        if (request.method === 'DELETE') return Response.json(await deleteArchivePage(env.CV_DOCUMENTS, uid));
        const page = await env.CV_DOCUMENTS.list({ prefix: await archivePrefix(uid) });
        const records = await Promise.all(page.objects.map(async ({ key }) => {
          const object = await env.CV_DOCUMENTS.get(key);
          return { key, size: object.size, contentType: object.httpMetadata.contentType, data: Buffer.from(await object.arrayBuffer()).toString('base64') };
        }));
        return Response.json(records);
      }
      if (request.headers.get('authorization') !== 'Bearer fictional-worker-test') return await extract(request, { ...env, FIREBASE_WEB_API_KEY: 'fictional' });
      return await extract(request, { ...env, R2_ARCHIVE_ENABLED: 'true', GEMINI_API_KEY: 'fictional' }, {
        verifyUser: async () => ({ uid, emailVerified: true }),
        createStore: () => ({
      acquireExtraction: async()=>{},releaseExtraction:async()=>{},reserveAI:async()=>{},
          getDocument: async () => null,
          consumeExtractionQuota: async () => {},
          createDocument: async () => {},
        }),
        recognize: (docs, options) => recognizeDocuments(docs, {
          ...options, fetchImpl: async (_, init) => fictionalGemini(JSON.parse(init.body)),
        }),
      });
    } catch (error) {
      if (url.pathname === '/adapters' && error.code) return Response.json({ code: error.code }, { status: 422 });
      return safeError(error);
    }
  },
};
