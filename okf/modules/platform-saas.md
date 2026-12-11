---
type: Module
title: Platform SaaS (Superadmin, Tenants, Plans)
description: Tenant lifecycle, TenantPlan limits enforcement, platform books accounting, subscription checkout (Cashfree/PayPal), aur dusra subscription system (tenant ke apne plans) se fark.
tags: [saas, tenants, superadmin, plans, platform-accounting]
timestamp: 2026-12-11T00:00:00Z
---

# Platform SaaS

## Purpose

Applizor khud SaaS provider hai: customer companies (tenants) ko onboard karna, unke plans/limits
manage karna, subscription payments lena, aur platform ki apni books (ek alag `isPlatform` company)
me revenue post karna. Superadmin surface sirf `Super Admin`/`Platform Admin` roles ke liye hai.

## Frontend

- Superadmin pages (`/superadmin/*`, 6): dashboard (`GET /platform/stats`), tenants (list/search/onboard/provision-admin/suspend/activate/delete/edit/subscription), plans CRUD, statutory rules (global CRUD), COA templates apply, platform accounting (accounts/journal/P&L/payments).
- Tenant side: `settings/billing` (plans catalog, checkout Cashfree/PayPal, verify), `settings/subscription-plans` + `settings/services` (tenant ke apne sellable plans — dusra system, neeche dekho).
- Superadmin pages par FE role-guard nahi hai — backend `requireSuperAdmin` hi rokta hai.

## Backend

| File | Kaam |
|------|------|
| `routes/platform.routes.ts` | Countries/states/currencies (auth), **plans catalog public**, locales/timezones, rules (list + own-company overrides), subscribe checkout/verify (auth), Cashfree webhook (public, signature handler me), tenants/:id own-tenant-or-superadmin, phir `router.use(authenticate, requireSuperAdmin)` ke baad saara superadmin surface |
| `middleware/superadmin.ts` | `requireSuperAdmin` (Super Admin/Platform Admin) |
| `middleware/enforcePlanLimit.ts` | `checkLimit(maxUsers\|maxStorageGb)`, `enforcePlanLimit(type)`, `requireFeature(name)` (fail-closed), `requireModule(name)` (fail-**open** jab enabledModules null) |
| `controllers/platform.controller.ts` | onboardTenant, suspend/activate, provisionTenantAdmin, stats, plans, statutory rules global+overrides+apply, checkout/verify/webhook, platform accounting wrappers |
| `services/platform-accounting.service.ts` | Platform books: accounts 1000 Bank / 1100 Clearing / 3000 Capital / 4000 SaaS Revenue / 4100 Other Income / 5400 Gateway Fees / 5200 OpEx; `postSubscriptionRevenueToPlatform` idempotent `SUB-{orderId}` |
| `routes/subscription.routes.ts` + controller | Tenant→clients memberships (RBAC `Subscription` andar) |
| `routes/subscription-plan.routes.ts` + controller | Tenant ke apne plans; writes `authorize(['Admin','Super Admin'])` |
| `routes/service.routes.ts` | Service catalog (tenant products) |

## Prisma Models

`TenantPlan` (global: $29 starter 5u/1GB, $99 growth 20u/10GB, $299 enterprise 100u/100GB+whiteLabel features; enabledModules/features JSON) · `TenantSubscription` (companyId unique 1-1, status active/trial/paused/cancelled/expired — code `pending_payment` bhi use karta hai; checkout state `notes` JSON me) · `SubscriptionPlan`+`Service`+`Subscription` (dusra system: company-scoped, `Subscription.plan` free-text name + planId FK dono) · `SamlConfig` · `Country/State/Currency/ExchangeRate` (global reference) · `StatutoryRule` (global/override)

## Plan Enforcement — Kahan Kahan

- `enforcePlanLimit('maxUsers')`: employee create par (max(users, employees) >= plan.maxUsers → 403).
- `enforcePlanLimit('maxStorageGb')`: document generate/sign/upload par (Document.fileSize sum vs GB limit).
- `requireModule`: projects, crm (leads/clients), payroll, accounting routes. Alias map: crm↔clients/leads, hrms↔employees/attendance/leaves, projects↔tasks, invoices↔billing. ⚠️ `enabledModules` null ho to **allow** ho jata hai (fail-open).
- `requireFeature('whiteLabel')`: settings payments config + saare gateway payment routes.
- Platform checkout gateways sirf **Cashfree/PayPal** hain (dusre → 400); webhook Cashfree-only (signature verify handler me). Razorpay platform subscription ke liye nahi hai (tenant invoices ke liye hai, accounting dekho).
- Bina `companyId` wale user par enforcePlanLimit factories silently `next()` kar dete hain.

## Key Flows

1. **Self-serve register** (`/auth/register`): company + trial starter subscription + Admin role + defaults → JWT (auth-rbac).
2. **Superadmin onboard tenant**: tx me Company (plan modules normalized: clients↔crm, employees↔hrms) + TenantSubscription (planCode na ho to starter trial 14d) + admin User (system Admin role, temp password email) → `initializeCompanyDefaults` best-effort (fail ho to response me `warnings`, credentials me temporaryPassword). Platform company (`isPlatform=true`) tenant lists se excluded hai, delete bhi blocked hai.
3. **Suspend tenant**: `Company.isActive=false` + subscription `paused` → login aur har `authenticate` par 403 (platform admins exempt). Activate reverse karta hai (paused→active naye period ke saath).
4. **Tenant plan purchase**: `settings/billing` → `POST /platform/subscribe/checkout` (Cashfree/PayPal; pending checkout JSON `TenantSubscription.notes` me, status `pending_payment`) → verify ya Cashfree webhook → plan activate, `Company.enabledModules` sync, platform books me Dr 1000 Bank / Cr 4000 Revenue (`SUB-{orderId}`, idempotent) — tenant ledger ko haath nahi lagta.
5. **Statutory rules**: global rules superadmin banata hai, `apply/:companyId` tenant par copy karta hai; tenant apne override `/platform/rules/company` se banata hai (companyId set) — payroll engine company-override ko global par prefer karta hai.

## Gotchas

- **Do subscription systems hain** — naam milte-julte hain, kaam alag: `TenantPlan/TenantSubscription` = platform→tenant (limits yahi enforce karta hai); `SubscriptionPlan/Service/Subscription` = tenant→uske clients (CRM product billing, `settings/memberships` UI). Naya dev galat wale par limit code na likhe.
- `TenantSubscription.notes` checkout state ke liye reuse hota hai — payment ke baad overwrite hota hai (audit trail kamzor).
- `getPlatformStats` counts me kuch queries explicit company filter ke bina hain — Prisma extension caller ke ALS company ko inject kar sakta hai, isliye counts admin ki apni company jaisi dikh sakti hain (code-level implication, verified reading).
- `initializeCompanyDefaults` register/onboard dono par chalta hai (COA seed, statutory config codes, salary components, email templates) — isiliye naye tenant ko accounts/settings ready milte hain.
- Plans seed do jagah hain (`prisma/seed.ts` aur `seed-saas.ts`) — near-identical, ek hi chalao.
- `Currency` ticker: TenantPlan default USD; platform company currency INR seeded hai.

## Related

- [auth-rbac.md](./auth-rbac.md) (register/login) · [accounting.md](./accounting.md) (tenant COA templates `/api/platform/coa`) · [payroll.md](./payroll.md) (statutory rules consumption)
- Test cases: TC-SAAS-* in `../test-cases.md`
