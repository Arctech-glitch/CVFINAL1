# CV Maker

1. Node.js 18+ install karo
2. `cp .env.example .env`, phir `.env` mein apni NAYI Gemini key daalo
3. `npm install`
4. `npm start`, phir http://localhost:3000 kholo

Key sirf server (.env) mein rehti hai, browser tak nahi jaati. .env ko kabhi git mein commit mat karna.

## Admin console
- Start isolated local admin demo: `npm run admin:demo` (set `ADMIN_EMAIL` first).
- Test: `npm test`.
- Setup, test checklist and live configuration: [docs/ADMIN-SETUP.md](docs/ADMIN-SETUP.md).
- Shared Firebase schema: [docs/firebase-contract.md](docs/firebase-contract.md).
