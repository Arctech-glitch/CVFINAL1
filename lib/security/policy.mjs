import { HttpError } from '../cf-security.mjs';
import { MAX_DOCUMENTS, MAX_FILE_BYTES, MAX_DOCUMENT_BYTES } from '../../public/js/document-formats.mjs';
export const DEFAULT_CV_LIMIT = 2;
export const MAX_CV_LIMIT = 10000;
export function integer(value, min, max, message='Invalid integer.') {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new HttpError(400,message);
  return value;
}
export function indiaDay(now=Date.now()) {return new Date(now+19800000).toISOString().slice(0,10);}
export function entitlement(raw, existingCount=0, now=Date.now()) {
  const limit=raw?.limit ?? DEFAULT_CV_LIMIT;
  const used=raw?.used ?? existingCount;
  const expiry=raw?.expiresAt ?? null;
  if (!Number.isSafeInteger(limit)||limit<0||limit>MAX_CV_LIMIT||!Number.isSafeInteger(used)||used<0|| (expiry!==null && !Number.isFinite(Date.parse(expiry)))) throw new HttpError(503,'Allowance unavailable.');
  const activeLimit=expiry&&Date.parse(expiry)<=now?DEFAULT_CV_LIMIT:limit;
  return {limit:activeLimit,used,remaining:Math.max(0,activeLimit-used),status:raw?.status==='suspended'?'suspended':'active',expiresAt:expiry};
}
export function allowCreation(raw, existingCount, now=Date.now()) {
  const e=entitlement(raw,existingCount,now);
  if(e.status!=='active') throw new HttpError(403,'New CV creation is restricted.');
  if(e.remaining===0) throw new HttpError(429,'CV creation allowance reached. Contact support for an extension.');
  return {...(raw||{}),limit:raw?.limit??DEFAULT_CV_LIMIT,used:e.used+1,status:e.status,expiresAt:e.expiresAt};
}
export function uploadLimits(files, maxFile = MAX_FILE_BYTES, maxFiles = MAX_DOCUMENTS, maxTotal = MAX_DOCUMENT_BYTES) {
  if (!Array.isArray(files) || !files.length || files.length > maxFiles) throw new HttpError(400, `Upload 1–${maxFiles} documents.`);
  if (files.some(f => !f || typeof f === 'string' || !Number.isSafeInteger(f.size) || f.size <= 0)) throw new HttpError(400, 'Empty or invalid document.');
  if (files.some(f => f.size > maxFile)) throw new HttpError(413, 'Maximum file size is 5 MB. Please compress this document and upload again.');
  if (files.reduce((n, f) => n + f.size, 0) > maxTotal) throw new HttpError(413, 'Maximum combined file size is 15 MB.');
}
export function positiveEnv(env,key) {
  const raw=env[key];if(typeof raw!=='string'||!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)<=0)throw new HttpError(503,'AI usage budget is not configured.');return Number(raw);
}
export function costPolicy(env){return {perCall:positiveEnv(env,'AI_MAX_CALL_MICRO_INR'),daily:positiveEnv(env,'AI_DAILY_BUDGET_MICRO_INR'),monthly:positiveEnv(env,'AI_MONTHLY_BUDGET_MICRO_INR')};}

export function assertPrivileged(
  user, env, mutation = false, now = Date.now()
) {
  if (!env.ADMIN_UID || !env.ADMIN_EMAIL) {
    throw new HttpError(503, 'Admin is not configured.');
  }

  if (!user?.emailVerified) {
    throw new HttpError(403, 'Admin access denied.');
  }

  const matches = (admin) =>
    user.uid === admin.uid &&
    String(user.email).toLowerCase() ===
    String(admin.email).toLowerCase();

  let authorized = matches({
    uid: env.ADMIN_UID,
    email: env.ADMIN_EMAIL
  });

  if (!authorized && env.ADDITIONAL_ADMINS) {
    let admins;

    try {
      admins = JSON.parse(env.ADDITIONAL_ADMINS);

      if (!Array.isArray(admins) || !admins.every(a =>
        a &&
        typeof a.uid === 'string' &&
        a.uid.trim().length > 0 &&
        a.uid.length <= 128 &&
        typeof a.email === 'string' &&
        a.email.includes('@')
      )) {
        throw new Error('Invalid admin configuration');
      }
    } catch {
      throw new HttpError(503, 'Admin configuration unavailable.');
    }

    authorized = admins.some(matches);
  }

  if (!authorized) {
    throw new HttpError(403, 'Admin access denied.');
  }

  if (env.ADMIN_REQUIRE_MFA !== 'false' && !user.secondFactor) {
    throw new HttpError(403, 'Administrator MFA required.');
  }

  if (mutation && (
    !Number.isFinite(user.authTime) ||
    now / 1000 - user.authTime > 900 ||
    user.authTime > now / 1000 + 30
  )) {
    throw new HttpError(
      403,
      'Sign out and authenticate again before changing privileged settings.'
    );
  }

  return user;
}

