export class DocumentError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function invalidSignature() {
  throw new DocumentError('invalid-signature', 'File content does not match its extension or is damaged.');
}

export function emptyDocument() {
  throw new DocumentError('no-readable-content', 'No readable content was found in this document.');
}

export function passwordProtected() {
  throw new DocumentError('password-protected', 'Remove the document password, then upload an unlocked copy.');
}
