# CVForge Admin Console — setup and test guide

## Baseline and scope
Built from the provided Netlify-ready ZIP, with all 21 original Git blob hashes matched to the current `oman89-cyber/CVFINAL1` main tree before changes. Customer frontend files untouched. Existing Express and Netlify extraction routes now use a shared prompt policy with optional Firestore active-prompt loading and basic field validation. No additional npm dependencies. The existing package lock is preserved.

## Today: local admin test, without Firebase
Open PowerShell in the extracted folder (the one containing package.json). Node 22 recommended.

```powershell
node --version
npm test
$env:ADMIN_EMAIL = "YOUR_ADMIN_EMAIL"
npm run admin:demo
```
The command prints the actual generated demo password and local URL. Use your requested admin email for `YOUR_ADMIN_EMAIL`. Open http://127.0.0.1:4173/admin/ in your browser. Enter the email and terminal password. No npm install or Gemini key is required for demo/tests. The demo binds only to loopback, stores records and sessions in memory, and resets on restart. Never expose this server to the internet. `Ctrl+C` stops it. It serves the static website but does not implement the normal CV extraction API; use the existing `npm start` with Gemini credentials or Netlify for CV extraction.

Manual checks:
1. Wrong email or password is rejected. Correct email and generated password signs in.
2. Overview shows labelled synthetic counts. Open Extracted Data, view a record, search on the page and download JSON.
3. Open Generated CVs, view the text preview, and verify the extracted record ID association.
4. Master Prompt: change instructions, save draft (active ID remains unchanged), publish (active ID changes), restore built-in or a previous version (active ID changes back). Audit history records actions. Try unsaved navigation and a blank prompt.
5. Playground: run synthetic test; demo result is a fixture, NOT a real Gemini evaluation.
6. Refresh to restore session, sign out and reload; verify login is required. Test responsive navigation on a phone-size window.
7. Automated tests: `npm test` (17 local tests, including simulated auth/Firestore and Gemini response; no external calls).

## Tomorrow: Firebase owner tasks
1. Agree `docs/firebase-contract.md` exactly. Use one project, Firestore default database and separate collections.
2. Enable Firebase Authentication Email/Password. Create only the intended admin account in Firebase console and set a unique strong password privately. Send email verification via an approved Firebase client/admin workflow (or verify ownership through the legitimate workflow); account must have verified email before it is allowed. Do not simply mark arbitrary emails verified. Copy the actual Firebase Auth UID. Do not commit the password or send it in chat.
3. Create/register a Firebase web app and copy Project ID and Web API key. Web API key is a project identifier, not a service-account credential; do not mark it secret in Netlify scanning if it is intentionally public. Restrict key to required identity APIs as appropriate.
4. Create a least-privilege server service account with required Firestore permissions; securely obtain its JSON key if using this REST adapter. Encode it on the developer machine, not in GitHub. In PowerShell:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\secure\service-account.json")) | Set-Clipboard
```
Paste directly into Netlify and then clear clipboard (`Set-Clipboard -Value ''`). Keep JSON outside the repository; rotate or revoke leaked keys. Base64 is not encryption.

5. Netlify Project configuration > Environment variables, set the values below. Use Functions scope (or All scopes if unavailable). Existing Gemini env stays unchanged.

| Key | Value | Secret |
|---|---|---|
| FIREBASE_PROJECT_ID | your project ID | no |
| FIREBASE_WEB_API_KEY | Firebase web API key | public identifier |
| FIREBASE_SERVICE_ACCOUNT_B64 | base64 of service account JSON | yes |
| ADMIN_EMAIL | requested admin's exact email | protect in configuration |
| ADMIN_UID | UID of that verified Firebase Auth account | protect in configuration |
| GEMINI_API_KEY | existing Gemini key | yes |
| GEMINI_MODEL | gemini-3.5-flash-lite (working model) | no |
| NODE_VERSION | 22 | no |
| SECRETS_SCAN_OMIT_KEYS | GEMINI_MODEL (if already needed) | no |

No demo credentials or ADMIN_DEMO_PASSWORD should be configured on Netlify. Production admin is deliberately disabled until all Firebase variables are present. Access is restricted to exact verified email AND UID, not an arbitrary public login. No public registration. No custom claims needed for this single-admin version. Password reset is via Firebase email workflow. ID tokens expire; users sign in again when expired. Do not expose service account keys to browser.

## Git integration
Do not overwrite main blindly. First ensure clean working tree, make a new branch from current main, then copy ZIP contents into it. Do not copy any local secrets. Run `npm test`, `git status`, `git diff`, then `git add .`, `git commit -m "Add isolated admin console"`, `git push -u origin feature/admin-console`. Merge through review after colleague's schema and integration are complete. Review merge conflicts in extraction route and netlify.toml carefully. No GitHub changes were made by this package.

Netlify config uses `public`, `netlify/functions`, `echo Static frontend ready`. Admin route: `https://YOUR-SITE.netlify.app/admin/`. Deploy Preview first, with a separate test Firebase project and the matching credentials if possible. Verify auth rejects other email, unverified accounts, expired tokens. Create a synthetic extraction and CV from colleague's integration, ensure both appear in admin. Publish a harmless prompt, check next real extraction reads new version (instrument sanitized promptVersionId in colleague's logs), rollback and verify. Test original templates/editor/PDF export and both upload workflows, check privacy, logs, security rules, retention and rate limits before production.

## Known limitations / next integration
- Live Firebase, Google auth, Netlify bundling and Gemini were not tested here because credentials, npm registry/network access and deployment access were unavailable. Browser automation was blocked by the environment; manual browser checklist above is required. Local automated tests cover mock adapters, API logic, policy and demo behavior. Existing user frontend was byte-identical to repository baseline before admin-only additions; actual extraction behavior changed (strict schema and phone checks) and needs live regression testing.
- Colleague must build extraction and generated-CV persistence, user auth/ownership, extraction logs, indexes and rules. No production sample data is inserted by admin. Data counts are real Firestore counts once connected. Admin record viewing and JSON download are read-only; sensitive record correction/deletion workflows, full original-template preview/PDF download, full-database search, detailed analytics, access-read audit and production rate limiting are not implemented in this version. CV preview is text only.
- Prompt versions and publishing are implemented; live fallback on config failure is the built-in prompt (a warning is logged, no document payload). Local demo cannot modify the actual extractor. The playground tests one synthetic scenario only; no promise of extraction accuracy. Basic validation cannot establish whether every valid-looking 10-digit number is truly a phone. Aadhaar may still be present in uploaded bytes sent to Gemini, so mask identity documents first. Privacy and quota controls are required before public production.
- This version uses Firebase REST API with server-only OAuth service account rather than adding Firebase Admin SDK, so it can be shipped with no new npm dependencies. Use the documented contract if switching to Admin SDK later.
