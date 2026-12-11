import test from 'node:test';
import assert from 'node:assert/strict';
import { createExtractionTransactions } from '../../lib/security/extraction-transactions.mjs';
import { createTiming, scheduleTelemetry, recognitionBatchBytes } from '../../lib/extraction-performance.mjs';
import { groupDocuments, runRecognition, providerError } from '../../lib/document-processing/recognition-scheduler.mjs';
import { archiveDocuments } from '../../lib/cf-r2.mjs';

function fakeDB() {
  let now=Date.parse('2026-12-11T12:00:00Z'), revision=0, reads=0, commits=0;
  const db=new Map();
  const seed=(col,id,fields)=>db.set(`${col}/${id}`,{fields,version:++revision});
  const args={
    credentials:async()=>({projectId:'test'}),
    read:async(_c,col,id)=>{reads++;return structuredClone(db.get(`${col}/${id}`)||null);},
    value:raw=>raw?.fields||null,
    update:(_c,col,id,fields,raw)=>({key:`${col}/${id}`,fields,version:raw?.version??null}),
    commit:async(_c,writes)=>{commits++;for(const w of writes)if((db.get(w.key)?.version??null)!==w.version)throw Object.assign(new Error('conflict'),{status:409});for(const w of writes)db.set(w.key,{fields:w.fields,version:++revision});},
    retry:async fn=>{for(let i=0;i<4;i++){try{return await fn();}catch(e){if(e.status!==409||i===3)throw e;}}},
    getNowMs:()=>now,
  };
  const quota=()=>[...db].find(([k])=>k.startsWith('extraction_quota/'))?.[1].fields.count;
  return {...createExtractionTransactions(args),seed,quota,db,stats:()=>({reads,commits}),advance:ms=>now+=ms};
}

test('admission atomically increments quota and writes lease with two reads and one commit',async()=>{
  const s=fakeDB();await s.beginExtraction('user','one');assert.equal(s.quota(),1);assert.deepEqual(s.stats(),{reads:2,commits:1});assert.equal(s.db.get('extraction_leases/user').fields.requestId,'one');
});
test('concurrent same-user extractions admit exactly one and consume exactly one quota',async()=>{
  const s=fakeDB();const r=await Promise.allSettled([s.beginExtraction('user','one'),s.beginExtraction('user','two')]);assert.equal(r.filter(x=>x.status==='fulfilled').length,1);assert.equal(r.find(x=>x.status==='rejected').reason.status,429);assert.equal(s.quota(),1);
});
test('expired lease can be reacquired but exhausted quota cannot mutate lease',async()=>{
  const s=fakeDB();await s.beginExtraction('user','one',2);s.advance(300001);await s.beginExtraction('user','two',2);s.advance(300001);await assert.rejects(s.beginExtraction('user','three',2),{status:429});assert.equal(s.quota(),2);assert.equal(s.db.get('extraction_leases/user').fields.requestId,'two');
});
test('different users retain independent leases and quota records',async()=>{
  const s=fakeDB();await Promise.all([s.beginExtraction('a','one'),s.beginExtraction('b','two')]);assert.equal([...s.db.keys()].filter(k=>k.startsWith('extraction_quota/')).length,2);
});
test('corrupt existing lease fails closed before writing',async()=>{
  const s=fakeDB();s.seed('extraction_leases','user',{until:'bad'});await assert.rejects(s.beginExtraction('user','one'),{status:503});assert.equal(s.stats().commits,0);
});
test('timing reports only allowlisted numeric phases and measures thrown calls',async()=>{
  let t=0;const timer=createTiming(()=>t);await timer.measure('auth',async()=>{t+=12;});await assert.rejects(timer.measure('budget',async()=>{t+=4;throw Error('test');}));timer.add('private',100);assert.deepEqual(timer.summary(),{auth:12,budget:4,total:16});assert.match(timer.header(),/auth;dur=12/);assert.doesNotMatch(timer.header(),/private/);
});
test('waitUntil telemetry returns before write finishes and falls back without context',async()=>{
  let finish,task,done=false;const blocked=new Promise(r=>finish=r);await scheduleTelemetry(p=>task=p,async()=>{await blocked;done=true;});assert.equal(done,false);assert.ok(task instanceof Promise);finish();await task;assert.equal(done,true);await scheduleTelemetry(undefined,async()=>{done=false;});assert.equal(done,false);
});
test('batch tuning is bounded and preserves default',()=>{assert.equal(recognitionBatchBytes({}),1000000);assert.equal(recognitionBatchBytes({AI_BATCH_TARGET_BYTES:'3000000'}),3000000);assert.equal(recognitionBatchBytes({AI_BATCH_TARGET_BYTES:'9000000'}),1000000);assert.equal(recognitionBatchBytes({AI_BATCH_TARGET_BYTES:'3e6'}),1000000);});
const docs=Array.from({length:5},(_,index)=>({index,part:{inline_data:{data:'A'.repeat(400000)}}}));
test('larger optional batch reduces calls without changing result mapping',async()=>{
  let calls=0;const run=async d=>{calls++;return new Map(d.map(x=>[x.index,{name:'Synthetic'}]));};
  assert.deepEqual(groupDocuments(docs).map(x=>x.length),[2,2,1]);assert.deepEqual(groupDocuments(docs,3000000).map(x=>x.length),[3,2]);const r=await runRecognition(docs,run,{batchBytes:3000000});assert.equal(calls,2);assert.equal(r.size,5);
});
test('larger batch still halts after provider rate limit',async()=>{let calls=0;const r=await runRecognition(docs,async()=>{calls++;throw providerError(429);},{batchBytes:3000000,log:()=>{}});assert.equal(calls,1);assert.equal(r.failures.size,5);});
test('parallel archive rolls back late successes and leaves no orphan objects',async()=>{
  const data=new Map();let active=0,peak=0;const bucket={async put(key,bytes){active++;peak=Math.max(peak,active);try{if(key.endsWith('00.txt'))throw Error('early failure');await new Promise(r=>setTimeout(r,10));data.set(key,bytes);}finally{active--;}} ,async delete(keys){for(const k of keys)data.delete(k);}};
  await assert.rejects(archiveDocuments(bucket,'synthetic',[new File(['first'],'a.txt'),new File(['second'],'b.txt')]),{status:503});assert.equal(data.size,0);assert.ok(peak<=2);
});
