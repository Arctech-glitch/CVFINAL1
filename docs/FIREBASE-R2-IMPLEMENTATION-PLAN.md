# CVForge — Firebase + Cloudflare R2 Implementation Plan

**Status:** Planning only — implementation requires explicit approval  
**Target branch:** `feature/firebase-r2`  
**Starting point:** Original `main`, commit `c2d5621`  
**Reference contract:** `docs/firebase-contract.md`

---

# 1. Project objective

Extend the existing CVForge application with persistent cloud accounts, saved CVs, sanitized extracted information and private original-document storage.

The existing application already has working document extraction, CV creation, editing, templates, rendering and downloading.

The purpose is to add cloud functionality around those existing features, not rebuild them.

## Final architecture

| Service | Responsibility |
|---|---|
| Firebase Authentication | Registration, email verification, login, logout and Google sign-in |
| Cloud Firestore | User profiles, sanitized extracted information, saved CVs and document metadata |
| Cloudflare R2 | Private original uploaded documents and profile photos, if approved |
| Existing Gemini integration | Existing document extraction, unchanged |
| Existing Netlify/Express backend | Secure server-side integration |

Firebase Storage will NOT be used.

Cloudflare R2 replaces Firebase Storage only. Firebase Authentication and Firestore remain.

Reuse the existing backend. Do not introduce Cloudflare Workers or another backend architecture unless a documented technical requirement is identified and explicitly approved.

# 2. Git and branch rules

Relevant branches:

- `main`: original working application.
- `feature/admin-console`: separate Admin Console and Firebase contract work.
- `feature/firebase-r2`: our integration branch.

Rules:

1. Work exclusively on `feature/firebase-r2`.
2. This branch starts from original `main`, commit `c2d5621`.
3. Never modify `main`.
4. Never modify `feature/admin-console`.
5. Never merge, rebase, cherry-pick or copy the Admin Console implementation.
6. Use the Admin Console branch only as a reference for its contract and relevant documentation.
7. Keep all integration work isolated on `feature/firebase-r2`.
8. Commit and push only after explicit approval.
9. Merging is a separate final decision and requires explicit approval.
10. Never deploy without approval.

# 3. Existing Firebase contract

The original `docs/firebase-contract.md` is the reference contract.

Follow its collection names, required fields, optional fields, data ownership, security requirements and Admin Console compatibility requirements.

Existing collections:

| Collection | Purpose |
|---|---|
| `users/{uid}` | User profile |
| `extractions/{id}` | Sanitized extracted information |
| `cvs/{id}` | Saved CVs |
| `extraction_logs/{id}` | Extraction history |
| `prompt_versions/{id}` | Admin-managed prompt versions |
| `app_config/extraction` | Active extraction configuration |
| `audit_logs/{id}` | Admin audit records |

Important requirements:

- Preserve the existing CV object schema from `public/js/state.js`.
- Preserve the existing extraction JSON schema.
- Enforce user ownership.
- Admin-owned collections must not be writable from the browser.
- `role` is display-only and never grants admin authorization.
- Service-account credentials must never be exposed to frontend code.
- Preserve Admin Console compatibility.
- Use server timestamps where appropriate.
- Follow the original contract's authentication and authorization requirements.

Do not independently redesign existing collections or invent undocumented fields and status enums.

## 3.1 Existing contract fields

The following fields must remain compatible with the original contract:

**`users/{uid}`**

Required: `name`, `email`, `createdAt`

Optional: `status`, `role` (display-only).

**`extractions/{id}`**

Required: `userId`, `extractedData`, `status`, `createdAt`

Optional: `reviewedData`, `model`, `promptVersionId`, `documentCategory`, `durationMs`.

**`cvs/{id}`**

Required: `userId`, `cvData`, `templateId`, `createdAt`, `updatedAt`

Optional: `extractionId`, `status`.

The `cvData` must match the existing CV object in `public/js/state.js`.

**`extraction_logs/{id}`**

Required: `requestId`, `status`, `createdAt`

Optional: `model`, `errorCode`, `durationMs`, `promptVersionId`.

Admin-owned collections:

- `prompt_versions/{id}`
- `app_config/extraction`
- `audit_logs/{id}`

These must remain under the Admin Console's server-side ownership rules.

Use the actual prompt ID returned by `getExtractionPrompt()`, including `builtin-fallback`, when wiring extraction records and logs.

## 3.2 Proposed additional document metadata collection

The original Firebase contract does not define original uploaded-document metadata.

A separate extension is proposed:

`documents/{documentId}`

Proposed fields:

