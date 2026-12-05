import { Buffer } from 'node:buffer';
import { DOCUMENT_MIME, documentExtension } from '../../public/js/document-formats.mjs';
import { scrubSensitiveIdentifiers } from '../sanitize.mjs';
import { hasDocumentFacts } from '../../public/js/document-merge.mjs';
import { DocumentError, emptyDocument, invalidSignature } from './errors.mjs';
import { readDocx } from './docx.mjs';
import { isCVForgeExport, readCVForgeExport } from './cv-json.mjs';
import { validateJpeg, validatePdf, validatePng, validateWebp } from './media.mjs';
import { enforceTextLimit, readCsv, readJson, readText } from './text.mjs';

const asText = (value, sourceText = value) => {
  const text = scrubSensitiveIdentifiers(enforceTextLimit(value), 100_000);
  if (!text) emptyDocument();
  return { part: { text }, sourceText };
};

const governmentField = /^(?:aadhaar|aadhar|uidai|pan|passport|voterid|nationalid|taxid|socialsecurity|ssn|governmentid|driverlicen[cs]e|drivinglicen[cs]e)(?:number|no|card|id)?$/i;
const omitGovernmentFields = (key, value) => governmentField.test(key.replace(/[^a-z]/gi, '')) ? undefined : value;

const media = (validate) => (bytes, mime_type) => {
  validate(bytes);
  return { part: { inline_data: { mime_type, data: Buffer.from(bytes).toString('base64') } } };
};

const adapters = {
  pdf: media(validatePdf),
  docx: async (bytes) => asText(await readDocx(bytes)),
  jpg: media(validateJpeg),
  jpeg: media(validateJpeg),
  png: media(validatePng),
  webp: media(validateWebp),
  txt: (bytes) => asText(readText(bytes)),
  csv: (bytes) => asText(readCsv(bytes)),
  json: (bytes) => {
    const value = readJson(bytes);
    if (!isCVForgeExport(value)) {
      const source = enforceTextLimit(JSON.stringify(value));
      return asText(JSON.stringify(value, omitGovernmentFields), source);
    }
    const result = readCVForgeExport(value);
    if (!hasDocumentFacts(result.facts) && !['achievements', 'customSections'].some(field => result.cv[field].length)) emptyDocument();
    return result;
  },
};

export async function prepareDocument(file) {
  const format = documentExtension(file.name);
  if (!Object.hasOwn(DOCUMENT_MIME, format)) throw new DocumentError('unsupported-format', 'This file format is not supported.');
  if (!file.size) emptyDocument();
  // Browser MIME labels vary by OS. Validate the bytes, and reject contradictory media labels.
  const mime = DOCUMENT_MIME[format];
  const declared = file.type.split(';')[0].trim().toLowerCase();
  if ((declared.startsWith('image/') && declared !== mime &&
      !(declared === 'image/jpg' && mime === 'image/jpeg')) ||
      (declared === 'application/pdf' && format !== 'pdf')) invalidSignature();
  const result = await adapters[format](new Uint8Array(await file.arrayBuffer()), mime);
  return { ...result, format };
}
