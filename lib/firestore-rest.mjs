import { createSign } from 'node:crypto';
import { EXPECTED_FIREBASE_PROJECT_ID } from './firebase-config.mjs';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';

let cachedAccessToken = null;
let cachedTokenExpiresAtMs = 0;
let cachedAccountEmail = null;

export class FirestoreServiceError extends Error {
  constructor(message, status = 500, code = 'firestore/error') {
    super(message);
    this.name = 'FirestoreServiceError';
    this.status = status;
    this.code = code;
  }
}

export function clearTokenCacheForTesting() {
  cachedAccessToken = null;
  cachedTokenExpiresAtMs = 0;
  cachedAccountEmail = null;
}

function parseServiceAccountFromEnv(env) {
  const configuredProjectId = String(env.FIREBASE_PROJECT_ID || EXPECTED_FIREBASE_PROJECT_ID).trim();
  if (configuredProjectId !== EXPECTED_FIREBASE_PROJECT_ID) {
    throw new FirestoreServiceError(
      'Server Firebase project configuration mismatch.',
      503,
      'firestore/project-mismatch'
    );
  }

  const b64 = String(env.FIREBASE_SERVICE_ACCOUNT_B64 || '').trim();
  if (!b64) {
    throw new FirestoreServiceError(
      'Cloud Firestore server credentials (FIREBASE_SERVICE_ACCOUNT_B64) are not configured.',
      503,
      'firestore/not-configured'
    );
  }

  let parsed;
  try {
    const jsonText = Buffer.from(b64, 'base64').toString('utf8');
    parsed = JSON.parse(jsonText);
  } catch {
    throw new FirestoreServiceError(
      'Invalid FIREBASE_SERVICE_ACCOUNT_B64 configuration format.',
      503,
      'firestore/invalid-credentials'
    );
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof parsed.client_email !== 'string' ||
    !parsed.client_email.includes('@') ||
    typeof parsed.private_key !== 'string' ||
    !parsed.private_key.includes('BEGIN PRIVATE KEY')
  ) {
    throw new FirestoreServiceError(
      'Incomplete service-account configuration.',
      503,
      'firestore/invalid-credentials'
    );
  }

  if (parsed.project_id && parsed.project_id !== EXPECTED_FIREBASE_PROJECT_ID) {
    throw new FirestoreServiceError(
      'Service-account project_id does not match cvforge-2c4c1.',
      503,
      'firestore/project-mismatch'
    );
  }

  return {
    projectId: EXPECTED_FIREBASE_PROJECT_ID,
    clientEmail: parsed.client_email,
    privateKey: parsed.private_key,
  };
}

async function getServiceAccountAccessToken(env, fetchImpl, nowMs) {
  const sa = parseServiceAccountFromEnv(env);

  if (
    cachedAccessToken &&
    cachedAccountEmail === sa.clientEmail &&
    nowMs + 60_000 < cachedTokenExpiresAtMs
  ) {
    return { accessToken: cachedAccessToken, projectId: sa.projectId };
  }

  const nowSec = Math.floor(nowMs / 1000);
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimsB64 = Buffer.from(
    JSON.stringify({
      iss: sa.clientEmail,
      sub: sa.clientEmail,
      aud: OAUTH_TOKEN_URL,
      scope: DATASTORE_SCOPE,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  ).toString('base64url');

  const signingInput = `${headerB64}.${claimsB64}`;
  let signatureB64;
  try {
    signatureB64 = createSign('RSA-SHA256')
      .update(signingInput)
      .end()
      .sign(sa.privateKey)
      .toString('base64url');
  } catch {
    throw new FirestoreServiceError(
      'Failed to sign service-account assertion.',
      503,
      'firestore/signing-failed'
    );
  }

  const assertion = `${signingInput}.${signatureB64}`;
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  let resp;
  try {
    resp = await fetchImpl(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new FirestoreServiceError(
      'Unable to reach Google OAuth token endpoint.',
      503,
      'firestore/oauth-unavailable'
    );
  }

  if (!resp.ok) {
    throw new FirestoreServiceError(
      'Failed to obtain Firestore service-account access token.',
      503,
      'firestore/oauth-rejected'
    );
  }

  const tokenData = await resp.json();
  if (!tokenData?.access_token) {
    throw new FirestoreServiceError(
      'Malformed OAuth token response.',
      503,
      'firestore/oauth-malformed'
    );
  }

  const expiresInSec = Number(tokenData.expires_in) || 3600;
  cachedAccessToken = tokenData.access_token;
  cachedAccountEmail = sa.clientEmail;
  cachedTokenExpiresAtMs = nowMs + expiresInSec * 1000;

  return { accessToken: cachedAccessToken, projectId: sa.projectId };
}

export function encodeFirestoreValue(value) {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { nullValue: null };
    return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value.map((item) => encodeFirestoreValue(item === undefined ? null : item)),
      },
    };
  }
  if (typeof value === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function encodeFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

export function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('arrayValue' in val) {
    const arr = val.arrayValue?.values;
    return Array.isArray(arr) ? arr.map(decodeFirestoreValue) : [];
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue?.fields || {});
  }
  return null;
}

