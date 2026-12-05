import { Buffer } from 'node:buffer';
import { DocumentError, invalidSignature, passwordProtected } from './errors.mjs';

const ascii = (bytes, offset, length) => Buffer.from(bytes.buffer, bytes.byteOffset + offset, length).toString('latin1');
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function validatePdf(bytes) {
  if (bytes.length < 20 || !/^%PDF-[12]\.\d/.test(ascii(bytes, 0, 8))) invalidSignature();
  const text = ascii(bytes, 0, bytes.length);
  const tail = /startxref\s+(\d+)\s+%%EOF[\x00\t\n\f\r ]*$/.exec(text);
  const pointer = Number(tail?.[1]);
  if (!tail || !Number.isSafeInteger(pointer) || pointer < 8 || pointer >= tail.index ||
      !/^(?:xref\s|\d+\s+\d+\s+obj\b)/.test(text.slice(pointer, pointer + 96))) invalidSignature();
  // Encryption is referenced from a trailer dictionary or an xref stream header.
  const xref = text.slice(pointer, tail.index);
  const dictionary = xref.startsWith('xref') ? xref.slice(xref.lastIndexOf('trailer') + 7) : xref.split(/\bstream\b/, 1)[0];
  const namesDecoded = dictionary.replace(/#([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
  if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(namesDecoded)) passwordProtected();
}

function checkDimensions(width, height) {
  if (!width || !height) invalidSignature();
  if (width > 12000 || height > 12000 || width * height > 24_000_000) {
    throw new DocumentError('image-too-large', 'Image exceeds the 12,000 pixel or 24 megapixel limit.');
  }
}

export function validatePng(bytes) {
  if (bytes.length < 45 || ![137,80,78,71,13,10,26,10].every((byte, i) => bytes[i] === byte)) invalidSignature();
  const view = viewOf(bytes);
  if (view.getUint32(8) !== 13 || ascii(bytes, 12, 4) !== 'IHDR') invalidSignature();
  checkDimensions(view.getUint32(16), view.getUint32(20));
  let hasData = false;
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length = view.getUint32(pos);
    const type = ascii(bytes, pos + 4, 4);
    pos += length + 12;
    if (pos > bytes.length) invalidSignature();
    if (type === 'acTL') throw new DocumentError('unsupported-image', 'Upload a still PNG image.');
    if (type === 'IDAT' && length) hasData = true;
    if (type === 'IEND' && length === 0 && pos === bytes.length && hasData) return;
  }
  invalidSignature();
}

export function validateJpeg(bytes) {
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) invalidSignature();
  const view = viewOf(bytes);
  let hasFrame = false;
  for (let pos = 2; pos + 4 < bytes.length;) {
    if (bytes[pos++] !== 255) invalidSignature();
    while (bytes[pos] === 255) pos++;
    const marker = bytes[pos++];
    if (pos + 2 > bytes.length) invalidSignature();
    const length = view.getUint16(pos);
    if (length < 2 || pos + length > bytes.length - 2) invalidSignature();
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8 || hasFrame) invalidSignature();
      checkDimensions(view.getUint16(pos + 5), view.getUint16(pos + 3));
      hasFrame = true;
    }
    if (marker === 0xda && hasFrame && pos + length < bytes.length - 2) return;
    pos += length;
  }
  invalidSignature();
}

export function validateWebp(bytes) {
  if (bytes.length < 26 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') invalidSignature();
  const view = viewOf(bytes);
  if (view.getUint32(4, true) + 8 !== bytes.length) invalidSignature();
  const uint24 = (pos) => bytes[pos] | bytes[pos + 1] << 8 | bytes[pos + 2] << 16;
  let hasFrame = false;
  let pos = 12;
  for (; pos + 8 <= bytes.length;) {
    const type = ascii(bytes, pos, 4);
    const size = view.getUint32(pos + 4, true);
    const data = pos + 8;
    pos = data + size + (size % 2);
    if (pos > bytes.length) invalidSignature();
    if (type === 'VP8X') {
      if (size !== 10) invalidSignature();
      if (bytes[data] & 2) throw new DocumentError('unsupported-image', 'Upload a still WEBP image.');
      checkDimensions(1 + uint24(data + 4), 1 + uint24(data + 7));
    }
    if (type === 'VP8 ') {
      if (hasFrame || size < 10 || bytes[data] & 1 || uint24(data + 3) !== 0x2a019d) invalidSignature();
      checkDimensions(view.getUint16(data + 6, true) & 0x3fff, view.getUint16(data + 8, true) & 0x3fff);
      hasFrame = true;
    }
    if (type === 'VP8L') {
      if (hasFrame || size < 5 || bytes[data] !== 0x2f) invalidSignature();
      const dimensions = view.getUint32(data + 1, true);
      checkDimensions((dimensions & 0x3fff) + 1, ((dimensions >>> 14) & 0x3fff) + 1);
      hasFrame = true;
    }
    if (type === 'ANIM' || type === 'ANMF') throw new DocumentError('unsupported-image', 'Upload a still WEBP image.');
  }
  if (pos !== bytes.length || !hasFrame) invalidSignature();
}
