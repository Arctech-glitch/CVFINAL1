import mammoth from 'mammoth/mammoth.browser.js';
import { DOMParser } from '@xmldom/xmldom';
import { validateDocx } from '../cf-security.mjs';
import { DocumentError, emptyDocument, passwordProtected } from './errors.mjs';

const MAX_XML_BYTES = 2 * 1024 * 1024;
const wordNamespaces = [
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
];

async function verifyEntry(bytes, { offset, compressed, size, method }, xml) {
  const input = bytes.subarray(offset, offset + compressed);
  if (method === 0) return xml ? input : null;
  const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const decoded = xml ? new Uint8Array(size) : null;
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > size) {
        await reader.cancel();
        throw new DocumentError('unsafe-docx', 'DOCX expands beyond its declared size.');
      }
      if (decoded) decoded.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (length !== size) throw new DocumentError('invalid-docx', 'DOCX contains damaged data.');
  return decoded;
}

function readXml(bytes) {
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  const xml = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DocumentError('unsafe-docx', 'DOCX contains prohibited XML declarations.');
  let elements = 0;
  for (let next = xml.indexOf('<'); next >= 0; next = xml.indexOf('<', next + 1)) {
    if (++elements > 80_000) throw new DocumentError('unsafe-docx', 'DOCX contains too many XML elements.');
  }
  return xml;
}

function readSupplement(xml) {
  const document = new DOMParser({
    errorHandler: { warning() {}, error() { throw new Error('invalid XML'); }, fatalError() { throw new Error('invalid XML'); } },
  }).parseFromString(xml, 'application/xml');
  const namespace = document.documentElement?.namespaceURI;
  if (!wordNamespaces.includes(namespace)) return '';
  return Array.from(document.getElementsByTagNameNS(namespace, 'p'), paragraph =>
    Array.from(paragraph.getElementsByTagNameNS(namespace, 't'), text => text.textContent).join('')
  ).join('\n').trim();
}

export async function readDocx(bytes) {
  if ([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((byte, i) => bytes[i] === byte)) {
    const container = new TextDecoder('utf-16le').decode(bytes);
    if (container.includes('EncryptedPackage') || container.includes('EncryptionInfo')) passwordProtected();
  }
  let entries;
  try {
    entries = validateDocx(bytes);
  } catch (error) {
    if (error.code === 'password-protected') passwordProtected();
    throw new DocumentError(error.status === 413 ? 'unsafe-docx' : 'invalid-docx', error.message);
  }
  const supplemental = new Set();
  let xmlBytes = 0;
  let supplementLength = 0;
  try {
    for (const entry of entries) {
      const xml = /\.(?:xml|rels)$/i.test(entry.name);
      if (xml && (xmlBytes += entry.size) > MAX_XML_BYTES) throw new DocumentError('unsafe-docx', 'DOCX expands beyond the XML safety limit.');
      const expanded = await verifyEntry(bytes, entry, xml);
      if (!xml) continue;
      const content = readXml(expanded);
      if (/^word\/(?:header\d+|footer\d+|footnotes|endnotes)\.xml$/i.test(entry.name)) {
        const text = readSupplement(content);
        if (text && !supplemental.has(text)) {
          supplementLength += text.length;
          if (supplementLength > 100_000) throw new DocumentError('text-too-large', 'Readable text exceeds the 100,000 character limit.');
          supplemental.add(text);
        }
      }
    }
  } catch (error) {
    if (error instanceof DocumentError) throw error;
    throw new DocumentError('invalid-docx-entry', 'DOCX contains damaged compressed data or invalid XML.');
  }
  let result;
  try {
    // Mammoth's browser entry expects the exact file ArrayBuffer.
    result = await mammoth.extractRawText({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  } catch {
    throw new DocumentError('docx-parser-error', 'Unable to read the Word document.');
  }
  const text = [result.value.trim(), ...supplemental].filter(Boolean).join('\n\n');
  if (!text) emptyDocument();
  return text;
}
