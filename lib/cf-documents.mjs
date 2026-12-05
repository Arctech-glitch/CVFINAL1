import { HttpError, json } from './cf-security.mjs';
import { verifyFirebaseIdToken, requireVerifiedEmail } from './firebase-auth-verify.mjs';
import { deleteArchivePage } from './cf-r2.mjs';
export async function documents(request,env){
  if(request.method!=='DELETE')return json({error:'Method not allowed.'},405);
  const user=await verifyFirebaseIdToken(request.headers.get('authorization')||'',{env});
  requireVerifiedEmail(user);
  if(request.headers.get('x-delete-archive')!=='yes')throw new HttpError(400,'Explicit deletion confirmation required.');
  return json(await deleteArchivePage(env.CV_DOCUMENTS,user.uid));
}
