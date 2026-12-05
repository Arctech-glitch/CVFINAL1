export class HttpError extends Error { constructor(status,message){super(message);this.status=status;} }
export const json=(body,status=200,headers={})=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',...headers}});
export function assertOrigin(request){const origin=request.headers.get('Origin');if(origin && origin!==new URL(request.url).origin)throw new HttpError(403,'Cross-origin request denied.');}
export function assertAdmin(user,env){if(!env.ADMIN_UID||!env.ADMIN_EMAIL)throw new HttpError(503,'Admin is not configured.');if(!user.emailVerified||user.uid!==env.ADMIN_UID||String(user.email).toLowerCase()!==String(env.ADMIN_EMAIL).toLowerCase())throw new HttpError(403,'Admin access denied.');return user;}
export async function boundedRequest(request,limit){if(!request.body)return request;const length=request.headers.get('content-length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))throw new HttpError(413,'Request too large.');const reader=request.body.getReader();const chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw new HttpError(413,'Request too large.');}chunks.push(value);}}finally{reader.releaseLock();}const body=new Uint8Array(size);let offset=0;for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.byteLength;}const headers=new Headers(request.headers);headers.delete('content-length');return new Request(request.url,{method:request.method,headers,body});}
export function assertId(id){if(typeof id!=='string'||!/^[A-Za-z0-9_-]{3,128}$/.test(id))throw new HttpError(400,'Invalid ID.');return id;}
export function safeError(error){const status=Number(error?.status);return json({error:status>=400&&status<500?error.message:status===503?'Service temporarily unavailable.':'Server operation failed.'},status>=400&&status<=599?status:500);}
export function validateDocx(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset) => view.getUint16(offset, true);
  const u32 = (offset) => view.getUint32(offset, true);
  const invalid = () => { throw new HttpError(400, 'Invalid DOCX archive.'); };
  const checkPassword = (flags) => {
    if (flags & 0x2041) {
      const error = new HttpError(400, 'Password-protected DOCX.');
      error.code = 'password-protected';
      throw error;
    }
  };
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === bytes.length) { end = i; break; }
  }
  if (end < 0) invalid();
  const count = u16(end + 10), directory = u32(end + 16);
  if (u16(end + 4) || u16(end + 6) || count !== u16(end + 8) || count > 1000 || directory + u32(end + 12) !== end) invalid();
  const names = new Set();
  const entries = [];
  let pos = directory, total = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) invalid();
    const flags = u16(pos + 8), method = u16(pos + 10), crc = u32(pos + 16);
    const compressed = u32(pos + 20), size = u32(pos + 24);
    const nameLength = u16(pos + 28), extraLength = u16(pos + 30), comment = u16(pos + 32);
    const local = u32(pos + 42), next = pos + 46 + nameLength + extraLength + comment;
    checkPassword(flags);
    if (![0, 8].includes(method) || next > end || u16(pos + 34) || local + 30 > directory || u32(local) !== 0x04034b50) invalid();

    checkPassword(u16(local + 6));
    const localNameLength = u16(local + 26);
    const offset = local + 30 + localNameLength + u16(local + 28);
    const dataEnd = offset + compressed;
    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLength);
    if (u16(local + 6) !== flags || u16(local + 8) !== method || dataEnd > directory ||
        (method === 0 && compressed !== size) || localNameLength !== nameLength ||
        !nameBytes.every((byte, j) => byte === bytes[local + 30 + j])) invalid();

    let entryEnd = dataEnd;
    if (flags & 8) {
      if (dataEnd + 12 > directory) invalid();
      const descriptor = u32(dataEnd) === 0x08074b50 ? dataEnd + 4 : dataEnd;
      entryEnd = descriptor + 12;
      if (entryEnd > directory || u32(descriptor) !== crc || u32(descriptor + 4) !== compressed || u32(descriptor + 8) !== size) invalid();
    } else if (u32(local + 14) !== crc || u32(local + 18) !== compressed || u32(local + 22) !== size) invalid();

    const name = new TextDecoder().decode(nameBytes);
    if (!name || names.has(name) || name.includes('\\') || name.startsWith('/') || name.split('/').includes('..') || name.includes('\0')) invalid();
    names.add(name);
    total += size;
    if (size > 8 * 1024 * 1024 || total > 16 * 1024 * 1024) throw new HttpError(413, 'DOCX expands beyond the safety limit.');
    entries.push({ name, local, entryEnd, offset, compressed, size, method });
    pos = next;
  }
  if (pos !== end || !names.has('word/document.xml')) invalid();
  entries.sort((a, b) => a.local - b.local);
  if (entries.some((entry, i) => entry.local < (entries[i - 1]?.entryEnd ?? 0))) invalid();
  return entries;
}
