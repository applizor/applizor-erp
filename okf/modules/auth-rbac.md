---
type: Module
title: Auth & RBAC
description: JWT staff auth, portal client auth, 49-module RBAC, Google OAuth + SAML SSO, permission checks ke teen layers aur unke inconsistencies.
tags: [auth, jwt, rbac, sso, saml]
timestamp: 2026-12-11T00:00:00Z
---

# Auth & RBAC

## Purpose

Staff aur client dono identities, role-based permissions, aur tenancy context ki neev. Har dusra
module isi par khada hai: bina `authenticate` ke request aage nahi badhti, aur Prisma extension
isi ke AsyncLocalStorage context se tenant filtering karta hai.

## Frontend

- Pages: `/login`, `/register`, `/forgot-password`, `/reset-password`, `/sso-callback` · profile `/profile`
- `contexts/AuthContext.tsx`: `AuthProvider`, `useAuth()` (ek hi `/auth/profile` fetch per session, token-keyed cache), `auth.login/register/logout`; `lib/auth.ts` sirf re-export barrel hai
- Token storage: `localStorage.token` + `localStorage.user`; SSO callback `?token=` padhkar store karta hai, phir `/dashboard`
- Permission UI: `hooks/usePermission.ts` (`can(module, action)`, `getScope`), `components/PermissionGuard.tsx`, `components/AccessDenied.tsx`
- ⚠️ Profile page save `PUT /auth/profile` call karta hai — aisa route nahi hai (matches `PUT /auth/:id` jo sirf `isActive` handle karta hai); name/phone save asal me kaam nahi karega. Reset link `/auth/forgot-password` par point karta hai (FE page nahi, backend endpoint hai).

## Backend

| File | Kaam |
|------|------|
| `routes/auth.routes.ts` | POST `/register`, `/login` (public), GET `/profile`, POST `/forgot-password`, `/reset-password` (public), GET `/` users, PUT `/:id`, POST `/invite` (auth) |
| `routes/sso.routes.ts` | GET `/sso/google` + callback (passport), SAML config POST/GET (`authenticate` + `checkPermission('Company','update'/'read')`), `/sso/saml/login` + callback (public), Microsoft SSO login `/sso/microsoft` + callback (public) aur config GET/POST (Company read/update; GET masked secrets) |
| `routes/role.routes.ts` | Roles CRUD + GET `/permissions`, POST `/sync-permissions` — sab `authenticate`, RBAC controller ke andar `PermissionService` se |
| `middleware/auth.ts` | `authenticate`, `checkPermission(module,action)`, `authorize(roles[])`, `combinedAuth` (dead, zero usage) |
| `middleware/client.auth.ts` | `authenticateClient` (portal) |
| `middleware/superadmin.ts` | `requireSuperAdmin` |
| `config/passport.ts` | Google strategy (env na ho to warn + disabled) |
| `utils/jwt.ts` | `generateToken(userId)` `{userId}` sirf, `JWT_EXPIRES_IN` default 7d; `verifyToken` dead |
| `utils/password.ts` | bcryptjs hash/compare (native bcrypt dep unused hai) |
| `services/permission.service.ts` | `hasBasicPermission`, `getPermissionScope`, `getScopedWhereClause`, project access — ⚠️ apna `new PrismaClient()` (extension bypass) |

## Prisma Models

`User` (email unique, companyId nullable, resetToken hash+expiry, employee 1-1) · `Role` (companyId nullable = system, `@@unique([companyId,name])`, isSystem) · `UserRole` · `RolePermission` (module + create/read/update/delete Level strings, default `none`)

## Permissions — Asal System

- Canonical list: **`SYSTEM_MODULES` (49)** `controllers/role.controller.ts:6-19`: Dashboard, Company, User, Role, Client, Lead, LeadActivity, Quotation, QuotationTemplate, Invoice, Payment, Subscription, Service, Department, Position, Employee, EmployeeTeam, Attendance, Leave, LeaveType, LeaveBalance, Shift, ShiftRoster, Payroll, Asset, SalaryComponent, SalaryStructure, Recruitment, RecruitmentBoard, Performance, OKR, Document, DocumentTemplate, Project, ProjectTask, Timesheet, Holiday, Contract, Accounting, NewsCMS, Policy, Certificate, CertificateTemplate, Student, Course, CourseEnrollment, OnlineClass, Lecture, Exam.
- Levels: `none | all | added | owned | added_owned` (service `both` bhi treat karta hai). Scope meanings controller-wise: `all` = poori company, `owned` = apna record (creator/assignee field se), `added` = jise maine banaya (`createdById`).
- Teen check layers aur unke **alag bypass lists** (⚠️ dhyaan do):
  1. `PermissionService.hasBasicPermission` — bypass `Super Admin | Admin | Administrator`; portal client ko sirf NewsCMS bypass.
  2. Route middleware `checkPermission` — bypass sirf `Admin | Super Admin` (Platform Admin bypass **nahi** yahan).
  3. Frontend `usePermission.can` — bypass lowercased `admin | administrator` (Super Admin ko UI me deny dikh sakta hai jab API allow kare!).
