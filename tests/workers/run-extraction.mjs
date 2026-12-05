import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { docxFixture, enabledFixtures, extractionRequest, pdfFixture } from '../fixtures/documents/fixtures.mjs';

const root = new URL('../../', import.meta.url);
await mkdir(new URL('.wrangler-check/', root), { recursive: true });
process.env.WRANGLER_LOG_PATH ||= fileURLToPath(new URL('.wrangler-check/runtime.log', root));
process.env.WRANGLER_SEND_METRICS = 'false';
const { unstable_dev } = await import('wrangler');
const worker = await unstable_dev(fileURLToPath(new URL('extraction-worker.mjs', import.meta.url)), {
  config: fileURLToPath(new URL('wrangler.toml', import.meta.url)),
  local: true,
  persist: false,
  port: 0,
  inspectorPort: 0,
  experimental: { disableExperimentalWarning: true, disableDevRegistry: true, watch: false },
});

async function send(path, files, authorization = false, archive = false) {
  const request = extractionRequest(files, {
    headers: authorization ? { Authorization: 'Bearer fictional-worker-test' } : {}, archive,
  });
  return worker.fetch(path, { method: request.method, headers: request.headers, body: await request.arrayBuffer(), signal: AbortSignal.timeout(10_000) });
}

try {
  const files = await enabledFixtures();
  for (const file of files) {
    const response = await send('/adapters', [file]);
    assert.equal(response.status, 200, file.name);
    const result = await response.json();
    if (file.name === 'cv.json') assert.equal(result.native, true);
    else if (result.mime) assert.equal(result.mime, file.type);
    else assert.match(result.text, /Avery Quill/);
    if (file.name === 'cv.docx') assert.match(result.text, /Avery Quill[\s\S]*Illustration[\s\S]*Technical illustrator[\s\S]*Riverglass Studio[\s\S]*Avery Quill portfolio/);
    console.log('Workers adapter passed:', file.name);
  }
  const legacy = await send('/mammoth-legacy', [files.find(file => file.name === 'cv.docx')]);
  assert.deepEqual(await legacy.json(), { code: 'buffer-option-not-supported' });
  console.log('Workers reproduced Mammoth legacy error: buffer-option-not-supported');

  for (const [file, code] of [
    [new File([docxFixture({ forgedSize: true })], 'bad.docx'), 'unsafe-docx'],
    [new File([docxFixture({ oversized: true })], 'large.docx'), 'unsafe-docx'],
    [new File([docxFixture({ imageOnly: true })], 'scan.docx'), 'no-readable-content'],
    [new File([pdfFixture({ encrypted: true })], 'locked.pdf'), 'password-protected'],
  ]) {
    const response = await send('/adapters', [file]);
    assert.equal(response.status, 422);
    assert.equal((await response.json()).code, code);
  }
  assert.equal((await send('/api/extract', files)).status, 401);
  const invalid = new File(['not a PNG'], 'fake.png');
  const mixed = await send('/api/extract', [...files, invalid], true);
  assert.equal(mixed.status, 200);
  assert.equal(mixed.headers.get('X-Archive-Status'), 'not-requested');
  assert.equal((await mixed.json()).processing.succeeded, files.length);
  assert.deepEqual(await (await worker.fetch('/archive')).json(), []);

  const jsonFile = files.find(file => file.name === 'cv.json');
  const archived = await send('/api/extract', [jsonFile, invalid], true, true);
  assert.equal(archived.status, 200);
  assert.equal(archived.headers.get('X-Archive-Status'), 'stored');
  assert.equal(archived.headers.get('X-Prompt-Version'), 'deterministic');
  const objects = await (await worker.fetch('/archive')).json();
  assert.equal(objects.length, 1);
  assert.match(objects[0].key, /^private\/v1\/[a-f0-9]{64}\/[a-f0-9-]{36}\/00\.json$/);
  assert.equal(objects[0].size, jsonFile.size);
  assert.equal(objects[0].contentType, 'application/json');
  assert.deepEqual(Buffer.from(objects[0].data, 'base64'), Buffer.from(await jsonFile.arrayBuffer()));
  assert.deepEqual(await (await worker.fetch('/archive', { method: 'DELETE' })).json(), { deleted: 1, more: false });
  console.log('Workers mixed batch, authentication, consent, native JSON and local R2 deletion passed');
} finally {
  await worker.stop();
}
