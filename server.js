require('dotenv').config();
const express = require('express');
const multer = require('multer');
const mammoth = require('mammoth');

const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
if (!KEY) { console.error('GEMINI_API_KEY missing. .env file banao (.env.example dekho).'); process.exit(1); }

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 12 } });
app.use(express.static('public'));

app.post('/api/extract', upload.array('files'), async (req, res) => {
  try {
    if (!req.files?.length) return res.status(400).json({ error: 'Koi file nahi mili.' });
    const {getExtractionPrompt} = await import('./netlify/lib/prompt-service.mjs');
    const {composePrompt,cleanExtraction} = await import('./netlify/lib/extraction-policy.mjs');
    const active = await getExtractionPrompt();
    const parts = [{ text: composePrompt(active.text) }];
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
    res.json(cleanExtraction(JSON.parse(text.replace(/^```json|```$/g, '').trim())));
  } catch (e) {
    console.error('Extraction failed:',e.name);
    res.status(500).json({ error: 'Extraction failed. Check document format and API configuration.' });
  }
});

app.listen(process.env.PORT || 3000, () => console.log('CV Maker chal raha hai: http://localhost:' + (process.env.PORT || 3000)));
