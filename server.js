require('dotenv').config();
const express = require('express');
const multer = require('multer');
const mammoth = require('mammoth');

const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
if (!KEY) { console.warn('Warning: GEMINI_API_KEY is not configured. Starting local server without document extraction.'); }

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 12 } });
app.use(express.static('public'));

const PROMPT = `You are extracting CV data from a person's documents (marksheets, degrees, certificates, an old CV).
Return ONLY a JSON object with exactly these keys:
{"name":"","title":"","email":"","phone":"","location":"","link":"","summary":"","skills":"comma separated","languages":"comma separated",
"education":[{"degree":"","institution":"","year":"","score":""}],
"experience":[{"role":"","company":"","period":"","details":""}],
"certifications":[{"name":"","issuer":"","year":""}]}
Rules: use only facts visible in the documents, never invent. Use "" when unknown.
Education: one entry per qualification (10th, 12th, graduation...), newest first, with board/university and marks/percentage/CGPA.
If an old CV is present, reuse its experience and skills. If no summary exists, write a short 2-sentence summary strictly from the facts.
Keep the document's language.`;

app.post('/api/extract', (req, res, next) => {
  if (!KEY) return res.status(503).json({ error: 'Server configuration: GEMINI_API_KEY missing.' });
  next();
}, upload.array('files'), async (req, res) => {
  try {
    if (!req.files?.length) return res.status(400).json({ error: 'Koi file nahi mili.' });
    const parts = [{ text: PROMPT }];
    for (const f of req.files) {
      const n = f.originalname.toLowerCase();
      if (n.endsWith('.docx')) {
        const { value } = await mammoth.extractRawText({ buffer: f.buffer });
        parts.push({ text: `--- ${f.originalname} ---\n${value}` });
      } else if (f.mimetype.startsWith('image/') || f.mimetype === 'application/pdf') {
        parts.push({ inline_data: { mime_type: f.mimetype, data: f.buffer.toString('base64') } });
      } else {
        parts.push({ text: `--- ${f.originalname} ---\n${f.buffer.toString('utf8')}` });
      }
    }
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || 'Gemini error');
    const text = j.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
    res.json(JSON.parse(text.replace(/^```json|```$/g, '').trim()));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Extract nahi ho paya: ' + e.message });
  }
});

app.get('/api/auth-config', async (req, res) => {
  try {
    const { getPublicAuthConfig } = await import('./lib/firebase-config.mjs');
    const result = getPublicAuthConfig(process.env);
    res.set('Cache-Control', 'no-store');
    if (result.error) return res.status(503).json({ configured: false, error: result.error });
    res.json(result);
  } catch (e) {
    console.error('Auth config error:', e.name);
    res.status(500).json({ configured: false, error: 'Failed to load auth configuration.' });
  }
});

app.get('/api/auth-session', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const { AuthVerificationError, verifyFirebaseIdToken } = await import('./lib/firebase-auth-verify.mjs');
    const user = await verifyFirebaseIdToken(req.get('authorization') || '', { env: process.env });
    res.json({ authenticated: true, user });
  } catch (e) {
    if (e && e.name === 'AuthVerificationError') {
      return res.status(e.status || 401).json({ authenticated: false, error: e.message, code: e.code });
    }
    console.error('Auth session error:', e?.name || 'Error');
    res.status(500).json({ authenticated: false, error: 'Authentication verification failed.' });
  }
});

async function forwardToWebHandler(req, res, modulePath, exportName) {
  try {
    const mod = await import(modulePath);
    const handler = mod[exportName];
    const url = `http://localhost${req.originalUrl}`;
    const hasBody = !['GET', 'HEAD'].includes(req.method);
    const rawBody = hasBody && typeof req.body === 'string' ? req.body : undefined;
    const webReq = new Request(url, {
      method: req.method,
      headers: {
        ...(req.get('authorization') ? { authorization: req.get('authorization') } : {}),
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
      },
      ...(rawBody !== undefined ? { body: rawBody } : {}),
    });
    const webRes = await handler(webReq, { env: process.env });
    res.set('Cache-Control', webRes.headers.get('cache-control') || 'no-store');
    res.status(webRes.status).type('application/json').send(await webRes.text());
  } catch (e) {
    console.error('Firestore route error:', e?.name || 'Error');
    res.status(500).json({ error: 'Cloud Firestore request failed.' });
  }
}

const rawJsonText = express.text({ type: '*/*', limit: '600kb' });
app.all('/api/user', rawJsonText, (req, res) => forwardToWebHandler(req, res, './netlify/functions/user.mjs', 'handleUserRequest'));
app.all('/api/cvs', rawJsonText, (req, res) => forwardToWebHandler(req, res, './netlify/functions/cvs.mjs', 'handleCvsRequest'));
app.all('/api/extractions', rawJsonText, (req, res) => forwardToWebHandler(req, res, './netlify/functions/extractions.mjs', 'handleExtractionsRequest'));

app.listen(process.env.PORT || 3000, () => console.log('CV Maker chal raha hai: http://localhost:' + (process.env.PORT || 3000)));
