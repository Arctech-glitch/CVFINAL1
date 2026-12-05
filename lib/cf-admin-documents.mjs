import {archivePrefix,storageEnabled} from './cf-r2.mjs';
import {HttpError} from './cf-security.mjs';
// Caller must already have passed the existing exact UID, email and verified-email admin gate.
// Never return object keys, originals, custom metadata, filenames or public URLs.
const keyPattern=/^private\/v1\/([a-f0-9]{64})\/([a-f0-9-]{36})\/(\d{2})\.(pdf|docx|jpg|jpeg|png|webp|txt|json)$/i;
export async function listAdminArchive(env,query){
 const uid=query.get('uid')||'',cursor=query.get('cursor')||'';
 if(uid.length>128||cursor.length>4096)throw new HttpError(400,'Invalid archive filter or cursor.');
 const bound=!!env.CV_DOCUMENTS;
 if(!bound)return {bound:false,archiveEnabled:false,items:[],nextPageToken:''};
 const prefix=uid?await archivePrefix(uid):'private/v1/';
 const page=await env.CV_DOCUMENTS.list({prefix,limit:25,...(cursor?{cursor}:{})});
 const items=[];
 for(const o of page.objects||[]){const key=String(o.key||'');if(!key.startsWith(prefix))continue;const m=key.match(keyPattern);if(!m)continue;items.push({id:m[2]+' / '+m[3],type:m[4].toUpperCase(),size:Number(o.size),uploadedAt:o.uploaded instanceof Date?o.uploaded.toISOString():String(o.uploaded||''),ownerRef:m[1].slice(0,12)+'…'});}
 return {bound:true,archiveEnabled:storageEnabled(env),items,nextPageToken:page.truncated?page.cursor||'':''};
}
