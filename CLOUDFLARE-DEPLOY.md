# Deploying CVForge on Cloudflare (Workers with Static Assets)

CVForge uses **Cloudflare Workers with Static Assets** (`wrangler.jsonc` + `src/worker.mjs`), Cloudflare's unified full-stack deployment model replacing legacy Pages + Pages Functions separation.

- **Static frontend (`./public`):** Served directly from Cloudflare's edge cache without invoking the Worker script.
- **API routes (`/api/*`):** Intercepted via `"run_worker_first": ["/api/*"]` and handled by `src/worker.mjs` -> `src/handlers/*.mjs` with explicit Cloudflare `env` bindings.
- **Local Express fallback (`npm start`):** Preserved for Node/Express local development alongside `npm run cf:dev` for local Cloudflare Worker development.

---

## 1. Cloudflare Dashboard & Repository Connection

1. Sign in to the **Cloudflare Dashboard** and open **Compute (Workers & Pages)** -> **Create**.
2. Choose **Workers** -> **Import a repository** and connect **`https://github.com/Arctech-glitch/CVFINAL1`**.
3. Configure the **Build settings**:
   - **Project name:** `cvforge` (matches `"name"` in `wrangler.jsonc`)
   - **Production branch:** `main`
   - **Build command:** *(leave empty or `npm test` — there is no frontend compile step because `./public` is native ES modules)*
   - **Deploy command:** `npx wrangler deploy`
   - **Root directory:** `/`

---

## 2. Compatibility Settings (Configured in `wrangler.jsonc`)

`wrangler.jsonc` declares these settings automatically—do not remove them:
- **`main`:** `src/worker.mjs`
- **`compatibility_date`:** `2025-09-15` (or newer)
- **`compatibility_flags`:** `["nodejs_compat"]` *(required for `node:crypto` `X509Certificate`, `createVerify`, `createSign`, `node:buffer`, and `mammoth` `.docx` extraction)*
- **`assets`:** `{ "directory": "./public", "binding": "ASSETS", "run_worker_first": ["/api/*"] }`

---

## 3. Environment Variables & Encrypted Secrets

Non-secret defaults (`FIREBASE_PROJECT_ID = "cvforge-2c4c1"` and `GEMINI_MODEL = "gemini-2.5-flash"`) are already declared under `"vars"` in `wrangler.jsonc`.

In **Cloudflare Dashboard -> Workers & Pages -> `cvforge` -> Settings -> Variables and Secrets**, add the following **before** production traffic:

| Name | Type in Cloudflare | Value | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | **Secret** (Encrypted) | Your Gemini API key | Server-side `/api/extract` Gemini calls |
| `FIREBASE_SERVICE_ACCOUNT_B64` | **Secret** (Encrypted) | Base64-encoded service-account JSON for `cvforge-2c4c1` | Server-side Firestore REST (`/api/user`, `/api/cvs`, `/api/extractions`) |
| `FIREBASE_WEB_API_KEY` | **Secret** or **Text** | Public Web API key for `CvForge-Web` (`cvforge-2c4c1`) | Served dynamically by `/api/auth-config` and used for Identity Toolkit lookup |
| `FIREBASE_PROJECT_ID` | **Text** *(already in `wrangler.jsonc`)* | `cvforge-2c4c1` | Firebase project & token audience/issuer check |
| `GEMINI_MODEL` | **Text** *(already in `wrangler.jsonc`)* | `gemini-2.5-flash` | Gemini model identifier |

*(Alternatively via CLI after `npx wrangler login`: `npx wrangler secret put GEMINI_API_KEY`, `npx wrangler secret put FIREBASE_SERVICE_ACCOUNT_B64`, and `npx wrangler secret put FIREBASE_WEB_API_KEY`.)*

---

## 4. Required Firebase Console Domain Authorization

1. Open **Firebase Console (`cvforge-2c4c1`) -> Authentication -> Settings -> Authorized domains**.
2. Add your Cloudflare Worker domain (for example `cvforge.<your-subdomain>.workers.dev` and any custom domain attached in Cloudflare)—**hostname only**, without `https://` or paths.
3. If HTTP referrer or API restrictions are enabled on `FIREBASE_WEB_API_KEY` in Google Cloud Console, allow your Cloudflare domain and ensure **Identity Toolkit API** and **Token Service API** remain enabled.

---

## 5. Plan & Runtime Notes

- **Upload limit preserved:** `/api/extract` and `public/js/pages/import.js` preserve the 4 MB combined / 12-file upload limit.
- **CPU limit note for large `.docx` files:** PDF, image, TXT, and JSON extractions spend `< 1 ms` of Worker CPU time (waiting on `fetch()` to Gemini does not count toward Cloudflare CPU time). Pure-JS `.docx` decompression via `mammoth` uses ~3–15 ms of CPU depending on document complexity; if users regularly upload complex multi-megabyte `.docx` files, Cloudflare **Workers Paid** (30s CPU budget vs. 10ms on Free) is recommended.

---

## 6. Local Development & Post-Deploy Verification

### Local Worker Development
1. Copy `.dev.vars.example` to `.dev.vars` (Git-ignored) and fill in `GEMINI_API_KEY`, `FIREBASE_WEB_API_KEY`, and `FIREBASE_SERVICE_ACCOUNT_B64`.
2. Run `npm run cf:dev` (`wrangler dev`) and test at the printed `http://localhost:8787` URL (ensure `localhost` is in Firebase Authorized Domains).

### Production Verification Checklist
1. `GET https://<your-domain>/` loads the CVForge SPA, templates, and `#/editor/silicon-modern` + PDF export in Guest mode.
2. `GET https://<your-domain>/api/extract` returns `HTTP 405` JSON (`{ "error": "Use POST with multipart files." }`).
3. `GET https://<your-domain>/api/auth-config` returns `HTTP 200` with `"configured": true` and `"projectId": "cvforge-2c4c1"` (and zero secret keys).
4. Upload a small PDF or DOCX on `#/import` in Guest mode and confirm Gemini extraction populates the Review screen.
5. Sign in with Google and Email/Password, open `#/saved`, save a CV (`Save to Cloud`), reload, and confirm the saved CV reloads from Firestore.
