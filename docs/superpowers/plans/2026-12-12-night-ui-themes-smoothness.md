# Night Run Plan (2026-12-12/13): Liquid Glass Themes + UX Smoothness + Minor Cleanups

> **For agentic workers:** REQUIRED SUB-SKILL: subagent-driven (har task alag dev subagent + QA). User ne raat bhar autonomous execution diya hai ("full task list banao, subagents start karo, subah dekhunga"). **Push/commit nahi hoga** (explicit: "Push kuchh mt krna"), T13 gated hai.

**Goal:** Do naye UI themes (Liquid Glass light + Liquid Glass Dark) poore app me support karna, UX ko smooth karna (profile-fetch storm + lazy loading), aur chhote deferred backend cleanups band karna.

**Architecture:** Theme system CSS variables + `data-theme` attribute se chalega (default theme untouched). Glass surfaces sirf shell-level aur overlays par (nested backdrop-filter perf ke liye nahi). Har task ek dev subagent karega, phir QA gate; frontend builds orchestrator chalayega (dev container `.next` share karta hai).

**Spec:** docs/superpowers/specs/2026-12-12-module-audit-portal-team-design.md (audit context) + is plan ka Global Constraints + frontend audit findings (docs/audit/2026-12-12-full-audit-report.md).

## Global Constraints

- Koi git commit/push nahi. Koi T13 (dumps/backups) change nahi.
- Production code sirf listed files/areas me; koi unrelated refactor nahi.
- Existing default theme ka look as-is rahe (regression nahi) — naye themes `data-theme="liquid-glass"` / `"liquid-glass-dark"` par hi apply hon.
- Accessibility: dono glass themes me text contrast WCAG AA; `color-scheme: dark` dark theme me; `prefers-reduced-motion` respect.
- Performance ("super fast, lite"): `backdrop-filter` sirf shell surfaces (sidebar/header) aur overlays (dialog/drawer/toast) par; cards/tables/list items par solid translucent background (blur nahi) taaki scroll smooth rahe.
- Har dev targeted verify kare (`npx tsc --noEmit`, grep); orchestrator full `next build` + backend Jest gate chalayega wave ke baad.
- Docs duty: `.agent/rules/ui-rules.md` theme rules + `okf/frontend-map.md` theme section + `PROGRESS.md` + `CHANGELOG.md` update.

## Task List (waves)

### Wave 1 (parallel, disjoint areas)

**N1 Theme foundation (frontend-developer)** — files:
- Create `frontend/context/ThemeContext.tsx`: `ThemeProvider`, `useTheme()`, type `AppTheme = 'default' | 'liquid-glass' | 'liquid-glass-dark'`; localStorage key `app_theme`; `document.documentElement.dataset.theme = theme`; legacy-safe default.
- Modify `frontend/app/layout.tsx`: ThemeProvider wrap (providers ke andar/baahar sahi order), `suppressHydrationWarning` agar needed.
- Modify `frontend/tailwind.config.js`: glass tokens (`backdropBlur.glass`, colors semantic via CSS vars, shadows glass), default theme values unchanged.
- Modify `frontend/app/globals.css`: `[data-theme="liquid-glass"]` + `[data-theme="liquid-glass-dark"]` variable blocks aur `.glass-*` classes (surface/card/panel/sidebar/header/overlay/input/button/table/badge) light+dark variants, AA contrast, reduced-motion.
- Modify `frontend/components/Sidebar.tsx` + `TopHeader.tsx`: shell glass surfaces (dark theme sidebar), theme quick switcher TopHeader profile dropdown me (3 options, icon+check).
- Create `frontend/app/(main)/settings/appearance/page.tsx` + Sidebar entry: theme cards (preview swatch, radio), persists.
- Modify core primitives: `components/ui/{Card,Dialog,Drawer,AlertDialog,ConfirmDialog,Button,Input,Textarea,Select,Table,Toast,ToastContainer,DropdownMenu?}` (jo exist karte hain), sirf glass theme ke liye class hooks (default me no visual change).
- Verify: `npx tsc --noEmit` (pre-existing 3 errors ke alawa naya nahi), grep theme hooks.

**N2 Backend minor cleanups (backend-dev)**:
- `backend/src/services/accounting.service.ts` `updateJournalEntry`: reject `data.reference` agar naya reference system-linked ho aur purane se alag ho (test ke saath).
- `backend/package.json`: `@types/bcrypt` ko dependencies se hatao (bcryptjs use hota hai; `@types/bcryptjs` agar available na ho to simply remove karo).
- Tests: targeted jest only.

### Wave 2 (N1 ke baad, parallel)
**N3 Glass apply + polish (frontend-developer)**: key pages/components par theme passthrough (dashboard, tables, forms, modals, kanban, portal pages), contrast issues fix; default theme visual regression zero. Verify tsc + grep.
**N4 UX smoothness (frontend-developer)**: `AuthProvider` context (ek hi `/auth/profile` fetch; usePermission/useAuth consumers context se) + heavy components (`RichTextEditor`, `PagedRichTextEditor`, dashboard views, `TaskDetailModal`) `next/dynamic` se lazy; verify tsc. (Auth files N1 se alag hain, par `(main)/layout.tsx` dono wave me ho sakta hai isliye N4 N1 ke baad.)

### Wave 3
**N5 QA gates** for N1–N4 (qa-reviewer, per task; full gate orchestrator).
**N6 Portal Team detailed implementation plan doc** (main/orchestrator writes, no code) — morning review ke liye.
**N7 Final gate**: backend Jest + backend build + frontend build (container stop karke) + docs links; PROGRESS/CHANGELOG update; final summary.

## Review Focus
- Default theme me koi visual regression na aaye (glass classes sirf `[data-theme]` scope me).
- Blur perf: scroll par jank na ho (nested blurs na ho).
- Contrast AA dono glass themes me (text, muted text, badges, buttons).
- AuthProvider change se permission flicker/login redirect na toote.
- Lazy loading se koi page blank/toota na ho (Suspense fallbacks) aur build pass ho.

## Non-Goals
- Portal team implementation (sirf plan doc N6).
- Phase B/C ke bade items (indexes, queue refactor, multi-country engines).
- Git commit/push, T13 cleanup.
