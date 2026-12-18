# API Reference

Purpose: Inventory pointer to the API surface; endpoint-level detail belongs to the module files. · Date: 2026-12-18 · Verified against: 523bae8 + working tree · Counts from commands run in this session

## Rule

This file is an **index only**. Method + path + permission + request/response detail har module file me hai:

- Full mount table (74 route files, mount order, auth legend, gotchas): [`okf/routing-map.md`](../../okf/routing-map.md)
- Endpoint-level detail: [`okf/modules/*.md`](../../okf/modules/) (`auth-rbac`, `platform-saas`, `settings`, `hrms`, `payroll`, `accounting`, `crm-sales`, `projects-tasks`, `recruitment`, `lms`, `documents`, `helpdesk`, `portal-public`, `platform-services`, `api-workspace`)

## API Shape

- Base: `http://localhost:5000/api` (Express 4, port 5000).
- Identities: **staff** JWT (`User`) via `authenticate` · **portal** JWT (`Client` / `ClientTeamMember`) via `authenticateClient` · **superadmin** gate (`requireSuperAdmin`) · some public token/webhook routes.
- RBAC: `checkPermission(module, action)` middleware and/or `PermissionService` inside controllers; 49 permission modules (`role.controller.ts` `SYSTEM_MODULES`).
- Plan gates: `requireModule(...)` and `enforcePlanLimit` middleware.
- Non-API endpoints: `GET /health`, `GET /api` (version banner), `GET /api/system/docs` (swagger JSON).

## Quick Inventory

| Need | Go to |
|------|-------|
| Kaunsa URL kis route file par jata hai | `okf/routing-map.md` |
| Kisi module ke endpoints (METHOD + path + permission) | `okf/modules/<module>.md` |
| Auth flow / token claims / SSO | `okf/modules/auth-rbac.md` |
| Portal (client) endpoints | `okf/modules/portal-public.md` |
| In-app API workspace (collections/environments/docs) | `okf/modules/api-workspace.md` |
| Swagger JSON at runtime | `/api/system/docs` (generated during backend build) |
