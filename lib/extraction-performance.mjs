const round = n => Math.round(n * 10) / 10;
export function createTiming(now = () => performance.now()) {
  const start = now(), stages = new Map();
  const allowed = new Set(['auth','admission','upload','multipart','parse','prompt','recognition','budget','gemini','persist','archive','release']);
  const add = (name, ms) => { if (allowed.has(name) && Number.isFinite(ms) && ms >= 0) stages.set(name,(stages.get(name)||0)+ms); };
  const summary = () => ({...Object.fromEntries([...stages].map(([k,v])=>[k,round(v)])),total:round(Math.max(0,now()-start))});
  return {add,summary,header:()=>Object.entries(summary()).map(([k,v])=>`${k};dur=${v}`).join(', '),async measure(name,fn){const t=now();try{return await fn();}finally{add(name,now()-t);}}};
}
export async function scheduleTelemetry(waitUntil, write) {
  // Catch both sync and async errors; no user data is logged on failure.
  const task=Promise.resolve().then(write).catch(()=>{console.warn('cvforge.extract.telemetry_failed');});
  if(typeof waitUntil==='function') {
    try {waitUntil(task);return;} catch { /* local/runtime fallback */ }
  }
  await task;
}
export function recognitionBatchBytes(env={}) {
  // Default matches the audited V3 grouping. Larger batches require cost and accuracy validation.
  const raw=env.AI_BATCH_TARGET_BYTES;
  if(typeof raw!=='string'||!/^\d+$/.test(raw))return 1_000_000;
  const n=Number(raw);return Number.isSafeInteger(n)&&n>=1_000_000&&n<=3_000_000?n:1_000_000;
}
