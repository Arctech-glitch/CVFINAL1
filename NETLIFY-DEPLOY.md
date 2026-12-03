# Deploy CV Maker to Netlify

Upload this folder's contents to a private GitHub repository (package.json and netlify.toml at root). Import the repo in Netlify. Base directory blank; build command `echo Static frontend ready`; publish directory `public`; functions directory `netlify/functions`. The included netlify.toml sets these values. Add GEMINI_API_KEY as a secret environment variable available to Functions (or all scopes); optionally GEMINI_MODEL (default gemini-2.5-flash). Deploy/redeploy. Test with a small PDF or DOCX on the Import Document page. A GET /api/extract should return HTTP 405 and JSON; actual extraction requires a POST. The combined upload limit is 4 MB because of Netlify binary payload limits. Do not commit .env or share API keys. Restrict access or add auth and rate limiting before exposing the API publicly to avoid quota abuse. The local Express server remains available using npm start and a local .env.

## Firebase Authentication & Cloud Firestore Environment Variables (Netlify)

Configure the following environment variables in **Netlify Site Configuration → Environment variables** (Functions scope or All scopes) before relying on cloud sign-in and Firestore persistence in production:

| Variable | Purpose | Secret? |
|---|---|---|
| `GEMINI_API_KEY` | Existing Gemini API key for `/api/extract` | **Yes (Secret)** |
| `GEMINI_MODEL` | Optional Gemini model override (defaults to `gemini-2.5-flash`) | No |
| `FIREBASE_PROJECT_ID` | Existing Firebase project ID (`cvforge-2c4c1`) | No (public identifier) |
| `FIREBASE_WEB_API_KEY` | Public Firebase Web API key for `CvForge-Web` (`/api/auth-config` & Identity Toolkit lookup) | No (public web identifier) |
| `FIREBASE_SERVICE_ACCOUNT_B64` | Base64-encoded least-privilege Google Cloud service-account JSON for server-side Firestore REST (`/api/user`, `/api/cvs`, `/api/extractions`) | **Yes (Secret)** |

### Required Firebase Console Checks for Production Domain
1. **Authorized Domains (`Firebase Console → Authentication → Settings → Authorized domains`):** Add your Netlify domain (e.g. `your-site.netlify.app` and any custom domain, hostname only without `https://`) so Google Sign-In and Email/Password authentication succeed on production.
2. **API Key Restrictions (if configured in Google Cloud Console):** Ensure your production Netlify domain (for browser Firebase Auth calls) and server-side **Identity Toolkit API** / **Token Service API** calls are permitted on `FIREBASE_WEB_API_KEY`.
3. **Graceful Degradation:** If Firebase variables are not yet set on Netlify, Guest mode, templates, CV editing, PDF export, and Gemini extraction (`GEMINI_API_KEY`) continue to work normally without crashing.