| Field | Purpose |
|---|---|
| `userId` | Firebase owner UID |
| `originalFilename` | Original filename |
| `storageKey` | Private R2 object key |
| `mimeType` | File content type |
| `sizeBytes` | File size |
| `createdAt` | Creation timestamp |
| `status` | Upload/storage status |

This is an extension, not part of the original contract.

Its schema, access rules and compatibility must be reviewed and approved before implementation.

Do not change the existing collections to accommodate it.

The actual document binary must never be stored in Firestore.

# 4. Cloudflare R2 storage architecture

R2 will store approved original uploaded documents and profile photos, if profile-photo storage is included in the approved scope.

Supported document formats must follow the existing application's upload validation.

Suggested object-key format:

`users/{uid}/documents/{documentId}`

Profile photos:

`users/{uid}/profile/{photoId}`

Requirements:

- Keep the bucket private.
- Never create permanent public document URLs.
- Keep R2 credentials exclusively server-side.
- Validate file type and file size.
- Verify Firebase identity and document ownership.
- Use appropriately authorized temporary upload and download access.
- Implement deletion and failure recovery for R2 objects and Firestore metadata.
- Never expose unrestricted bucket access.

## 4.1 Upload workflow

For a registered user:

1. Authenticate the user.
2. User selects an original document.
3. Existing application validates the document.
4. Present the document-storage consent request.
5. Record the user's explicit consent decision.
6. If consent is accepted, backend verifies the Firebase ID token and authorizes private R2 upload.
7. Store the original document in R2.
8. Store approved document metadata in Firestore.
9. Continue the existing Gemini extraction process.
10. Sanitize extracted information.
11. Persist permitted extracted information in Firestore only under the approved consent.
12. Associate the extraction with saved CVs when appropriate.

The consent check must happen before R2 upload or Firestore persistence.

A temporary signed upload URL may be used if the implementation audit confirms it is appropriate and secure.

## 4.2 Download workflow

1. User requests an original document.
2. Backend verifies Firebase identity.
3. Backend verifies document ownership.
4. Backend authorizes temporary download access.
5. User receives access to the private file.

Never expose R2 secret credentials or unrestricted bucket access.

## 4.3 Failure handling

Handle cases including:

- R2 upload failure.
- Firestore metadata write failure.
- Extraction failure.
- Interrupted uploads.
- Missing R2 objects.
- Failed deletion.
- Inconsistent document metadata.

Implement safe cleanup and recovery so incomplete uploads do not leave uncontrolled or misleading records.

# 5. Consent, registered users and guest behavior

This section is mandatory and takes priority over any ambiguous persistence wording elsewhere in this document.

**Explicit consent is required before cloud persistence.**

Consent must be requested before original-document upload to R2 or persistence of associated document metadata and extracted information in Firestore.

## 5.1 Registered users who accept consent

- Original uploaded documents may be stored privately in R2.
- Approved document metadata may be stored in Firestore.
- Only permitted, sanitized extracted facts may be persisted in Firestore.
- Extractions may be associated with saved CVs.
- Users can retrieve their own stored documents and saved CVs.
- Access must be restricted to the authenticated owner and authorized server operations.

## 5.2 Registered users who decline consent

- Do not upload original documents to R2.
- Do not create Firestore document metadata records.
- Do not persist associated extracted document information or extraction payloads in Firestore.
- Continue temporary processing where supported by the existing application.
- Preserve existing local functionality.
- Do not silently force registration or cloud persistence.

## 5.3 Guest users

- Preserve existing guest functionality.
- Guest uploads and extracted information remain temporary/local.
- Do not create R2 records for guests.
- Do not create Firestore persistence records for guests in the initial implementation.
- Do not silently require registration for existing guest functionality.

## 5.4 Consent boundaries

Consent for document persistence is not blanket authorization for unrelated processing or permanent storage.

The implementation must distinguish between:

- Temporary document processing.
- Original-document storage.
- Extracted-information persistence.
- Document metadata persistence.
- Intentional saving of a final CV.

A final CV save is a separate user action. Do not interpret document-storage consent as automatic permission for unrelated storage.

The actual consent interface, decision handling and persistence behavior must be implemented and tested, not merely described in documentation.

The consent and retention policy must not be changed without explicit approval.

# 6. Gemini extraction — strictly protected

Gemini extraction already exists and works in the original application.

It is not part of the Firebase or R2 replacement.

Preserve:

- Existing Gemini API key configuration.
- Existing Gemini model.
- Existing extraction prompt.
- Existing document parsing.
- Existing extraction logic.
- Existing extraction JSON schema.
- Existing extraction endpoint behavior.
- Existing extraction error handling.

Do not:

