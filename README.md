# CV Maker

1. Node.js 18+ install karo
2. `cp .env.example .env`, phir `.env` mein apni NAYI Gemini key daalo
3. `npm install`
4. `npm start`, phir http://localhost:3000 kholo

Key sirf server (.env) mein rehti hai, browser tak nahi jaati. .env ko kabhi git mein commit mat karna.

---

## Cloud Integration — Project Plan

CVForge is being extended with cloud persistence while preserving its existing functionality.

### Planned architecture

- **Firebase Authentication:** User accounts and login.
- **Cloud Firestore:** User profiles, extracted information and saved CVs.
- **Cloudflare R2:** Private storage for original uploaded documents and profile photos.
- **Gemini:** Existing document extraction, preserved without unnecessary changes.
- **Guest mode:** Existing temporary/local workflow retained.

Original uploaded documents and extracted information will only be persisted after the appropriate user consent.

Firebase Storage will not be used.

### Implementation instructions

The authoritative scope, architecture, security requirements, user responsibilities and predetermined implementation stages are documented here:

[Firebase + Cloudflare R2 Implementation Plan](docs/FIREBASE-R2-IMPLEMENTATION-PLAN.md)

**Development branch:** `feature/firebase-r2`

No changes to `main`, no Admin Console branch merge, and no production deployment without explicit approval.
