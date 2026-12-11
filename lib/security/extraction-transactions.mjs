import { HttpError } from '../cf-security.mjs';

// Preserve the existing UTC quota document IDs and 5-minute lease. All writes
// are conditional and in one atomic Firestore commit. Reads are independent.
export function createExtractionTransactions({credentials,read,value,update,commit,retry,getNowMs}) {
  return {
    async beginExtraction(uid, requestId, limit = 10) {
      if (typeof uid !== 'string' || !uid || typeof requestId !== 'string' || !requestId || !Number.isSafeInteger(limit) || limit <= 0) throw new HttpError(400,'Invalid extraction admission.');
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(uid))),b=>b.toString(16).padStart(2,'0')).join('');
      return retry(async()=>{
        const c=await credentials();
        const now=getNowMs(), day=new Date(now).toISOString().slice(0,10), id=`${day}_${hash}`;
        const [leaseRaw,quotaRaw]=await Promise.all([read(c,'extraction_leases',uid),read(c,'extraction_quota',id)]);
        const lease=value(leaseRaw), quota=value(quotaRaw);
        if (leaseRaw && (!Number.isSafeInteger(lease?.until) || lease.until<0)) throw new HttpError(503,'Extraction lease unavailable.');
        if (lease?.until>now) throw new HttpError(429,'An extraction is already running.');
        const count=quotaRaw?quota?.count:0;
        if (!Number.isSafeInteger(count)||count<0) throw new HttpError(503,'Invalid quota record.');
        if (count>=limit) throw new HttpError(429,'Daily extraction limit reached (UTC).');
        await commit(c,[update(c,'extraction_leases',uid,{requestId,until:getNowMs()+300000},leaseRaw),update(c,'extraction_quota',id,{count:count+1,day},quotaRaw)]);
      });
    },
  };
}
