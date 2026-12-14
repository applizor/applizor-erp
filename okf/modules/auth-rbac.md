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
| `routes/sso.routes.ts` | GET `/sso/google` + callback (passport), SAML config POST/GET (auth), `/sso/saml/login` + callback (public) |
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

- Ek hi token format staff/portal ke liye, distinguishing claim nahi — galti se staff middleware me client id User lookup fail hoga (fail-safe by accident, design nahi).
- `combinedAuth` middleware hai par kahin use nahi hota; uski staff branch `isActive`/suspension check bhi nahi karti.
- `authenticateClient` company context store set nahi karta (Prisma extension scope apply nahi hota portal paths par — handlers khud `clientId` se scope karte hain).
- `JWT_SECRET` hardcode fallback `utils/jwt.ts` me hai (env.ts required hai isliye prod me issue nahi, par dev me chhup sakta hai).
- Microsoft login SSO **exist nahi karta** — `microsoft-auth.controller` email bhejne ke OAuth refresh token ke liye hai (platform-services dekho). Naya dev ise login samajhkar galti na kare.
- Google/SAML token redirect URL query me jata hai (browser history/logs me dikh sakta hai).
- `updateUser` (`PUT /auth/:id`) par company-scope guard nahi hai — koi bhi authenticated user kisi aur ka `isActive` toggle kar sakta hai (code-verified).
- Logout server-side revocation nahi hai; 7 din token localStorage me rehta hai.
- Seed divergence: `prisma/seed.ts` me tenant owner role `Admin`, duplicate seed me `Administrator` (all permissions) — bypass lists isiliye teen tarah ki bane hain.

## Related

- Plan limits: [platform-saas.md](./platform-saas.md) · Portal: [portal-public.md](./portal-public.md) · Settings users UI: [settings.md](./settings.md)
- Test cases: TC-AUTH-* in `../test-cases.md`
