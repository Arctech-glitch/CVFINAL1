import { verifyFirebaseIdToken } from '../firebase-auth-verify.mjs';
import { createFirestoreClient } from '../firestore-rest.mjs';
import {
  createUserCV,
  deleteUserCV,
  getUserCV,
  listUserCVs,
  mapStage2Error,
  updateUserCV,
} from '../firestore-service.mjs';
import { ValidationError } from '../sanitize.mjs';

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

async function parseJsonBody(request) {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected JSON object');
    }
    return parsed;
  } catch {
    throw new ValidationError('Invalid JSON request body.', 400, 'validation/invalid-json');
  }
}

export async function handleCvsRequest(request, options = {}) {
  const env = options.env || process.env;
  const store = options.store || createFirestoreClient({ env });

  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(request.method)) {
    return json({ error: 'Method not allowed.', code: 'http/method-not-allowed' }, 405);
  }

  try {
    const verifiedUser = await verifyFirebaseIdToken(
      request.headers.get('authorization') || '',
      { env, ...(options.authOptions || {}) }
    );
    if(!options.store){const minute=Math.floor(Date.now()/60000);await store.reserveCounter('api_rate',`${verifiedUser.uid}_${minute}`,60);}

    const url = new URL(request.url);
    const id = (url.searchParams.get('id') || '').trim();
    if(request.method==='GET' && url.searchParams.get('allowance')==='1'){if(!verifiedUser.emailVerified) return json({error:'Verify your email.'},403);return json({allowance:await store.getAllowance(verifiedUser.uid)});}

    if (request.method === 'GET') {
      if (id) {
        const cv = await getUserCV(verifiedUser, id, store);
        return json({ cv }, 200);
      }
      const cvs = await listUserCVs(verifiedUser, store);
      return json({ cvs }, 200);
    }

    if (request.method === 'POST') {
      const body = await parseJsonBody(request);
      const cv = await createUserCV(verifiedUser, body, store);
      return json({ cv }, 201);
    }

    if (request.method === 'PUT') {
      if (!id) {
        throw new ValidationError('Query parameter id is required for updating a CV.', 400, 'validation/missing-id');
      }
      const body = await parseJsonBody(request);
      const cv = await updateUserCV(verifiedUser, id, body, store);
      return json({ cv }, 200);
    }

    if (request.method === 'DELETE') {
      if (!id) {
        throw new ValidationError('Query parameter id is required for deleting a CV.', 400, 'validation/missing-id');
      }
      const result = await deleteUserCV(verifiedUser, id, store);
      return json(result, 200);
    }

    return json({ error: 'Method not allowed.' }, 405);
  } catch (err) {
    const mapped = mapStage2Error(err);
    return json(mapped.body, mapped.status);
  }
}

export default async function cvsFunction(request) {
  return handleCvsRequest(request);
}
