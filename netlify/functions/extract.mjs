import mammoth from 'mammoth';
import { getExtractionPrompt } from '../lib/prompt-service.mjs';
import { composePrompt, cleanExtraction } from '../lib/extraction-policy.mjs';
const MAX_BYTES = 4 * 1024 * 1024;
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
export default async function extract(request) {
  if (request.method !== 'POST') return json({ error: 'Use POST with multipart files.' }, 405);
  const key = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  if (!key) return json({ error: 'Server configuration: GEMINI_API_KEY missing.' }, 503);
  let files;
  try { files = (await request.formData()).getAll('files'); }
  catch { return json({ error: 'Invalid multipart form data.' }, 400); }
  if (!files.length || files.length > 12 || files.some(f => typeof f === 'string' || !f.size)) return json({ error: 'Upload 1–12 non-empty files.' }, 400);
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_BYTES) return json({ error: 'Combined files must be 4 MB or less.' }, 413);
  const active = await getExtractionPrompt();
  const parts = [{ text: composePrompt(active.text) }];
  try {
    for (const f of files) {
      const ext = f.name.toLowerCase().split('.').pop();
      const buffer = Buffer.from(await f.arrayBuffer());
      if (ext === 'docx') {
        const { value } = await mammoth.extractRawText({ buffer });
        parts.push({ text: `--- ${f.name} ---\n${value}` });
      } else if (Object.hasOwn(MIME, ext)) {
        parts.push({ inline_data: { mime_type: MIME[ext], data: buffer.toString('base64') } });
      } else if (['txt', 'json'].includes(ext)) {
        parts.push({ text: `--- ${f.name} ---\n${buffer.toString('utf8')}` });
      } else return json({ error: 'Unsupported file type.' }, 400);
    }
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } }),
      signal: AbortSignal.timeout(48000)
    });
    if (!r.ok) {
      console.error('Gemini request failed with status', r.status);
      return json({ error: r.status === 429 ? 'Gemini quota exceeded. Try again later.' : `Gemini request failed (${r.status}). Check API key and model configuration.` }, r.status === 429 ? 429 : 502);
    }
    const j = await r.json();
    const text = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    const data = JSON.parse(text.replace(/^```json|```$/g, '').trim());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid extraction response');
    return json(cleanExtraction(data));
  } catch (e) {
    console.error('Extraction failed:', e.name);
    return json({ error: e.name === 'TimeoutError' ? 'Extraction timed out. Try fewer or smaller files.' : 'Document extraction failed. Check document format and try again.' }, e.name === 'TimeoutError' ? 504 : 500);
  }
}