- Generate a new Gemini API key.
- Replace Gemini with Cloudflare AI or another model.
- Rebuild the extraction system.
- Change the existing model default.
- Refactor extraction-related files unnecessarily.

Only the minimum integration required to associate documents, extractions and saved CVs is permitted.

Any proposed change to an extraction-related file must first be explained with:

1. Exact file and function.
2. Existing behavior.
3. Why the change is necessary.
4. Expected impact.
5. How it will be tested.

Obtain explicit approval before making such a change.

Never send uploaded identity documents to Gemini unmasked.

Never persist raw Aadhaar/PAN images, identifiers, raw prompts containing uploaded documents or unnecessary raw LLM payloads.

# 7. Privacy and security

Mandatory requirements:

- Store only CV-relevant sanitized facts.
- Obtain appropriate consent before persistence.
- Keep R2 private.
- Validate file type, size and ownership.
- Verify Firebase identity server-side.
- Never trust a client-supplied UID.
- Enforce Firestore ownership rules.
- Keep service-account and R2 credentials server-side.
- Never expose server secrets in browser code.
- Implement appropriate deletion of document metadata and corresponding R2 objects.
- Prevent unauthorized access to user data.
- Preserve Admin Console security requirements.

Firebase service-account access bypasses Firestore security rules.

Admin APIs must follow the original contract's verification requirements, including Firebase ID token validation, verified email, exact UID, correct project, expiry and revocation checks where supported.

Use least-privilege service-account permissions.

Never use public rules such as `allow read, write: if true`.

Never introduce broad wildcard rules that override narrower security restrictions.

If all writes are performed through a verified server, deny direct client writes as appropriate.

Deny direct client access to Admin-owned collections and extraction logs according to the original contract.

Test security rules using Firebase Emulator where available.

Do not claim security rules have been tested unless the tests actually ran.

# 8. Existing application protection

The following areas are protected:

- Gemini extraction.
- CV editor.
- Existing templates.
- CV rendering.
- CV downloading.
- Guest/local functionality.
- Existing document parsing.
- Existing upload behavior, except for the minimum approved cloud integration.
- Existing application routes and layout.
- Existing local CV-saving behavior.

Do not refactor these areas as part of cloud integration.

Minimal integration changes are permitted only where necessary.

Every change must have a documented reason and appropriate test.

# 9. Predetermined implementation stages

No stage starts until the preceding stage has been completed, reported and approved.

## Stage 0 — Complete read-only audit

### Implementation tasks

- Inspect the complete original `main` application.
- Inspect the Admin Console branch documentation without switching branches.
- Read the original Firebase contract.
- Map the existing upload and extraction workflow.
- Map the existing local CV-saving workflow.
- Identify current backend endpoints.
- Identify deployment environment.
- Identify existing environment variables.
- Identify all required integration points.
- Review consent integration requirements.
- Review the proposed `documents` metadata extension.
- Produce a file-by-file change plan.
- Identify dependencies, technical risks and testing requirements.

### User tasks

- Review the audit.
- Confirm the final architecture.
- Review the proposed document metadata schema.
- Approve Stage 1.

**No code modifications during Stage 0.**

## Stage 1 — Firebase Authentication

### Implementation tasks

- Implement registration.
- Implement email/password login.
- Implement email verification.
- Implement logout.
- Implement Google sign-in.
- Preserve guest mode.
- Handle verified and unverified accounts.
- Handle authentication errors and session persistence.
- Add appropriate tests.

### User tasks

- Create or confirm the Firebase project.
- Enable Email/Password authentication.
- Enable Google authentication.
- Register the web application.
- Configure authorized domains.
- Provide public Firebase web configuration locally through the approved environment setup.

Approval required before proceeding.

## Stage 2 — Firestore

### Implementation tasks

- Implement user profiles.
- Implement multiple CV saving and retrieval.
- Implement sanitized extraction persistence.
- Implement approved document metadata persistence.
- Follow the original Firebase contract.
- Preserve existing data schemas.
- Implement and review Firestore security rules.
- Enforce user ownership and data isolation.
- Preserve Admin Console compatibility.

### User tasks

- Confirm Firestore database creation and region.
- Review proposed security rules.
- Review the document metadata extension.
- Approve deployment only after testing.

No deployment without approval.

## Stage 3 — Cloudflare R2

### Implementation tasks

- Implement private R2 integration.
- Implement secure upload authorization.
- Implement upload and download.
- Implement approved metadata persistence.
- Implement ownership validation.
- Implement deletion.
- Implement failure recovery.
- Add focused tests.

### User tasks

