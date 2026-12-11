import test from 'node:test';
import assert from 'node:assert/strict';
import { archivePrefix,archiveDocuments,deleteArchivePage,storageEnabled } from '../lib/cf-r2.mjs';
import { EXTRA_TEMPLATES } from '../public/js/template-expansion.js';
const fakeFile=(name='cv.pdf',data='synthetic')=>new File([data],name);
function fakeBucket({failAt=0}={}){const records=new Map();let puts=0;return {records,async put(k,b,o){records.set(k,{b,o});if(++puts===failAt)throw Error('simulated write failure');},async delete(keys){for(const k of keys)records.delete(k);},async list({prefix,limit}){const found=[...records.keys()].filter(k=>k.startsWith(prefix));return {objects:found.slice(0,limit).map(key=>({key})),truncated:found.length>limit};}};}
test('40 distinct additional templates with existing layout engines',()=>{assert.equal(EXTRA_TEMPLATES.length,40);assert.equal(new Set(EXTRA_TEMPLATES.map(x=>x.id)).size,40);assert.equal(new Set(EXTRA_TEMPLATES.map(x=>x.name)).size,40);assert.ok(EXTRA_TEMPLATES.every(x=>/^[a-z0-9-]+$/.test(x.id)&&x.pages==='Auto pages'&&/^#[0-9a-f]{6}$/i.test(x.primaryColor)));});
test('storage is explicitly enabled and bound',()=>{assert.equal(storageEnabled({CV_DOCUMENTS:{}}),false);assert.equal(storageEnabled({R2_ARCHIVE_ENABLED:'true'}),false);assert.equal(storageEnabled({CV_DOCUMENTS:{},R2_ARCHIVE_ENABLED:'true'}),true);});
test('owner namespace is stable, hashed and distinct',async()=>{const a=await archivePrefix('alice');assert.match(a,/^private\/v1\/[0-9a-f]{64}\/$/);assert.equal(a,await archivePrefix('alice'));assert.notEqual(a,await archivePrefix('bob'));assert.ok(!a.includes('alice'));});
test('archive writes only random keys, no filenames or email metadata',async()=>{const bucket=fakeBucket();await archiveDocuments(bucket,'alice',[fakeFile('personal-name.pdf'),fakeFile('name.txt')]);assert.equal(bucket.records.size,2);for(const [key,record] of bucket.records){assert.ok(key.startsWith(await archivePrefix('alice')));assert.ok(!key.includes('name'));assert.equal(record.o.customMetadata.consent,'explicit');assert.equal(record.o.httpMetadata.cacheControl,'private, no-store');}});
test('invalid size, count or extension is rejected while 5 MB/file and 15 MB combined succeed',async()=>{
  const bucket=fakeBucket();
  await assert.doesNotReject(archiveDocuments(bucket,'alice',[new File([new Uint8Array(5*1024*1024)],'exact-5mb.pdf')]));
  const bucket15=fakeBucket();
  await assert.doesNotReject(archiveDocuments(bucket15,'alice',Array.from({length:3},(_,i)=>new File([new Uint8Array(5*1024*1024)],`part-${i}.pdf`))));
  for(const files of [
    [fakeFile('malware.exe')],
    Array.from({length:13},()=>fakeFile()),
    [new File([new Uint8Array(5*1024*1024+1)],'over-5mb.pdf')],
    Array.from({length:4},(_,i)=>new File([new Uint8Array(4*1024*1024)],`over-15mb-${i}.pdf`)),
  ]) await assert.rejects(archiveDocuments(bucket,'alice',files));
  assert.equal(bucket.records.size,1);
});
test('partial archive failure rolls back attempted objects',async()=>{const bucket=fakeBucket({failAt:2});await assert.rejects(archiveDocuments(bucket,'alice',[fakeFile(),fakeFile('other.pdf')]));assert.equal(bucket.records.size,0);});
test('deletion touches only authenticated owner prefix',async()=>{const bucket=fakeBucket();await archiveDocuments(bucket,'alice',[fakeFile()]);await archiveDocuments(bucket,'bob',[fakeFile()]);assert.deepEqual(await deleteArchivePage(bucket,'alice'),{deleted:1,more:false});assert.equal(bucket.records.size,1);assert.ok([...bucket.records.keys()][0].startsWith(await archivePrefix('bob')));});
