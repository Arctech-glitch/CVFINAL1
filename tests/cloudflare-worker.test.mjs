import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createSign, generateKeyPairSync, X509Certificate } from 'node:crypto';

import worker, { handleWorkerFetch } from '../src/worker.mjs';
import { MAX_BYTES, MAX_FILES, PROMPT } from '../src/handlers/extract.mjs';
import { clearCertCacheForTesting } from '../lib/firebase-auth-verify.mjs';
import { clearTokenCacheForTesting } from '../lib/firestore-rest.mjs';
import { DEFAULT_CV_DATA } from '../public/js/state.js';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');

// --- Minimal X.509 & JWT helper for Worker env-binding auth tests ---
function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const b = [];
  let n = len;
  while (n > 0) {
    b.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | b.length, ...b]);
}
function derNode(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}
function derGenTime(d) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const s = `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return derNode(0x18, Buffer.from(s, 'ascii'));
}
function makeCert() {
  const now = Date.now();
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const alg = derNode(0x30, Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b, 0x05, 0x00]));
  const name = derNode(0x30, derNode(0x31, derNode(0x30, Buffer.concat([Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]), derNode(0x0c, Buffer.from('cf-test'))]))));
  const val = derNode(0x30, Buffer.concat([derGenTime(new Date(now - 3600_000)), derGenTime(new Date(now + 86400_000))]));
  const tbs = derNode(0x30, Buffer.concat([derNode(0xa0, Buffer.from([0x02, 0x01, 0x02])), Buffer.from([0x02, 0x01, 0x01]), alg, name, val, name, spki]));
  const sig = createSign('RSA-SHA256').update(tbs).end().sign(privateKey);
  const der = derNode(0x30, Buffer.concat([tbs, alg, derNode(0x03, Buffer.concat([Buffer.from([0x00]), sig]))]));
  const pem = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  assert.ok(new X509Certificate(pem).publicKey);
  return { privateKey, certPem: pem };
}

const idSigner = makeCert();
const saKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA_B64 = Buffer.from(
  JSON.stringify({
    type: 'service_account',
    project_id: 'cvforge-2c4c1',
    private_key: saKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    client_email: 'worker-sa@cvforge-2c4c1.iam.gserviceaccount.com',
  }),
  'utf8'
).toString('base64');

function signIdToken(uid = 'uid-cf-user', email = 'cf@example.com') {
  const nowSec = Math.floor(Date.now() / 1000);
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'cf-kid', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(
    JSON.stringify({
      iss: 'https://securetoken.google.com/cvforge-2c4c1',
      aud: 'cvforge-2c4c1',
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      name: 'Cloudflare Tester',
      auth_time: nowSec - 20,
      iat: nowSec - 20,
      exp: nowSec + 3580,
      firebase: { sign_in_provider: 'google.com' },
    })
  ).toString('base64url');
  const s = createSign('RSA-SHA256').update(`${h}.${p}`).end().sign(idSigner.privateKey).toString('base64url');
  return `${h}.${p}.${s}`;
}

async function buildMinimalDocxBuffer(paragraphText) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>${paragraphText}</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('wrangler.jsonc and .gitignore configure Workers Static Assets, nodejs_compat, and secret protection', () => {
  const rawWrangler = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  const stripped = rawWrangler.replace(/^\s*\/\/.*$/gm, '');
  const cfg = JSON.parse(stripped);

  assert.equal(cfg.name, 'cvforge');
  assert.equal(cfg.main, 'src/worker.mjs');
  assert.ok(cfg.compatibility_flags.includes('nodejs_compat'));
  assert.equal(cfg.assets.directory, './public');
  assert.equal(cfg.assets.binding, 'ASSETS');
  assert.deepEqual(cfg.assets.run_worker_first, ['/api/*']);
  assert.equal(cfg.vars.FIREBASE_PROJECT_ID, 'cvforge-2c4c1');
  assert.equal(cfg.vars.GEMINI_MODEL, 'gemini-2.5-flash');

  // Ensure secrets are NOT hardcoded in wrangler.jsonc
  assert.equal('GEMINI_API_KEY' in cfg.vars, false);
  assert.equal('FIREBASE_SERVICE_ACCOUNT_B64' in cfg.vars, false);
  assert.equal('FIREBASE_WEB_API_KEY' in cfg.vars, false);

  const ignored = execFileSync(
    'git',
    ['check-ignore', '.dev.vars', '.dev.vars.production', '.wrangler', '.env'],
    { cwd: process.cwd(), encoding: 'utf8' }
  );
  assert.match(ignored, /\.dev\.vars/);
  assert.match(ignored, /\.wrangler/);
  assert.match(ignored, /\.env/);
});

test('Worker routes /api/* via explicit Cloudflare env bindings (even when process.env is empty) and delegates static assets', async () => {
  clearCertCacheForTesting();
  clearTokenCacheForTesting();

  const savedEnv = {
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    FIREBASE_WEB_API_KEY: process.env.FIREBASE_WEB_API_KEY,
    FIREBASE_SERVICE_ACCOUNT_B64: process.env.FIREBASE_SERVICE_ACCOUNT_B64,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  };
  delete process.env.FIREBASE_PROJECT_ID;
  delete process.env.FIREBASE_WEB_API_KEY;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_B64;
  delete process.env.GEMINI_API_KEY;

  let assetFetchedUrl = null;
  const cfEnv = {
    FIREBASE_PROJECT_ID: 'cvforge-2c4c1',
    FIREBASE_WEB_API_KEY: 'AIzaSyCloudflareBindingOnlyKey',
    FIREBASE_SERVICE_ACCOUNT_B64: SA_B64,
    GEMINI_API_KEY: 'gemini-binding-only-key',
    GEMINI_MODEL: 'gemini-2.5-flash',
    ASSETS: {
      async fetch(req) {
        assetFetchedUrl = req.url;
        return new Response('<!doctype html><title>CVForge</title>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      },
    },
  };

  try {
    // 1) Static asset delegation
    const rootRes = await worker.fetch(new Request('https://cvforge.workers.dev/'), cfEnv, {});
    assert.equal(rootRes.status, 200);
    assert.equal(assetFetchedUrl, 'https://cvforge.workers.dev/');

    // 2) Unknown /api/* returns JSON 404 (never falls through to ASSETS HTML)
    const unknownApiRes = await worker.fetch(
      new Request('https://cvforge.workers.dev/api/unknown-route'),
      cfEnv,
      {}
    );
    assert.equal(unknownApiRes.status, 404);
    assert.equal((await unknownApiRes.json()).code, 'http/not-found');

    // 3) /api/auth-config reads from Cloudflare env binding (and normalizes trailing slash)
    const cfgRes = await worker.fetch(
      new Request('https://cvforge.workers.dev/api/auth-config/'),
      cfEnv,
      {}
    );
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.equal(cfgJson.configured, true);
    assert.equal(cfgJson.firebaseConfig.apiKey, 'AIzaSyCloudflareBindingOnlyKey');
    assert.equal(cfgJson.firebaseConfig.projectId, 'cvforge-2c4c1');

    // 4) /api/auth-session & /api/cvs through handleWorkerFetch using cfEnv
    const authOptions = {
      certsOverride: { 'cf-kid': idSigner.certPem },
      fetchImpl: async (url) => {
        if (String(url).includes('accounts:lookup')) {
          assert.match(String(url), /key=AIzaSyCloudflareBindingOnlyKey/);
          return new Response(
            JSON.stringify({
              users: [
                {
                  localId: 'uid-cf-user',
                  email: 'cf@example.com',
                  emailVerified: true,
                  displayName: 'Cloudflare Tester',
                  disabled: false,
                  validSince: '100',
                },
              ],
            }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected auth fetch: ${url}`);
      },
    };

    const token = signIdToken();
    const sessRes = await handleWorkerFetch(
      new Request('https://cvforge.workers.dev/api/auth-session', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      cfEnv,
      { authOptions }
    );
    assert.equal(sessRes.status, 200);
    assert.equal((await sessRes.json()).user.uid, 'uid-cf-user');

    // Verify /api/cvs POST through Worker router
    const docs = {};
    const mockStore = {
      async getDocument(col, id) {
        return docs[`${col}/${id}`] || null;
      },
      async createDocument(col, id, fields, tsFields) {
        const rec = { id, ...structuredClone(fields) };
        for (const f of tsFields) rec[f] = '2026-12-04T10:00:00.000Z';
        docs[`${col}/${id}`] = rec;
        return rec;
      },
      async updateDocument() {},
      async deleteDocument() {},
      async queryByOwner() {
        return Object.values(docs);
      },
    };

    const cvCreateRes = await handleWorkerFetch(
      new Request('https://cvforge.workers.dev/api/cvs', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ cvData: DEFAULT_CV_DATA }),
      }),
      cfEnv,
      { authOptions, store: mockStore }
    );
    assert.equal(cvCreateRes.status, 201);
    assert.equal((await cvCreateRes.json()).cv.userId, 'uid-cf-user');
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Worker /api/extract preserves exact Netlify prompt, limits, mammoth .docx parsing, PDF base64, and Gemini payload', async () => {
  // Confirm byte-identical prompt & upload constants against original netlify/functions/extract.mjs (normalizing CRLF/LF)
  const origExtractSource = readFileSync(
    new URL('../netlify/functions/extract.mjs', import.meta.url),
    'utf8'
  ).replace(/\r\n/g, '\n');
  assert.equal(MAX_BYTES, 4 * 1024 * 1024);
  assert.equal(MAX_FILES, 12);
  assert.ok(origExtractSource.includes(PROMPT.replace(/\r\n/g, '\n')));

  // Method check -> 405
  const getRes = await handleWorkerFetch(
    new Request('https://cvforge.workers.dev/api/extract', { method: 'GET' }),
    { GEMINI_API_KEY: 'k' }
  );
  assert.equal(getRes.status, 405);

  // Missing GEMINI_API_KEY -> 503
  const savedGemini = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const noKeyRes = await handleWorkerFetch(
      new Request('https://cvforge.workers.dev/api/extract', { method: 'POST' }),
      {}
    );
    assert.equal(noKeyRes.status, 503);
  } finally {
    if (savedGemini !== undefined) process.env.GEMINI_API_KEY = savedGemini;
  }

  // Real .docx (mammoth) + .pdf + .txt multipart extraction test
  const docxBuf = await buildMinimalDocxBuffer('Priya Nair — Staff Distributed Systems Engineer');
  const pdfBytes = Buffer.from('%PDF-1.4 minimal test pdf');

  const form = new FormData();
  form.append(
    'files',
    new File([docxBuf], 'resume.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
  );
  form.append('files', new File([pdfBytes], 'certificate.pdf', { type: 'application/pdf' }));
  form.append('files', new File(['Skills: Go, Rust, Cloudflare Workers'], 'notes.txt', { type: 'text/plain' }));

  let capturedGeminiUrl = '';
  let capturedApiKey = '';
  let capturedBody = null;

  const extractRes = await handleWorkerFetch(
    new Request('https://cvforge.workers.dev/api/extract', {
      method: 'POST',
      body: form,
    }),
    {
      GEMINI_API_KEY: 'cf-secret-gemini-key',
      GEMINI_MODEL: 'gemini-2.5-flash',
    },
    {
      fetchImpl: async (url, init) => {
        capturedGeminiUrl = String(url);
        capturedApiKey = init.headers['x-goog-api-key'];
        capturedBody = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        name: 'Priya Nair',
                        title: 'Staff Distributed Systems Engineer',
                        email: 'priya@example.com',
                        phone: '',
                        location: '',
                        link: '',
                        summary: 'Distributed systems engineer.',
                        skills: 'Go, Rust, Cloudflare Workers',
                        languages: 'English',
                        education: [],
                        experience: [],
                        certifications: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    }
  );

  assert.equal(extractRes.status, 200);
  assert.match(capturedGeminiUrl, /models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(capturedApiKey, 'cf-secret-gemini-key');

  const sentParts = capturedBody.contents[0].parts;
  assert.equal(sentParts.length, 4); // PROMPT + docx text + pdf inline_data + txt text
  assert.equal(sentParts[0].text, PROMPT);
  assert.match(sentParts[1].text, /--- resume\.docx ---/);
  assert.match(sentParts[1].text, /Priya Nair — Staff Distributed Systems Engineer/);
  assert.equal(sentParts[2].inline_data.mime_type, 'application/pdf');
  assert.equal(sentParts[2].inline_data.data, pdfBytes.toString('base64'));
  assert.match(sentParts[3].text, /Cloudflare Workers/);

  const extractedJson = await extractRes.json();
  assert.equal(extractedJson.name, 'Priya Nair');
  assert.equal(extractedJson.skills, 'Go, Rust, Cloudflare Workers');
});
