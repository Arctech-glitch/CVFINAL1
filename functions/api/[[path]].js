import { getPublicAuthConfig } from '../../lib/firebase-config.mjs';
import { verifyFirebaseIdToken } from '../../lib/firebase-auth-verify.mjs';
import { handleCvsRequest } from '../../netlify/functions/cvs.mjs';
import { handleUserRequest } from '../../netlify/functions/user.mjs';
import { handleExtractionsRequest } from '../../netlify/functions/extractions.mjs';
import { extract } from '../../lib/cf-extract.mjs';
import { admin } from '../../lib/cf-admin.mjs';
import { documents } from '../../lib/cf-documents.mjs';
import { storageEnabled } from '../../lib/cf-r2.mjs';
import { json,assertOrigin,boundedRequest,safeError } from '../../lib/cf-security.mjs';
export async function onRequest({request,env}){try{assertOrigin(request);const path=new URL(request.url).pathname.replace(/\/$/,'');const method=request.method;if(path==='/api/health'&&method==='GET')return json({ok:true,runtime:'cloudflare-pages-functions',r2Bound:!!env.CV_DOCUMENTS,r2ArchiveEnabled:storageEnabled(env)});if(path==='/api/auth-config'&&method==='GET'){const config=getPublicAuthConfig(env);return json(config,config.configured?200:503);}if(path==='/api/auth-session'&&method==='GET'){const user=await verifyFirebaseIdToken(request.headers.get('authorization')||'',{env});return json({authenticated:true,user});}if(path==='/api/extract')return await extract(request,env);if(path==='/api/admin')return await admin(request,env);if(path==='/api/documents')return await documents(request,env);const handler={'/api/cvs':handleCvsRequest,'/api/user':handleUserRequest,'/api/extractions':handleExtractionsRequest}[path];if(handler){const safe=await boundedRequest(request,1024*1024);return await handler(safe,{env});}return json({error:'API route or method not found.'},404);}catch(e){return safeError(e);}}
