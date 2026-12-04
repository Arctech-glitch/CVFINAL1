import { Buffer } from 'node:buffer';
import mammoth from 'mammoth';
import { resolveRuntimeEnv } from './env.mjs';

export const PROMPT = `You are extracting CV data from a person's documents (marksheets, degrees, certificates, an old CV).
Return ONLY a JSON object with exactly these keys:
{"name":"","title":"","email":"","phone":"","location":"","link":"","summary":"","skills":"comma separated","languages":"comma separated",
"education":[{"degree":"","institution":"","year":"","score":""}],
"experience":[{"role":"","company":"","period":"","details":""}],
"certifications":[{"name":"","issuer":"","year":""}]}
Rules: use only facts visible in the documents, never invent. Use "" when unknown.
Education: one entry per qualification (10th, 12th, graduation...), newest first, with board/university and marks/percentage/CGPA.
If an old CV is present, reuse its experience and skills. If no summary exists, write a short 2-sentence summary strictly from the facts.
Keep the document's language.`;

export const MAX_BYTES = 4 * 1024 * 1024;
export const MAX_FILES = 12;

const MIME = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

export async function handleExtractRequest(request, options = {}) {
  if (request.method !== 'POST') {
    return json({ error: 'Use POST with multipart files.' }, 405);
  }

  const env = resolveRuntimeEnv(options.env);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const key = env.GEMINI_API_KEY;
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash';

  if (!key) {
    return json({ error: 'Server configuration: GEMINI_API_KEY missing.' }, 503);
  }

  let files;
  try {
    files = (await request.formData()).getAll('files');
  } catch {
    return json({ error: 'Invalid multipart form data.' }, 400);
  }

  if (
    !files.length ||
    files.length > MAX_FILES ||
    files.some((f) => typeof f === 'string' || !f || !f.size)
  ) {
    return json({ error: 'Upload 1–12 non-empty files.' }, 400);
  }

  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_BYTES) {
    return json({ error: 'Combined files must be 4 MB or less.' }, 413);
  }

  const parts = [{ text: PROMPT }];
  try {
    for (const f of files) {
      const ext = String(f.name || '').toLowerCase().split('.').pop();
      const buffer = Buffer.from(await f.arrayBuffer());
      if (ext === 'docx') {
        const { value } = await mammoth.extractRawText({ buffer });
        parts.push({ text: `--- ${f.name} ---\n${value}` });
      } else if (Object.hasOwn(MIME, ext)) {
        parts.push({ inline_data: { mime_type: MIME[ext], data: buffer.toString('base64') } });
      } else if (['txt', 'json'].includes(ext)) {
        parts.push({ text: `--- ${f.name} ---\n${buffer.toString('utf8')}` });
      } else {
        return json({ error: 'Unsupported file type.' }, 400);
      }
    }

    const r = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
        }),
        signal: AbortSignal.timeout(48000),
      }
    );

    if (!r.ok) {
      console.error('Gemini request failed with status', r.status);
      return json(
        {
          error:
            r.status === 429
              ? 'Gemini quota exceeded. Try again later.'
              : `Gemini request failed (${r.status}). Check API key and model configuration.`,
        },
        r.status === 429 ? 429 : 502
      );
    }

    const j = await r.json();
    const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const data = JSON.parse(text.replace(/^```json|```$/g, '').trim());
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid extraction response');
    }
    return json(data);
  } catch (e) {
    console.error('Extraction failed:', e?.name || 'Error');
    return json(
      {
        error:
          e?.name === 'TimeoutError'
            ? 'Extraction timed out. Try fewer or smaller files.'
            : 'Document extraction failed. Check document format and try again.',
      },
      e?.name === 'TimeoutError' ? 504 : 500
    );
  }
}

export default async function extractHandler(request, options = {}) {
  return handleExtractRequest(request, options);
}
