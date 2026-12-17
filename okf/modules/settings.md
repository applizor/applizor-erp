---
type: Module
title: Settings
description: Company profile/branding, branches, tax rates & units, email/payment/storage per-tenant config, users/roles UI, audit logs, client memberships.
tags: [settings, company, email-config, payment-config, storage]
timestamp: 2026-12-11T00:00:00Z
---

# Settings

## Purpose

Tenant ki apni dukaan ki setting: company identity/branding (logo, letterhead, signature, PDF margins,
bank/tax ids), branches, aur integrations ke credentials (email providers, payment gateways, S3 storage)
jo baaki saare modules use karte hain. Secrets `Company` ke JSON config columns me rehte hain.

## Frontend

`settings/*` 18 pages: hub (plan-features fetch karke whiteLabel items hide karta hai), company,
users ⚠️, roles (+create, [id]), locations (+create), memberships, subscription-plans, services,
billing, payments, email, storage, audit-logs, leave-types, certificate-templates.

⚠️ FE↔BE mismatches is module me sabse zyada hain:
- `settings/users` page `GET/PUT /users` call karta hai — **`/api/users` mount hai hi nahi** (asal: `GET /api/auth/`, `PUT /api/auth/:id`, `POST /api/auth/invite`).
- `settings/leave-types` page me koi API call hi nahi mili (stub jaisa).
- `settings/certificate-templates` sirf `/hrms/certificates` par link karta hai (editor wahan hai).
- TaxRates/UnitTypes ke liye koi FE page nahi hai (backend ready hai, UI quotations/invoices ke selects se indirectly use hota hai).

Roles UI asal backend se sahi wired hai: `GET /roles`, `/roles/permissions` (49 modules), `POST /roles/sync-permissions`, CRUD matrix.

## Backend

| File | Kaam |
|------|------|
| `routes/settings.routes.ts` | `router.use(authenticate)` sab par. TaxRates CRUD, UnitTypes CRUD, email GET/POST + test + logs/retry, payments GET/POST (`requireFeature('whiteLabel')`), storage GET/POST + test, GET `/plan-features` |
| `routes/company.routes.ts` | GET/PUT `/company` (PUT `/company/profile` duplicate), POST `/letterhead`, PUT `/logo`, `/signature`, `/letterhead-asset`, `/continuation-sheet-asset` (typed multer uploads) |
| `routes/branch.routes.ts` | Branches CRUD, company-scoped `{id, companyId}` guards update/delete par |
| `controllers/settings.controller.ts` | Tax/Unit CRUD; email config masked secrets preserve karke merge; testEmail real send; email logs pagination+counts, retry = pending reset; payment config masked (⚠️ id fields empty string ho to existing fallback, secrets sirf `************` par preserve); storage config + live S3 Put/Delete test |
| Adjacent routers jo Settings UI use karti hai | `/api/roles`, `/api/subscriptions`, `/api/subscription-plans`, `/api/services`, `/api/audit-logs`, `/api/auth/invite` |

## Prisma Models

`Company` (config JSONs: emailConfig, paymentConfig, storageConfig, ssoConfig, invoiceSettings, enabledModules; branding: logo, letterhead, continuationSheet, digitalSignature, pdfMarginTop=180/Bottom=80/Left=40/Right=40, pdfContinuationTop=80; tax: gstin/pan/tan; bank fields; geo: latitude/longitude/radius=100, offDays, timezone, locale, currency default `USD` ⚠️) · `Branch` (unique company+code) · `TaxRate` (company, percentage Decimal(5,2) — invoice/quotation GST % yahi se) · `UnitType`

## Key Flows

1. **Email config save**: GET masked shape deta hai (`************` secrets) → FE edit → POST merge-with-existing (masked secrets preserve) → `Company.emailConfig` JSON. Structure: `default` + 12 department overrides (accounts, billing, connect, dl, info, careers, hr, sales, support, marketing, projects, legal) — resolution aur providers platform-services me.
2. **Payment config**: keys save par `whiteLabel` plan feature chahiye; baaki modules (invoice payment links) `Company.paymentConfig` se gateway resolve karte hain (accounting dekho).
3. **Storage config save/test**: S3 keys save → test asal Put+Delete karke dikhata hai.
4. **Company assets**: logo/signature/letterhead uploads StorageService se `logos/|signatures/|letterheads/` keys par, URL Company par store. Letterhead PDF generation me documents module use karta hai.
5. **Roles matrix**: sync-permissions se 49 modules ke none rows backfill, phir role create/update per-module levels set karta hai (auth-rbac).

## Gotchas

- ✅ **Settings RBAC applied 2026-12**: har config write/read ab `checkPermission('Company','update'/'read')` ke saath hai (email, payments, storage, integrations, taxes/units writes). Deliberate exceptions: `GET /taxes` aur `GET /units` par read guard nahi (invoice/quotation forms inhe call karte hain; code comment me documented). Payments routes par `requireFeature('whiteLabel')` bhi hai.
- Secrets masking asymmetries: email save me masked preserve hota hai; payment save me sirf exact `************` par, empty string id-fields overwrite kar sakta hai fallback se.
- `Company.currency` schema default `USD` hai jabki seed/manual companies INR set karte hain — nayi company banate waqt currency dhyaan se set karo.
- Dual representation: `country` (String "India") + `countryId` FK, `state` String + `stateId` FK — updateCompany Naam→id resolve karta hai.
- `PUT /company/profile` aur `PUT /company` dono same handler par duplicate hain.

## Related

- [auth-rbac.md](./auth-rbac.md) · [platform-services.md](./platform-services.md) (email/storage consumption) · [accounting.md](./accounting.md) (TaxRates) · [platform-saas.md](./platform-saas.md) (billing/subscription-plans)
- Test cases: TC-SET-* in `../test-cases.md`