export function decodeFirestoreFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

export function decodeFirestoreDocument(doc) {
  if (!doc || !doc.name) return null;
  const segments = String(doc.name).split('/');
  const id = segments[segments.length - 1];
  return {
    id,
    ...decodeFirestoreFields(doc.fields || {}),
  };
}

export function createFirestoreClient(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const getNowMs = options.getNowMs || (() => Date.now());

  const baseDocsUrl = (projectId) =>
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;

  const docName = (projectId, collection, docId) =>
    `projects/${projectId}/databases/(default)/documents/${collection}/${docId}`;

  async function requestJson(method, url, accessToken, bodyObj = undefined) {
    let resp;
    try {
      resp = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          ...(bodyObj !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(bodyObj !== undefined ? { body: JSON.stringify(bodyObj) } : {}),
        signal: AbortSignal.timeout(12000),
      });
    } catch {
      throw new FirestoreServiceError(
        'Network error communicating with Cloud Firestore.',
        503,
        'firestore/network-error'
      );
    }

    if (resp.status === 404) {
      return { status: 404, data: null };
    }

    let data = null;
    try {
      data = await resp.json();
    } catch {
      data = null;
    }

    if (!resp.ok) {
      if (resp.status === 400 && JSON.stringify(data || {}).includes('ALREADY_EXISTS')) {
        throw new FirestoreServiceError('Document already exists.', 409, 'firestore/already-exists');
      }
      throw new FirestoreServiceError(
        'Cloud Firestore operation failed.',
        (resp.status === 409 || resp.status === 412 || ['ABORTED','FAILED_PRECONDITION','ALREADY_EXISTS'].includes(data?.error?.status)) ? 409 : 502,
        'firestore/request-failed'
      );
    }

    return { status: resp.status, data };
  }

  return {
    ...securityMethods({credentials:()=>getServiceAccountAccessToken(env,fetchImpl,getNowMs()),baseDocsUrl,docName,requestJson,encodeFirestoreFields,decodeFirestoreDocument,getNowMs}),
    async getDocument(collection, docId) {
      const { accessToken, projectId } = await getServiceAccountAccessToken(env, fetchImpl, getNowMs());
      const url = `${baseDocsUrl(projectId)}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
      const { status, data } = await requestJson('GET', url, accessToken);
      if (status === 404 || !data) return null;
      return decodeFirestoreDocument(data);
    },

    async createDocumentWriteOnly(collection, docId, fieldsObj, serverTimestampFields = []) {
      const { accessToken, projectId } = await getServiceAccountAccessToken(env, fetchImpl, getNowMs());
      const write = {
        update: {
          name: docName(projectId, collection, docId),
          fields: encodeFirestoreFields(fieldsObj),
        },
        currentDocument: { exists: false },
      };
      if (serverTimestampFields.length > 0) {
        write.updateTransforms = serverTimestampFields.map((fieldPath) => ({
          fieldPath,
          setToServerValue: 'REQUEST_TIME',
        }));
      }
      await requestJson('POST', `${baseDocsUrl(projectId)}:commit`, accessToken, {
        writes: [write],
      });
      return;
    },

    async createDocument(collection, docId, fieldsObj, serverTimestampFields = []) {
      await this.createDocumentWriteOnly(collection, docId, fieldsObj, serverTimestampFields);
      return this.getDocument(collection, docId);
    },

    async updateDocument(collection, docId, fieldsObj, fieldPathsToUpdate, serverTimestampFields = []) {
      const { accessToken, projectId } = await getServiceAccountAccessToken(env, fetchImpl, getNowMs());
      const write = {
        update: {
          name: docName(projectId, collection, docId),
          fields: encodeFirestoreFields(fieldsObj),
        },
        updateMask: { fieldPaths: fieldPathsToUpdate },
        currentDocument: { exists: true },
      };
      if (serverTimestampFields.length > 0) {
        write.updateTransforms = serverTimestampFields.map((fieldPath) => ({
          fieldPath,
          setToServerValue: 'REQUEST_TIME',
        }));
      }
      await requestJson('POST', `${baseDocsUrl(projectId)}:commit`, accessToken, {
        writes: [write],
      });
      return this.getDocument(collection, docId);
    },

    async deleteDocument(collection, docId) {
      const { accessToken, projectId } = await getServiceAccountAccessToken(env, fetchImpl, getNowMs());
      const url = `${baseDocsUrl(projectId)}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
      await requestJson('DELETE', url, accessToken);
      return true;
    },

    async listAdminDocuments(collection, pageToken = '') {
      const { accessToken, projectId } = await getServiceAccountAccessToken(env, fetchImpl, getNowMs());
      const url = new URL(`${baseDocsUrl(projectId)}/${encodeURIComponent(collection)}`);
      url.searchParams.set('pageSize','25');
      if (pageToken) url.searchParams.set('pageToken',pageToken);
      const { data } = await requestJson('GET',url.toString(),accessToken);
      return {items:(data?.documents||[]).map(decodeFirestoreDocument).filter(Boolean),nextPageToken:data?.nextPageToken||''};
    },
    async publishPrompt(id, expected, actorUid) {
      const { accessToken, projectId } = await getServiceAccountAccessToken(env, fetchImpl, getNowMs());
      const { data: old } = await requestJson('GET',`${baseDocsUrl(projectId)}/app_config/extraction`,accessToken);
      const previous = old ? decodeFirestoreDocument(old).activePromptVersionId || 'builtin' : 'builtin';
      if (previous !== expected) throw new FirestoreServiceError('Active prompt changed. Reload before publishing.',409,'prompt/conflict');
      const writes=[{update:{name:docName(projectId,'app_config','extraction'),fields:encodeFirestoreFields({activePromptVersionId:id,updatedBy:actorUid})},updateMask:{fieldPaths:['activePromptVersionId','updatedBy']},updateTransforms:[{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}],currentDocument:old?{updateTime:old.updateTime}:{exists:false}},{update:{name:docName(projectId,'audit_logs',crypto.randomUUID()),fields:encodeFirestoreFields({actorUid,action:'prompt.publish',targetId:id})},updateTransforms:[{fieldPath:'createdAt',setToServerValue:'REQUEST_TIME'}],currentDocument:{exists:false}}];
      await requestJson('POST',`${baseDocsUrl(projectId)}:commit`,accessToken,{writes});
    },
    async consumeExtractionQuota(uid, limit) {
      const { accessToken, projectId } = await getServiceAccountAccessToken(env, fetchImpl, getNowMs());
      const day=new Date(getNowMs()).toISOString().slice(0,10);
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(uid))),b=>b.toString(16).padStart(2,'0')).join('');
      const id=`${day}_${hash}`;
      for(let attempt=0;attempt<3;attempt++){
        const {data:old}=await requestJson('GET',`${baseDocsUrl(projectId)}/extraction_quota/${id}`,accessToken);
        const count=old?decodeFirestoreDocument(old).count:0;
        if(!Number.isSafeInteger(count)||count<0)throw new FirestoreServiceError('Invalid quota record.',503,'quota/invalid');
        if(count>=limit)throw new FirestoreServiceError('Daily extraction limit reached (UTC).',429,'quota/exceeded');
        try{await requestJson('POST',`${baseDocsUrl(projectId)}:commit`,accessToken,{writes:[{update:{name:docName(projectId,'extraction_quota',id),fields:encodeFirestoreFields({count:count+1,day})},currentDocument:old?{updateTime:old.updateTime}:{exists:false}}]});return;}catch(e){if(e.status!==409||attempt===2)throw e;}
      }
    },
    async queryByOwner(collection, userId, limit = 50) {
      const { accessToken, projectId } = await getServiceAccountAccessToken(env, fetchImpl, getNowMs());
      const { data } = await requestJson(
        'POST',
        `${baseDocsUrl(projectId)}:runQuery`,
        accessToken,
        {
          structuredQuery: {
            from: [{ collectionId: collection }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'userId' },
                op: 'EQUAL',
                value: { stringValue: userId },
              },
            },
            limit,
          },
        }
      );

      if (!Array.isArray(data)) return [];
      return data
        .filter((row) => row && row.document)
        .map((row) => decodeFirestoreDocument(row.document))
        .filter(Boolean);
    },
  };
}

import {securityMethods} from './security/firestore-extensions.mjs';