- Create or confirm a Cloudflare account.
- Create the R2 bucket.
- Generate the required R2 credentials.
- Configure credentials locally or in the approved deployment environment.
- Never send secrets through chat.
- Never commit secrets to Git.

The bucket must remain private.

## Stage 4 — Existing workflow integration

### Implementation tasks

- Connect the existing upload workflow to R2.
- Enforce consent before cloud persistence.
- Preserve temporary processing when consent is declined.
- Associate stored documents with extraction records.
- Save only permitted sanitized extracted information.
- Associate extraction records with saved CVs.
- Preserve Gemini extraction behavior.
- Preserve guest mode.
- Test upload, extraction, persistence, retrieval and reopening.

### User tasks

- Perform real upload tests.
- Verify original document retrieval.
- Verify extracted information.
- Verify saved CVs.
- Verify behavior when consent is declined.

## Stage 5 — Security and regression testing

Test:

1. Registration and login.
2. Google sign-in.
3. Email verification.
4. Logout.
5. Guest functionality.
6. Guest local CV saving.
7. Consent acceptance.
8. Consent rejection.
9. Temporary processing without cloud persistence.
10. Original document upload.
11. Original document retrieval.
12. File ownership.
13. Firestore data isolation.
14. CV saving and reopening.
15. Multiple CVs for one user.
16. Extraction persistence.
17. Extraction logging.
18. Existing Gemini extraction.
19. Document categorization.
20. CV editor.
21. Templates.
22. PDF export.
23. Existing routes and navigation.
24. Error recovery.
25. Unauthorized access.
26. Secret exposure.
27. R2 and Firestore deletion consistency.

Use Firebase Emulator or other appropriate test environments where available.

Never report a test as passed unless it actually ran and passed.

## Stage 6 — Final review and Git delivery

- Inspect the complete Git diff.
- Confirm original extraction behavior remains intact.
- Confirm existing functionality remains intact.
- Confirm consent rules are enforced.
- Confirm no changes to `main`.
- Confirm no changes to the Admin Console branch.
- Check for leaked credentials.
- Run the complete relevant test suite.
- Report exact files changed.
- Report tests actually executed and their results.
- Obtain explicit approval.
- Commit and push the feature branch only after approval.

Merging is a separate final decision and is not authorized by this plan.

# 10. Environment variables and user credentials

Before asking the user for any API keys or credentials:

1. Identify the exact service requiring them.
2. Explain why the credential is necessary.
3. Explain where it will be stored.
4. Explain whether it is public configuration or a secret.
5. Explain which user action is required.
6. Confirm that existing Gemini configuration does not need replacement.

Do not invent environment-variable names.

Do not request credentials in chat.

Do not overwrite an existing `.env` file without explicit approval.

Keep `.env` ignored by Git.

Use `.env.example` only for placeholders.

Never expose service-account or R2 credentials in frontend code.

# 11. Mandatory instructions for implementation tools

For Claude, Antigravity or any other implementation tool:

- Work only on the approved branch.
- Work on one stage at a time.
- Never move to the next stage without approval.
- Explain planned changes before implementing them.
- Make the smallest necessary code changes.
- Do not refactor unrelated code.
- Do not change Gemini extraction unnecessarily.
- Do not install dependencies without explaining the need.
- Do not change Firebase or Cloudflare Console settings without approval.
- Do not deploy without approval.
- Do not commit or push without approval.
- Do not merge branches.
- Report exact files changed.
- Report tests actually executed.
- Report all blockers honestly.
- Stop and ask if a genuine technical decision is not specified.
- Do not silently change the architecture, consent policy or Firebase contract.
- Do not repeatedly revise the agreed requirements for minor wording or preference changes.

If a genuine technical blocker requires changing an approved requirement, explain the evidence, impact and proposed alternative and wait for approval.

# 12. Definition of completion

The project is complete when:

- Registered users can authenticate.
- Email verification works.
- Google sign-in works.
- Original documents are stored privately in R2 only after consent.
- Consent rejection prevents cloud persistence.
- Extracted CV facts are sanitized and saved in Firestore only when permitted.
- Approved document metadata is stored in Firestore.
- Users can save and retrieve multiple CVs.
- Document, extraction and CV associations are correct.
- User ownership is enforced.
- Guest mode remains temporary and functional.
- Existing Gemini extraction remains functional.
- CV editing, templates, rendering and downloading remain functional.
- Admin Console compatibility is preserved.
- Security and regression testing passes.
- The feature branch is reviewed and approved.

**Core principle: Preserve what already works. Add only the cloud functionality that is missing. Follow the agreed architecture, consent policy and Firebase contract consistently. Every change must have a documented reason, an appropriate test and user approval.**