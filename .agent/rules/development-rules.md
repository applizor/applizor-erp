# Development Rules — Applizor ERP

Backend: Express 4 + TypeScript + Prisma 5.22 (PostgreSQL), port 5000. Frontend: Next.js 14 App Router, port 3000. Poora context `okf/` me hai — pehle relevant module file padho, phir code.

## Backend Structure

- Layering: `src/routes/*.routes.ts` (mount/paths/middleware) → `src/controllers/*.controller.ts` (request logic, permission checks) → `src/services/*.service.ts` (business logic). Server mounts `src/server.ts` me hain — naya route banane par wahi mount add karo, mounting order dhyaan rakho (shadowing ke cases payroll/portal/notifications me maujood hain).
- **Shared Prisma client hi use karo** (`src/prisma/client.ts` wala extended client). `new PrismaClient()` kabhi mat banao — purane kuch controllers me hai, wo tenant-scoping + auto-audit bypass karte hain. Naye code me mistake mat dohrao.
- Tenant isolation: `companyId` AsyncLocalStorage context se extension auto-lagata hai, lekin handlers me explicit `{id, companyId}` guard bhi rakho jahan by-id fetch ho (kuch purane handlers maslan `updateCourse`, interview by-id, `updateUser` me ye missing hai — naye code me mat chhodo).
- Models jinke paas `companyId` field nahi hai (Task, Payroll, InvoiceItem…) parent ke through scope hote hain — query likhte waqt parent join/filter ensure karo.

## Permissions & Plan Gates

- Teen patterns exist karte hain: route middleware `checkPermission(module, action)`, controller me `PermissionService.hasBasicPermission(user, module, action)` + scope (`getPermissionScope` → all/owned/added), aur role-name `authorize([...])`. **Naye code me controller-level PermissionService + scope hi prefer karo** (zyadatar modules yahi hain), aur module naam `SYSTEM_MODULES` (49) se hi lo.
- Bypass lists inconsistent hain (Admin/Super Admin/Administrator/Platform Admin har layer par alag) — permission logic chhedo to teeno layers check karo.
- Plan gates: users create par `enforcePlanLimit('maxUsers')`, storage uploads par `'maxStorageGb'`, module routes par `requireModule(...)`, payments par `requireFeature('whiteLabel')`. Note: `requireModule` fail-open hai jab `enabledModules` null ho.

## Data & Prisma

- **0 enums hain** — saare status/type free strings hain. Naya status invented mat karo; module file me documented values hi use karo (lowercase defaults; `Policy.DRAFT`/`Asset.Available` outliers hain, copy mat karo).
- Schema change = `backend/prisma/schema.prisma` edit + migration (`npm run prisma:migrate`). 71 migrations exist karti hain; nayi migration descriptive naam se banao.
- Soft delete nahi hai — hard delete default hai (`isActive` sirf disable flag hai 35 models par). Delete se pehle FK cascades dekho (131 Cascade relations).
- Plain-string "FKs" DB enforce nahi karte (reviewerId, approvedBy, payable account ids etc.) — inko real relation samajhkar query mat likho bina check kiye.
- Money `Decimal` me rakho (leave balances/ratings Float exceptions hain), naye money fields `Decimal(12,2)` pattern par.
- Seeds: sirf `backend/prisma/seed.ts` wired hai (`npm run seed`). Dusre seeders overlapping/stale hain (ek broken bhi hai) — unhe reference ki tarah use mat karo.

## APIs & Validation

- Response shapes inconsistent hain modules me (`{success, data}` kahin, raw entity kahin, paginated `{data, pagination}` timesheets me). Naye endpoint me module ke existing style ko follow karo, ek naya style invent mat karo.
- Request validation ke liye koi uniform layer nahi hai: `validate` (Zod) middleware routes me unused hai, express-validator dep hai par usage sparse hai. Controllers manual checks karte hain — naye code me kam se kam required-field + type checks controller me rakho, aur zod lagani hai to `validate` ko actually wire karke (wo parsed output discard karta hai, dhyaan do).
- File uploads: generic `middleware/upload.ts` (memory, 10MB, **koi type filter nahi**) vs typed variants `utils/upload.ts` (logo 2MB, document 10MB, signature 2MB…). Naye upload me typed variant use karo; client-side size hints par bharosa mat karo (server-side bhi check karo jahan sensitive ho).
- Async handlers `asyncHandler` wrapper ya try/catch se `next(err)` tak le jao — unhandled rejection sirf log hota hai server me.
- Error messages production me bhi client ko jate hain (`errorHandler`) — naye errors me user-safe messages likho, internal details stack me hi band rakho.

## External Services (env dhyaan se)

- Required env bina process exit hota hai: `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `GOTENBERG_URL`. Per-tenant configs Company JSON columns me hain (email/payment/storage/sso) — credentials code me **kabhi hardcode nahi** (purane hardcoded fallbacks jaise JWT fallback secret, localhost URLs known tech debt hain, naye mat add karo).
- PDF: live path `pdf.service.ts` (Gotenberg Chromium). `document.engine.ts` dead hai — use mat karo. DOCX path `document.service.ts`. Certificates inline Gotenberg re-implement karte hain.
- Payments gateway calls `payment.service` se; webhooks signature-verify ke bina accept mat karo (Razorpay webhook env-secret use karta hai, Cashfree header signature — company config vs env ka fark samjho).
- Email: `email.service.sendEmail` (outbox) hi use karo, `sendEmailDirect` sirf test/settings flows ke liye hai. Queue Redis optional hai — code aisa likho jo bina Redis ke bhi chale (inline fallback hai).

## Dead / Do-Not-Use (code me mara hua)

`document.engine.ts`, `Account`/`Transaction` models, `controllers/crm/*` duplicates, `combinedAuth`, `validate` middleware (wire kiye bina), `verifyToken`, `apiLimiter`, `invoice-public.routes.ts`, `Estimate` model, `TicketComment` model, `calculateProfessionalTax`, `sendOverdueReminders`, `Company.letterheadDoc`, 3 duplicate seeders, `schema.prisma.bak`, `accounting_schema_part.txt`. Inhe revive karne se pehle `okf/` module file ke Gotchas padho.

## Testing & Verification

- Backend tests: Jest (`cd backend && npm test`, testMatch `**/*.test.ts`, unit tests `backend/tests/unit/`). Nayi pure-logic functionality ke liye unit test likho aur **pehle fail, phir pass** dekho.
- Frontend me koi test framework nahi hai — `npm run lint` + `npm run build` se verify karo (build lint/type errors ignore karta hai, isliye lint alag chalana zaroori hai).
- **Deployment se pehle `bash scripts/preflight.sh` MUST pass** (exit 0). Koi working module fail/pending ho to deploy nahi karte. Status `TASK_TRACKER.md`, test cases `okf/test-cases.md` me.
- Koi bhi change complete claim karne se pehle: relevant test/build command chalao, output dekho, phir bolo. Bina evidence "done" nahi.

## Documentation Duty

- Significant change (naya endpoint/module/model/flow badlaav) → concerned `okf/modules/*.md` update karo, `TASK_TRACKER.md` me status, `CHANGELOG.md` me entry, `okf/index.md` counts agar badle to wo bhi.
- Docs me number/path bina `ls`/`grep` verify kiye mat likho (zero-hallucination rule, agent-rules dekho).
