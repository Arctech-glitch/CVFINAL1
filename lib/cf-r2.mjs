import { HttpError, json } from './cf-security.mjs';

const MAX_FILES = 12;
const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = Object.freeze({ pdf:'application/pdf', docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp', txt:'text/plain', json:'application/json' });
export async function archivePrefix(uid) {
  if (typeof uid !== 'string' || !uid || uid.length > 128) throw new HttpError(400,'Invalid user.');
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(uid));
  return 'private/v1/' + Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('') + '/';
}
export function storageEnabled(env) { return !!env.CV_DOCUMENTS && env.R2_ARCHIVE_ENABLED === 'true'; }
// Caller must authenticate, obtain explicit archive consent, validate all files and consume AI quota first.
export async function archiveDocuments(bucket, uid, files) {
  if (!bucket) throw new HttpError(503,'Private storage unavailable.');
  if (!Array.isArray(files) || !files.length || files.length>MAX_FILES || files.some(f=>!f.size || !Object.hasOwn(TYPES,f.name.toLowerCase().split('.').pop())) || files.reduce((a,f)=>a+f.size,0)>MAX_BYTES) throw new HttpError(400,'Invalid archive batch.');
  const prefix=await archivePrefix(uid), batch=crypto.randomUUID(), written=[];
  try {
    for (const [i,file] of files.entries()) {
      const ext=file.name.toLowerCase().split('.').pop();
      const key=`${prefix}${batch}/${String(i).padStart(2,'0')}.${ext}`;
      // Track attempted keys too: a network error may occur after the write succeeded.
      written.push(key);
      await bucket.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:TYPES[ext],cacheControl:'private, no-store'},customMetadata:{schema:'1',consent:'explicit',batch}});
    }
    return batch;
  } catch (error) {
    try { await bucket.delete(written); } catch { /* lifecycle rule is the final cleanup safeguard */ }
    throw new HttpError(503,'Document archive unavailable.');
  }
}
export async function deleteArchivePage(bucket,uid) {
  if (!bucket) throw new HttpError(503,'Private storage unavailable.');
  const prefix=await archivePrefix(uid);
  const page=await bucket.list({prefix,limit:100});
  const keys=page.objects.map(o=>o.key).filter(k=>k.startsWith(prefix));
  if(keys.length) await bucket.delete(keys);
  return {deleted:keys.length,more:!!page.truncated};
}
