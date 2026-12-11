import { HttpError, assertId, boundedRequest, json } from '../cf-security.mjs';
import { integer } from './policy.mjs';
export async function allowanceAdmin(request,store,user){
  if(request.method!=='POST')throw new HttpError(405,'Method not allowed.');
  const body=await (await boundedRequest(request,24*1024)).json().catch(()=>null);
  if(!body||!Array.isArray(body.uids)||!body.uids.length||body.uids.length>25)throw new HttpError(400,'Select 1–25 registered users per batch.');
  const uids=[...new Set(body.uids.map(assertId))];const limit=integer(body.limit,0,10000,'Invalid CV allowance.');
  if(typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>300)throw new HttpError(400,'Enter a change reason (1–300 characters).');
  const expiry=body.expiresAt??null;if(expiry!==null&&(typeof expiry!=='string'||!Number.isFinite(Date.parse(expiry))||Date.parse(expiry)<=Date.now()))throw new HttpError(400,'Invalid expiry.');
  const results=[];for(const uid of uids){try{results.push({uid,ok:true,allowance:await store.setAllowance(uid,limit,user.uid,body.reason.trim(),expiry)});}catch(e){results.push({uid,ok:false,error:e.status>=400&&e.status<500?e.message:'Update failed; retry this user.'});}}
  return json({results});
}
