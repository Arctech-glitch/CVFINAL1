// Adapter injected inside the existing Firestore REST client. All counters use conditional commits.
import { HttpError } from '../cf-security.mjs';
import { createExtractionTransactions } from './extraction-transactions.mjs';
import { allowCreation, entitlement, indiaDay, costPolicy, integer } from './policy.mjs';
export function securityMethods({ credentials, baseDocsUrl, docName, requestJson, encodeFirestoreFields, decodeFirestoreDocument, getNowMs }) {
  const read=async(c,col,id)=> (await requestJson('GET',`${baseDocsUrl(c.projectId)}/${encodeURIComponent(col)}/${encodeURIComponent(id)}`,c.accessToken)).data;
  const value=raw=>raw?decodeFirestoreDocument(raw):null;
  const update=(c,col,id,fields,raw)=>({update:{name:docName(c.projectId,col,id),fields:encodeFirestoreFields(fields)},currentDocument:raw?{updateTime:raw.updateTime}:{exists:false}});
  const commit=async(c,writes)=>requestJson('POST',`${baseDocsUrl(c.projectId)}:commit`,c.accessToken,{writes});
  async function retry(fn){for(let i=0;i<4;i++){try{return await fn();}catch(e){if(e.status!==409||i===3)throw e;}}}
  async function initialCount(store,uid){const rows=await store.queryByOwner('cvs',uid,10000);return rows.filter(r=>r.userId===uid).length;}
  return {
    ...createExtractionTransactions({credentials,read,value,update,commit,retry,getNowMs}),
    async getAllowance(uid){const c=await credentials(),raw=await read(c,'user_entitlements',uid);return entitlement(value(raw),raw?0:await initialCount(this,uid),getNowMs());},
    async createCVWithAllowance(uid,id,fields){const store=this;return retry(async()=>{const c=await credentials();const raw=await read(c,'user_entitlements',uid);const old=value(raw);const next=allowCreation(old,raw?0:await initialCount(store,uid),getNowMs());delete next.id;
      const cv=update(c,'cvs',id,fields,null);cv.updateTransforms=['createdAt','updatedAt'].map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}));
      await commit(c,[update(c,'user_entitlements',uid,next,raw),cv]);return store.getDocument('cvs',id);
    });},
    async setAllowance(uid,limit,actorUid,reason,expiresAt=null){integer(limit,0,10000);const store=this;return retry(async()=>{const c=await credentials();const profile=await read(c,'users',uid);if(!profile)throw new HttpError(404,'User not found.');const raw=await read(c,'user_entitlements',uid);const old=value(raw);const e=entitlement(old,raw?0:await initialCount(store,uid),getNowMs());const next={limit,used:e.used,status:e.status,expiresAt,updatedBy:actorUid};const log=update(c,'audit_logs',crypto.randomUUID(),{actorUid,action:'allowance.update',targetId:uid,previousLimit:e.limit,limit,reason},null);log.updateTransforms=[{fieldPath:'createdAt',setToServerValue:'REQUEST_TIME'}];await commit(c,[update(c,'user_entitlements',uid,next,raw),log]);return entitlement(next,0,getNowMs());});},
    async reserveCounter(col,id,limit,amount=1){return retry(async()=>{const c=await credentials(),raw=await read(c,col,id),old=value(raw),n=old?.count??0;if(!Number.isSafeInteger(n)||n<0)throw new HttpError(503,'Counter unavailable.');if(n+amount>limit)throw new HttpError(429,'Usage limit reached. Try again later.');await commit(c,[update(c,col,id,{count:n+amount},raw)]);return n+amount;});},
    async reserveAI(env){const p=costPolicy(env);return retry(async()=>{const c=await credentials(),day=indiaDay(getNowMs()),month=day.slice(0,7);const ids=[`day_${day}`,`month_${month}`];const raws=await Promise.all(ids.map(id=>read(c,'ai_budget',id)));const sums=raws.map(r=>value(r)?.count??0);if(sums.some(n=>!Number.isSafeInteger(n)||n<0))throw new HttpError(503,'AI budget unavailable.');if(sums[0]+p.perCall>p.daily||sums[1]+p.perCall>p.monthly)throw new HttpError(429,'AI budget reached. Please try later.');await commit(c,ids.map((id,i)=>update(c,'ai_budget',id,{count:sums[i]+p.perCall,period:id},raws[i])));});},
    async acquireExtraction(uid,requestId){return retry(async()=>{const c=await credentials(),raw=await read(c,'extraction_leases',uid),old=value(raw),now=getNowMs();if(old?.until>now)throw new HttpError(429,'An extraction is already running.');await commit(c,[update(c,'extraction_leases',uid,{requestId,until:now+300000},raw)]);});},
    async releaseExtraction(uid,requestId){return retry(async()=>{const c=await credentials(),raw=await read(c,'extraction_leases',uid);if(value(raw)?.requestId!==requestId)return;await commit(c,[update(c,'extraction_leases',uid,{requestId,until:0},raw)]);});},
  };
}
