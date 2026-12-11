export const DOCUMENT_MIME = Object.freeze({
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  json: 'application/json',
  txt: 'text/plain',
  csv: 'text/csv',
});

export const DOCUMENT_CATEGORIES = Object.freeze(['resume', 'experience', 'education', 'certificates', 'projects', 'other']);
export const MAX_DOCUMENTS = 12;
export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_DOCUMENT_BYTES = MAX_DOCUMENTS * MAX_FILE_BYTES;
export const documentExtension = (name) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() || '';
