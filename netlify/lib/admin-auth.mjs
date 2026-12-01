import {HttpError} from './firestore.mjs';
export function authConfigured(env=process.env){return !!(env.FIREBASE_PROJECT_ID&&env.FIREBASE_WEB_API_KEY&&env.ADMIN_EMAIL&&env.ADMIN_UID);}
export async function verifyAdmin(request,env=process.env,fetcher=fetch){
 if(!authConfigured(env))throw new HttpError(503,'Admin authentication not configured.');
 const token=request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];if(!token||token.length>10000)throw new HttpError(401,'Sign in required.');
 let claims;try{claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());}catch{throw new HttpError(401,'Invalid session.');}
 const now=Date.now()/1000;if(claims.aud!==env.FIREBASE_PROJECT_ID||claims.iss!==`https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`||!Number.isFinite(claims.exp)||claims.exp<=now||!Number.isFinite(claims.auth_time))throw new HttpError(401,'Session expired or invalid.');
 // Google validates the actual signed token. Decoded claims alone never authorize a request.
 const r=await fetcher(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token}),signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw new HttpError(r.status>=500||r.status===429?503:401,'Session verification failed.');
 const user=(await r.json()).users?.[0];if(!user||user.disabled||!user.emailVerified||user.localId!==env.ADMIN_UID||claims.sub!==user.localId||user.email?.toLowerCase()!==env.ADMIN_EMAIL.trim().toLowerCase())throw new HttpError(403,'This account is not authorized.');
 if(user.validSince&&claims.auth_time<Number(user.validSince))throw new HttpError(401,'Session revoked.');
 return {uid:user.localId,email:user.email};
}
