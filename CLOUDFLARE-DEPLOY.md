# CVForge Cloudflare migration kit — phase 1

## Status and scope
This is an assembly kit, not a preassembled copy of the upstream repo. GitHub connector read access was confirmed, but the execution environment cannot download the source archive or install packages. `assemble.mjs` fetches the pinned source commit `7ede9474f31c2b1a4ebebe2d27d30e0c5c0698cc` from Arctech-glitch/CVFINAL1 on your machine, verifies the commit and critical source blobs, then adds the migration files in a new directory. Original GitHub repo is not modified. Original visual frontend is retained. Admin is new because the source tree contains no admin implementation. R2 is deliberately excluded. Existing legacy Node/Netlify files are retained for regression tests only; they are not exposed by Cloudflare.

## 1. Assemble on Windows
Install Git and Node.js 22 LTS or newer. Extract the kit. Open PowerShell in that folder. Run:

```powershell
node .\assemble.mjs
cd .\CVFINAL1-CLOUDFLARE
npm ci
npm install --save-dev --save-exact wrangler
npm test
npm run test:cloudflare
```

The assembler initializes a new Git repo with no upstream history. If a destination already exists, use `node .\assemble.mjs E:\CVFINAL1-CLOUDFLARE-NEW`. It refuses to overwrite. If git fetch or patch validation fails, do not deploy. No real credentials are included. Run `npm audit --omit=dev` and `npm audit` and review results; do not blindly use `npm audit fix --force`. If an upstream test fails, stop and investigate. Wrangler is installed and pinned on your machine because package installation was unavailable during kit creation.

## 2. Local configuration
Copy `.dev.vars.example` to `.dev.vars` in the assembled project. Never commit `.dev.vars`, `.env`, service account JSON, or API keys. Set:

| Name | Value / source |
|---|---|
| FIREBASE_PROJECT_ID | cvforge-2c4c1 (existing project) |
| FIREBASE_WEB_API_KEY | Firebase Console > Project settings > General > existing web app config > apiKey. Public web SDK config, not a service account key. |
| FIREBASE_SERVICE_ACCOUNT_B64 | Base64 of a dedicated server service account JSON with only required Firestore IAM, e.g. Cloud Datastore User. Base64 is NOT encryption. |
| GEMINI_API_KEY | Existing valid key. Restrict to Generative Language API where supported. |
| GEMINI_MODEL | Existing working Gemini model ID, example gemini-2.5-flash. Confirm in your Google AI project. |
| ADMIN_UID | Exact Firebase Authentication UID of intended administrator. |
| ADMIN_EMAIL | Exact verified email of that same administrator. |

If creating a new service account key is necessary, generate via Google Cloud IAM only if authorized, keep it private, and rotate periodically. Do not grant Owner/Editor. PowerShell converts the existing JSON without printing the key:

```powershell
$encoded = [Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\secure\service-account.json'))
Set-Clipboard -Value $encoded
```

Paste into local `.dev.vars` or Cloudflare secret field, clear clipboard after. Ensure `.dev.vars` is ignored: `git check-ignore .dev.vars`. Prefer staging Firebase credentials and synthetic documents for smoke tests; source hardcodes `cvforge-2c4c1`, so a separate project requires changing and retesting project config and verifier together. Do not deploy replacement Firestore rules blindly: merge with existing rules, verify owner access and direct client write denial. Service account bypasses rules, so server checks are critical.

```powershell
npm run dev
```

Open http://localhost:8788 and http://localhost:8788/admin/. Add localhost to Firebase Authentication > Settings > Authorized domains for local testing only if needed. Check `curl.exe -i http://localhost:8788/api/health` and `curl.exe -i http://localhost:8788/api/auth-session` (expect 401 without token). The admin page is static and public shell only; all data/actions must be authorized by the server. Admin shows paginated read-only records, masked email on user list, sanitized CV/extraction details, prompt drafts and publish/restore. No playground, bulk export, or admin PII edits. A new prompt must be manually tested before publication.

## 3. GitHub new private repository
Create an EMPTY private repo via https://github.com/new named `CVFINAL1-CLOUDFLARE`; do not initialize README or gitignore. Run from assembled project (replace YOUR_ACCOUNT):

```powershell
git status --short
git add .
git diff --cached --stat
git diff --cached --name-only
git commit -m "Migrate CVForge to Cloudflare Pages Functions"
git remote add origin https://github.com/YOUR_ACCOUNT/CVFINAL1-CLOUDFLARE.git
git push -u origin main
```

Verify the staged list contains no secrets or documents. Ensure new repo access is restricted to authorized team members. Existing repo remains unchanged.

## 4. Cloudflare Pages + Workers runtime
Open https://dash.cloudflare.com/ > Workers & Pages > Create application > Pages > Import existing Git repository. Authorize the Cloudflare GitHub app for the new repo only. Select new repo and branch `main`. Project name `cvforge-cloudflare` (if unavailable, change `name` in `wrangler.toml` to match the chosen name, commit/push). Use framework None, root repo directory, build command `npm run test:cloudflare`, output directory `public`, Node 22 (set NODE_VERSION=22 in build settings if required). The `functions/` directory is automatically compiled into a Worker by Pages. Do not deploy `server.js` and do not run `npm start` as a build command. Do not create a separate public Worker with duplicated secrets. `wrangler.toml` enables nodejs_compat; `public/_routes.json` routes only API requests through Workers.

