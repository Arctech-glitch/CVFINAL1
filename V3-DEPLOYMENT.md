# Safe installation — CVForge V3 candidate

1. Back up the current branch and export unsaved browser drafts. Do not delete live Firebase or R2 data. This tool copies only tracked files into a new directory, checks the exact audited commit, and never pushes or deploys. Python 3, Git and Node 22+ required. Extract this kit outside the repository.
2. In PowerShell, obtain the pinned source in a new directory:

```powershell
git clone --branch 'cvfinal!!' https://github.com/Arctech-glitch/CVFINAL1.git CVForge-base
cd CVForge-base
git checkout --detach 7a8e48c5613ced83a8436ce110faaaf146d53150
cd ..
py .\CVForge-V3-upgrade-kit\upgrade.py .\CVForge-base --output .\CVForge-V3-candidate
```

The script produces a candidate directory and ZIP if all patch anchors match. If any anchor fails, stop; the partially patched directory is not a release. Inspect `V3-TEST-STATUS.txt`. `--skip-npm` is for source inspection only. Old baseline tests may fail because their expected APIs and dependencies changed; update the tests without weakening security coverage. Do not merge or deploy on failures.

3. Configure staging Cloudflare project secrets, never commit them: existing Firebase web configuration, Firebase service account and Gemini key; `ADMIN_UID`, `ADMIN_EMAIL`, `ADMIN_REQUIRE_MFA=true`; `AI_MAX_CALL_MICRO_INR`, `AI_DAILY_BUDGET_MICRO_INR`, `AI_MONTHLY_BUDGET_MICRO_INR`. These are positive integers (1 INR = 1,000,000 units). Set the per-call reservation based on the actual model's conservative worst-case cost including images/pages and tokens. Set R2 archive consent flag only after private bucket and lifecycle verification. No fabricated production budget defaults. Configure Firebase TOTP MFA enrollment for the owner; verify login flow in staging first.
4. Use Cloudflare Access or equivalent private admin host to protect both admin page and API, including preview and alternate hostnames; verify unauthorized requests are denied at edge and backend. Do not rely on frontend link hiding. Enforce HTTPS and WAF limits; check Firebase Auth allowed domains, Google login popup, CSP and print layout in staging. Verify least-privilege Firebase IAM; deploy restrictive rules only after confirming no other application relies on direct Firestore access. Firebase rules do not constrain server IAM.
5. Use a separate test Firebase project and test R2 bucket, with synthetic files and a restricted test API key. Run npm test, npm audit, npm run test:cloudflare, npm run test:documents:workers, and manual regression checks. Validate concurrent quota, cross-account access, download/latest save, 12 files of 1 MiB, MFA, bulk allowance and no public storage. Verify remaining items in CHANGELOG.md. Use emulator for Firestore rules. Do not test destructive cases against production.
6. After fixing all failures, review a diff against the original branch, commit the candidate changes on a separate feature branch (including file deletions), use a pull request and required checks, and deploy a Cloudflare preview. Only then merge. The kit does not push. Keep the previous Cloudflare deployment available for rollback.
7. Once Cloudflare is verified, disable old Netlify/Express hosting and rotate/revoke old secrets, ensuring replacement keys work first. Enable GitHub production branch protection. Confirm actual Firebase and R2 settings. Cloud dashboard changes cannot be applied by copying a ZIP.
