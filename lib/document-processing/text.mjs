import { DocumentError, emptyDocument, invalidSignature } from './errors.mjs';

const MAX_TEXT = 100_000;

export function readText(bytes) {
  let text;
  try {
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    invalidSignature();
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) || /^(?:%PDF-|\{\\rtf|PK\x03\x04)/.test(text)) invalidSignature();
  if (!text.trim()) emptyDocument();
  return text;
}

export function enforceTextLimit(text) {
  if (text.length > MAX_TEXT) throw new DocumentError('text-too-large', 'Readable text exceeds the 100,000 character limit.');
  return text;
}

export function readCsv(bytes) {
  const text = enforceTextLimit(readText(bytes));
  const rows = [];
  let row = [], value = '', quoted = false, closed = false;
  const endField = () => { row.push(value); value = ''; closed = false; };
  const endRow = () => {
    endField();
    if (row.some(cell => cell.trim())) rows.push(row);
    row = [];
  };
  const malformed = () => { throw new DocumentError('invalid-csv', 'CSV contains an invalid quoted field.'); };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === ',') endField();
    else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else if (closed) malformed();
    else if (char === '"') {
      if (value) malformed();
      quoted = true;
    } else value += char;
  }
  if (quoted) malformed();
  endRow();
  if (!rows.length) emptyDocument();
  return enforceTextLimit(JSON.stringify(rows));
}

export function readJson(bytes) {
  const text = readText(bytes);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DocumentError('invalid-json', 'This file contains malformed JSON.');
  }
  if (!value || typeof value !== 'object') {
    throw new DocumentError('invalid-json', 'JSON must contain an object or an array.');
  }
  const pending = [[value, 0]];
  let count = 0, hasValue = false;
  while (pending.length) {
    const [item, depth] = pending.pop();
    if (++count > 20_000 || depth > 40) throw new DocumentError('json-too-complex', 'JSON exceeds the nesting or item limit.');
    if (item && typeof item === 'object') {
      const children = Object.values(item);
      if (pending.length + children.length + count > 20_000) throw new DocumentError('json-too-complex', 'JSON exceeds the nesting or item limit.');
      for (const child of children) pending.push([child, depth + 1]);
    } else if (item !== null && String(item).trim()) hasValue = true;
  }
  if (!hasValue) emptyDocument();
  return value;
}