- Module fallbacks: `QuotationTemplate→Quotation`, `CertificateTemplate→Certificate` (DocumentTemplate ka deliberately koi fallback nahi).
- `createRole` baaki modules ke `none` rows auto-fill karta hai; `syncPermissions` missing rows backfill karta hai. System roles sirf Admin/Super Admin/ChiefOfStaff edit kar sakte hain.
- Login/`getProfile` FE ke liye permissions flatten karta hai — **first role wins per module** (multi-role merge nahi hota FE map me, backend checks saare roles dekhte hain).

## Key Flows

1. **Login → context**: FE `POST /auth/login` → User+roles+company load, inactive/suspended company reject (Super Admin/Platform Admin exempt), `lastLogin` update, JWT → FE localStorage → har request Bearer → `authenticate` dobara load karke AsyncLocalStorage `companyContextStore` set karta hai → Prisma extension auto-scope.
2. **Register (self-serve)**: Company + starter **trial** TenantSubscription + system `Admin` role assign + `initializeCompanyDefaults()` (COA template, statutory config, salary components, email templates) → JWT turant.
3. **Invite**: auth user → tenant user + temp password email, seat-limit check inline (`maxUsers` users-only), optional role by name.
4. **Password reset**: random token ka sha256 hash User par + 1h expiry, email link FRONTEND_URL/reset-password, consume par rehash + clear.
5. **Google SSO**: redirect → passport (pre-existing user by email chahiye, no JIT provisioning; inactive reject; `Company.ssoConfig.restrictToDomains` whitelist) → redirect `/sso-callback?token=` → FE store + profile sync.
6. **SAML**: per-company `SamlConfig` (entryPoint/issuer/cert) → login redirect IdP ko → callback base64 decode + regex se	NameID/email nikalta hai → existing active user ko JWT. ⚠️ **XML signature verification code exist nahi karta**, issuer mismatch par sirf warn karke aage badhta hai. FE SAML login domain se initiate karta hai (backend users ke email domain se company resolve karta hai).
7. **Portal client login**: `POST /api/portal/login` — Client row (status active + portalAccess) password verify → **same `generateToken(client.id)` format, koi type claim nahi** → FE `portalType=client` store karta hai; requests `authenticateClient` se jati hain jo Client table me dobara lookup karta hai.

## Gotchas

- Token me ab optional `type` claim hai (`staff`/`client`/`client_member`) + `pwd` password fingerprint, par purane claim-less tokens bhi valid rahte hain (middleware fallback lookup karta hai) — isliye galat middleware me client id ka User lookup fail ho sakta hai (fail-safe by accident).
- `GET /sso/saml/config` aur `GET /sso/microsoft/config` ab `authenticate` + `checkPermission('Company','read')` ke saath hain; Microsoft config masked return hota hai, SAML row raw (IdP certificate public material hai, par haath lagane se pehle socho).
- `combinedAuth` middleware hai par kahin use nahi hota; uski staff branch `isActive`/suspension check bhi nahi karti.
- `authenticateClient` ab `companyContextStore` run karta hai (`req.portalActor` bhi set) — Prisma extension portal paths par bhi scoped hai; handlers phir bhi `clientId`/portal-access se dobara scope karte hain.
- `JWT_SECRET` hardcode fallback `utils/jwt.ts` me hai (env.ts required hai isliye prod me issue nahi, par dev me chhup sakta hai).
- Microsoft SSO login ab exist karta hai (`/sso/microsoft` + callback, signed state, pre-existing user + domain whitelist) — `microsoft-auth.controller` se confuse na karo: wo email bhejne ke OAuth refresh token ke liye hai (platform-services).
- Google/SAML token redirect URL query me jata hai (browser history/logs me dikh sakta hai).
- ✅ `updateUser` (`PUT /auth/:id`) fixed 2026-12: PermissionService `User update` check + caller ke companyId se target `findFirst` (cross-tenant id par 404).
- Logout server-side revocation nahi hai; 7 din token localStorage me rehta hai.
- Seed divergence: `prisma/seed.ts` me tenant owner role `Admin`, duplicate seed me `Administrator` (all permissions) — bypass lists isiliye teen tarah ki bane hain.

## Related

- Plan limits: [platform-saas.md](./platform-saas.md) · Portal: [portal-public.md](./portal-public.md) · Settings users UI: [settings.md](./settings.md)
- Test cases: TC-AUTH-* in `../test-cases.md`
