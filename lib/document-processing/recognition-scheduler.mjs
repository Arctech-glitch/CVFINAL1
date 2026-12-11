// No document content, filenames, credentials or provider response bodies are logged.
export class RecognitionError extends Error {
  constructor(code, status, message, { upstreamStatus = 0, retryable = false, stop = false } = {}) {
    super(message); this.code = code; this.status = status;
    this.upstreamStatus = upstreamStatus; this.retryable = retryable; this.stop = stop;
  }
}
export const deadlineError = () => new RecognitionError('recognition-timeout', 504, 'Document recognition timed out. Retry the affected files.', { retryable: true });
export const networkError = () => new RecognitionError('provider-network', 502, 'AI service connection failed. Retry the affected files.', { retryable: true });
export function providerError(status) {
  if (status === 429) return new RecognitionError('provider-rate-limit', 429, 'AI quota or rate limit reached. Retry later.', { upstreamStatus: status, stop: true });
  if ([401, 403, 404].includes(status)) return new RecognitionError('provider-configuration', 503, 'AI service configuration is unavailable. Contact support.', { upstreamStatus: status, stop: true });
  if ([408, 500, 502, 503, 504].includes(status)) return new RecognitionError('provider-unavailable', 502, 'AI service is temporarily unavailable. Retry the affected files.', { upstreamStatus: status, retryable: true });
  return new RecognitionError('provider-rejected', 502, 'AI service rejected this document request.', { upstreamStatus: status });
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const weight = doc => (doc.part?.inline_data?.data?.length || 0) + 3 * (doc.part?.text?.length || 0) + 128;
export function groupDocuments(documents, maxBytes = 1_000_000, maxMedia = 3) {
  const groups = []; let group = [], bytes = 0, media = 0;
  for (const doc of documents) {
    const size = weight(doc), isMedia = Number(Boolean(doc.part?.inline_data));
    if (group.length && (bytes + size > maxBytes || media + isMedia > maxMedia)) {
      groups.push(group); group = []; bytes = 0; media = 0;
    }
    group.push(doc); bytes += size; media += isMedia;
  }
  if (group.length) groups.push(group);
  return groups;
}
// Sequential groups avoid bursting RPM. Preserve every completed result, including explicit null facts.
// At most 18 provider calls per user request, including retries. Deadline covers the entire operation.
export async function runRecognition(documents, generate, options = {}) {
  const { totalMs = 120_000, attemptMs = 40_000, maxCalls = 18,
    pause = sleep, now = Date.now, random = Math.random, log = console.warn, batchBytes = 1_000_000 } = options;
  const end = now() + totalMs;
  const recognized = new Map(), failures = new Map();
  Object.defineProperty(recognized, 'failures', { value: failures });
  let calls = 0, stopped = null;
  const incomplete = () => new RecognitionError('recognition-incomplete', 422, 'AI could not read this document. Retry or upload a clearer copy.');
  const budget = () => new RecognitionError('recognition-budget', 504, 'Processing limit reached. Retry the remaining files.');
  const mark = (docs, error) => { for (const d of docs) if (!recognized.has(d.index)) failures.set(d.index, error); };
  async function attempt(docs) {
    const remaining = end - now();
    if (stopped) throw stopped;
    if (calls >= maxCalls || remaining <= 0) throw (stopped = budget());
    calls++;
    const started = now(), signal = AbortSignal.timeout(Math.max(1, Math.min(attemptMs, remaining)));
    try { return await generate(docs, signal); }
    catch (error) {
      const safe = error instanceof RecognitionError ? error : networkError();
      log('cvforge.recognition', JSON.stringify({ code: safe.code, upstreamStatus: safe.upstreamStatus, files: docs.length, attempt: calls, durationMs: Math.max(0, now() - started) }));
      if (safe.stop) stopped = safe;
      throw safe;
    }
  }
  async function process(docs, retrySingle = true) {
    if (!docs.length) return;
    let response, failure;
    try { response = await attempt(docs); }
    catch (error) { failure = error; }
    if (response instanceof Map) {
      for (const d of docs) if (response.has(d.index)) {
        recognized.set(d.index, response.get(d.index)); failures.delete(d.index);
      }
    }
    const missing = docs.filter(d => !recognized.has(d.index));
    if (!missing.length) return;
    if (stopped) { mark(missing, stopped); return; }
    if (failure && !failure.retryable) { mark(missing, failure); return; }
    if (failure?.retryable) {
      const delay = 500 + Math.floor(random() * 500);
      if (end - now() <= delay) { mark(missing, failure); return; }
      await pause(delay);
    }
    if (docs.length > 1) {
      // A rejected/incomplete batch is retried only for missing indices, one at a time.
      for (const doc of missing) await process([doc]);
    } else if (failure?.retryable && retrySingle) {
      await process(missing, false);
    } else { mark(missing, failure || incomplete()); }
  }
  for (const group of groupDocuments(documents, batchBytes)) await process(group);
  return recognized;
}
