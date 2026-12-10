# Security Summary

## Overview & Stack
This audit and remediation pass secured the **Vistos Liberdade** web application (React 19 + Vite + TypeScript + Firebase Authentication + Cloud Firestore database `ai-studio-70418060-188f-4161-add1-dbd77912ef73`).

## Vulnerabilities Remediated

| Severity | Finding | File(s) Remediated | Fix Applied |
| :--- | :--- | :--- | :--- |
| **Critical** | Hardcoded operator credentials (`manpe123`/`manpe`), anonymous admin elevation, spoofable `localStorage` session bypass, and client-accessible `staff_invites` hashes | `src/hooks/useAuth.tsx`, `firestore.rules`, `src/pages/Employees.tsx`, `src/pages/Settings.tsx` | Removed all hardcoded passwords, `OPERATOR_SESSION_KEY` (`localStorage`), `signInAnonymously`, and email-prefix admin auto-elevation. Enforced genuine Firebase Auth (`signInWithEmailAndPassword` / Google OAuth / secondary in-memory auth for staff creation) and locked `staff_invites` writes (`create, update: if false; read, delete: if isAdmin()`). Upgraded `src/utils/cryptoHelpers.ts` to PBKDF2-HMAC-SHA256 (100,000 iterations). |
| **Critical** | Unverified admin email claim, hardcoded staff emails, and overly permissive Firestore rules (`staff_invites` get, unfiltered `messages` read, anonymous access) | `firestore.rules`, `firebase-blueprint.json` | Blocked anonymous providers in `isAuthenticated()`, required `email_verified == true` for root admin bootstrap email, removed hardcoded staff email bypasses, tightened `messages` to strict participant-only reads (`senderUid` or `receiverUid`) and receiver-only `read` flag updates, added schema & numeric bounds validators across collections (`clients`, `services`, `financial_transactions`, `employee_advances`, `invoices`, `hr_documents`, `employee_payslips`, `messages`), and deployed updated rules via `deploy_firebase`. |
| **High** | Build-time exposure of `process.env.GEMINI_API_KEY` into public client JS bundle | `vite.config.ts` | Removed the `define` block injecting `GEMINI_API_KEY` into the frontend bundle. |
| **High** | Mock/static data & legacy fallback IDs (`Messages.tsx` fake chat, `Bookings.tsx` hardcoded Ricardo M. review, `manpe123-default` fallback) | `src/pages/Messages.tsx`, `src/services/messageService.ts`, `src/pages/Bookings.tsx`, `src/pages/ClientPortal.tsx`, `src/components/Navbar.tsx` | Replaced hardcoded chat data with live participant-scoped Firestore queries (`messages` + `users`/`consultants`), replaced fake review card with live `service_reviews` subscription, and removed `manpe123-default` dummy fallback IDs. |
| **High** | Unvalidated external links and `data:`/`blob:` URLs in document preview & downloads | `src/utils/urlSafety.ts`, `src/utils/fileHelpers.ts`, `src/components/DocumentViewerModal.tsx` | Enforced strict URL scheme (`https:`, `http:`, `blob:`) and MIME allowlist (`image/png`, `image/jpeg`, `image/webp`, `image/gif`, `application/pdf`; no `data:text/html` or `data:image/svg+xml`). |
| **Medium** | Race condition in installment payment calculation & silent offline/sync failures | `src/pages/Processes.tsx`, `src/hooks/useCompanySettings.tsx`, `src/components/Navbar.tsx` | Converted `handleSaveInstallmentPayment` to atomic Firestore `runTransaction` reading authoritative server balances and added automatic offline/sync-error banner in `Navbar.tsx`. |
| **High / Mod** | Vulnerable direct dependencies (`react-router-dom@7.14.0`, `vite@6.4.1`) | `package.json`, `bun.lock` | Upgraded to `react-router-dom@^7.18.7` and `vite@^6.4.6`; `bun audit` advisories dropped from 77 (4 critical, 36 high) to 53 (4 critical, 27 high — exclusively inside upstream transitive dependencies such as `firebase`, `express`, `jspdf`, `@google/genai`). |

---

## PoC Verification

The following automated and static checks were executed in this environment after the final code edit:

1. **Static Secret & Legacy Pattern Scan**
   - Command: `grep -rnIE 'manpe123|staff_invites|OPERATOR_SESSION|signInAnonymously|localStorage' src/` -> Exit code `1` (0 matches found).
   - Command: `grep -rnIE 'window\.open|dangerouslySetInnerHTML|innerHTML' src/` -> Verified `0` `dangerouslySetInnerHTML`/`innerHTML` usages and confirmed all `window.open` targets are `https://wa.me/...` with `'noopener,noreferrer'`.
2. **Firestore Security Rules Deployment**
   - Deployed hardened `/firestore.rules` to Firebase project `gen-lang-client-0580305557` / DB `ai-studio-70418060-188f-4161-add1-dbd77912ef73` (`Firestore rules deploy completed`).
3. **Dependency Security Audit (`bun audit`)**
   - Pre-fix: `77 vulnerabilities (4 critical, 36 high, 30 moderate, 7 low)`.
   - Post-fix: `53 vulnerabilities (4 critical, 27 high, 17 moderate, 5 low)` with 0 remaining advisories on `react-router-dom` or `vite`.
4. **Build & Type Verification**
   - Verified via `tsc --noEmit` (`lint_applet`) and Vite production bundle (`compile_applet`).

> **Note on Multi-Browser / Live Device Verification**: Headless verification does not simulate simultaneous multi-user desktop + mobile browser sessions (`TESTE 1`–`TESTE 12`). Please verify Email/Password provider activation in Firebase Console, reset/provision real operator accounts, and execute live cross-browser login and synchronization checks before production rollout.
