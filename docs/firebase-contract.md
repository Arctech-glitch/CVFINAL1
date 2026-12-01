# Firebase integration contract (v1, proposed; agree before integration)

One Firebase project, default Cloud Firestore database, Firebase Authentication. Collections are separate, not separate projects. These are the exact data contracts for the admin reader. Document IDs should be Firestore auto IDs, UUIDs or stable Firebase UIDs (ASCII letters/digits/underscore/hyphen). The database owner should confirm field names before merging. Timestamps may be Firestore Timestamp values or ISO 8601 strings; use server timestamps for new user records.

| Collection | Required document fields | Optional fields |
|---|---|---|
| users/{uid} | name: string, email: string, createdAt: timestamp | status: string, role: string (display only, never grants admin authorization) |
| extractions/{id} | userId: string, extractedData: map matching existing extraction JSON schema, status: string, createdAt: timestamp | reviewedData: map, model: string, promptVersionId: string, documentCategory: string, durationMs: number |
| cvs/{id} | userId: string, cvData: map matching existing public/js/state.js CV object, templateId: string, createdAt: timestamp, updatedAt: timestamp | extractionId: string or null, status: string |
| extraction_logs/{id} | requestId: string, status: string, createdAt: timestamp | model: string, errorCode: string, durationMs: number, promptVersionId: string |
| prompt_versions/{id} | text: string, note: string, createdBy: UID string, createdAt: ISO timestamp | none; immutable after creation |
| app_config/extraction | activePromptVersionId: string (or builtin), updatedBy: string, updatedAt: ISO timestamp | other config preserved by atomic publish |
| audit_logs/{id} | actorUid: string, action: string, targetId: string, createdAt: ISO timestamp | none for current prompt audit |

- Colleague owns writes for `users`, `extractions`, `cvs`, `extraction_logs`. Admin panel reads them. There is intentionally no admin editing/deletion of personal records before consent, ownership and retention rules are agreed.
- Admin server owns `prompt_versions`, `app_config/extraction`, `audit_logs` for prompt mutations. Do not write these from the browser. No setup documents are required: first draft creates a version, first publish creates config atomically. Use the prompt ID in the extraction record and log when wiring the extraction persistence pipeline. `getExtractionPrompt()` already returns `{id,text}`; use its actual id in each record, including `builtin-fallback`.
- Store only CV-relevant sanitized facts. Do not store raw Aadhaar/PAN images, identifiers, raw LLM prompts containing uploaded documents, or full original payloads. Obtain appropriate consent before persistence. Admin list omits direct contact data except masked user email. Detail view contains allowed fields; ensure colleague writes sanitized data. Do not send uploaded identity documents unmasked to Gemini.
- No extra composite indexes required for the current document-list pagination and count queries. Search filters the currently loaded page only. If adding server-wide search or time sorting, choose indexes and a search strategy together.
- Firebase service-account access bypasses Firestore security rules; every admin API checks the Firebase ID token via Google Identity Toolkit, verified email, exact UID, project, expiry and revocation timestamp when provided. Assign service account only required Firestore IAM privileges. Never reuse the service account in client code.

## Rules baseline to merge, not overwrite

The Firebase owner must integrate these rules with their existing user application rules and test in the Emulator. If all data writes go via a verified server, deny client writes entirely. If client direct writes are needed, enforce userId ownership, immutable ownership on updates, schema validation and allow only fields that should be client-writable. For `prompt_versions`, `app_config`, `audit_logs` and `extraction_logs` deny all direct client access. Never use public `allow read, write: if true`. Do not place a broad wildcard allow that overrides narrower denies.

## Admin endpoint

`GET /api/admin?action=config` returns readiness and Firebase **public web** API key. All other actions require `Authorization: Bearer <Firebase ID token>`; demo-only login is absent from production.

- GET `session`, `overview`, `active`.
- GET `list&collection=cvs&pageToken=...`, `detail&collection=cvs&id=...` (allowlisted collection only).
- POST `draft` body `{text,note}`. Draft never changes production prompt.
- POST `publish` body `{id,expectedActiveId}`. Transactional commit with precondition; stale concurrent changes yield conflict. Use `id: builtin` to restore original instructions.
- POST `playground` body `{text}`. Only the built-in synthetic fixture is sent to Gemini. No persistence.

Status codes: 400 invalid input, 401 expired/missing/invalid session, 403 account not authorized, 404 missing record, 409 stale prompt, 503 service/config unavailable.

Firebase REST references: https://firebase.google.com/docs/reference/rest/auth ; https://firebase.google.com/docs/firestore/use-rest-api ; https://firebase.google.com/docs/firestore/reference/rest .