In Pages project Settings > Variables and Secrets (or Functions bindings), add the seven variables listed above. `GEMINI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_B64` must be encrypted Secrets; `ADMIN_UID` and `ADMIN_EMAIL` may also be secrets. Add runtime variables to Production; do not share production secrets with preview branches. Use independent test credentials if you enable previews. Redeploy from latest commit after saving. Verify public site and `/api/health`. If settings managed via Wrangler, reconcile dashboard and config, never write secret values in `wrangler.toml`.

## 5. Firebase domain and admin setup
Firebase Console > Authentication > Settings > Authorized domains > add the exact assigned Pages hostname, e.g. `cvforge-cloudflare.pages.dev` (no https/path). If using a custom domain later, authorize that too. Confirm Google/email providers are still enabled. Authentication > Users > find intended verified admin account, copy UID exactly to Cloudflare ADMIN_UID and verified email to ADMIN_EMAIL; redeploy. Do not assign administrator by editable Firestore role. If you need multiple admins, implement and audit an explicit allowlist or custom claims.

## 6. Acceptance tests (must pass before real traffic)
- Homepage, templates, scratch CV, editor, PDF export, saved CV list, browser reload.
- Sign in with Google and email; unverified and revoked tokens denied where required.
- `/api/auth-config` only returns public Firebase fields; `/api/health` returns JSON.
- Anonymous `/api/extract`, `/api/admin`, `/api/cvs` return 401; authenticated non-admin `/api/admin` returns 403; origin mismatch returns 403.
- Use two accounts: each cannot read/modify the other's CV or extraction record by ID. No direct Firestore write from client. Confirm rules in emulator or staging.
- With a verified account, test synthetic PDF (text and scanned), DOCX, PNG/JPG/JPEG/WEBP, JSON, TXT and CSV. Check that one corrupt file does not prevent a mixed batch from reaching review, uploads over 12 files or 4 MB are rejected, and the 11th extraction for the same account in a UTC day returns 429. A valid CVForge JSON export is processed deterministically by the authenticated endpoint without a Gemini request. Confirm an original is archived only when explicit archive consent is given.
- Run `npm run test:documents:workers` to exercise the actual format adapters and local R2 in Wrangler with fictional fixtures. The harness uses a synthetic Gemini response. Verify live OCR with a scanned PDF and image in an approved preview before promoting. Confirm the `CV_DOCUMENTS` binding and the private bucket's existing 30-day expiration rule before enabling archiving.
- Test admin draft, reload, publish, stale publish conflict, restore built-in. Check extraction log promptVersionId changes; client-consented extraction records deliberately say `untracked-client` because provenance is not cryptographically tied to the client save. No raw files, prompts containing documents, or raw provider responses persisted by the new APIs.
- Verify no real identity documents uploaded; binary PDF/image redaction is NOT automated. Text redaction is best-effort. User must redact before upload; third-party processing consent is separate from optional Firestore persistence consent. Review Firebase/Gemini retention and privacy terms and local obligations before handling real PII. Do not assume the local editor's original browser draft storage is encrypted.
- Verify Cloudflare Functions logs, test with real runtime. Free plan CPU limits may fail for large DOCX/multipart operations, so test with representative files and upgrade only if needed. Set Cloudflare rate limiting/WAF as supported and Google API quota limits and billing alerts; per-UID quota alone does not prevent abuse from many accounts. Set Firestore TTL/cleanup on extraction_quota (requires explicit expiration field or scheduled cleanup; current rows contain `day` only).
- For full production launch, add automated browser tests and run dependency/security audit; no claim of complete security certification.

## 7. Debugging
401: token missing/expired or auth verifier failure. 403: account email not verified, wrong admin UID/email, ownership or origin check. 413: request body limit. 429: per-user daily or upstream Gemini quota. 502/503: model, service account/IAM, Firestore or runtime config issue. 1102: Worker CPU exceeded; test smaller DOCX and review plan. Do not print secrets or PII to logs. Roll back Pages deployment using deployments history and keep original Netlify site available until acceptance passes.

## 8. R2 phase 2 (not implemented)
Private bucket, per-user authorization, signed upload URL or authenticated worker, content validation, document metadata in Firestore, deletion/retention workflow, and no public bucket access. Avoid storing raw identity documents. R2 should not replace Firebase Auth or Firestore metadata. No R2 secret or binding is needed in phase 1.

Official docs:
- https://developers.cloudflare.com/pages/configuration/git-integration/
- https://developers.cloudflare.com/pages/functions/wrangler-configuration/
- https://developers.cloudflare.com/pages/functions/routing/
- https://developers.cloudflare.com/pages/functions/bindings/
- https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/
- https://firebase.google.com/docs/auth/web/google-signin
