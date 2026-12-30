# Design: Fresh Clean Light UI Kit for Applizor ERP

Date: 2026-12-25 · Status: Draft — awaiting approval · Size: Phase-1 project (UI Kit)
Phases after this: (2) App shell — Sidebar/TopHeader, (3) Page patterns, (4) Module-wise rollout to 209 pages. Each later phase gets its own design/plan.

## Intent & Why

The ERP UI is inconsistent: spacing, alignment, headers and colors differ page to page. Root cause is verified in code, not opinion:

- `frontend/app/globals.css` is 1369 lines with two styling layers at once: `.ent-*` component classes AND Liquid-Glass theme classes (default / liquid-glass / liquid-glass-dark).
- Standard `PageHeader` is used by only 81 of 209 pages (`grep -rl PageHeader frontend/app`); ~128 pages hand-roll their own headers/padding.
- Hardcoded hex colors recur across pages (e.g. `#64748b` 21×) instead of tokens.
- No `DESIGN.md`, no UI showcase exists. The binding rules in `.agent/rules/ui-rules.md` describe patterns most pages don't follow.

Goal: one clean design system, proven visually in a static UI-Kit page first, then rolled out module-wise. Nothing in the 209 pages changes until the kit is approved.

## Goals / Non-goals / Anti-goals

Goals (Phase 1):
- A dev-only in-app `/ui-kit` page showing every core component polished and aligned, component-wise.
- Clean token set (color, type, spacing, radius, shadow, motion) that Phase 2+ will apply everywhere.
- One reference list page + one dashboard mock inside the kit proving the patterns (PageHeader, filter bar, table + mobile cards, empty/loading/error/denied states).

Non-goals (Phase 1):
- No changes to the 209 existing pages, Sidebar, TopHeader, APIs, auth, or permissions.
- No Radix/shadcn install (forbidden by `.agent/rules/ui-rules.md` — hand-rolled `components/ui/` stays).
- No deletion of Liquid-Glass themes yet; they are deprecated by decision, removed during rollout when pages migrate.

Anti-goals (failure looks like): a pretty showcase that real pages can't reuse; a token overhaul that silently restyles all 209 pages at once; glass/blur effects creeping back; 9px uppercase-black microtype everywhere (current habit, poor readability).

## Constraints (verified)

- Stack: Next.js 14.0.4 App Router + React 18 + Tailwind 3.4, Lucide icons, no Tailwind plugins (`frontend/tailwind.config.js`).
- Styling today: CSS vars in `globals.css` `:root` (primary petrol-blue `11 77 110`, semantic colors, radius, soft shadows, motion 120/180/280ms) + `.ent-*` classes + `[data-theme]` glass blocks (`context/ThemeContext.tsx`).
- `(main)` layout (`frontend/app/(main)/layout.tsx`): `px-3 pt-4 pb-6 md:px-8 md:pt-5 md:pb-10 max-w-[1600px]`. Auth is client-side token gate in this layout.
- Responsive list standard already exists and stays: desktop table ≥md + `MobileCardList` <md, no horizontal scroll at 320px (`.agent/rules/ui-rules.md`).
- Verification per change: `npm run lint` + `npm run build` in `frontend/`; deploy gate `bash scripts/preflight.sh`. Build ignores lint/type errors, so lint must be run separately.

## Approaches Considered

- **A. In-app UI-Kit (PICKED by user).** Showcase page inside the existing Next app reusing real `components/ui/` + tokens. What you see is production code; no porting. Cost: token cleanup must be careful not to restyle 209 pages unintentionally.
- **B. Standalone static prototype first.** Fastest style comparison, but everything gets built twice and the prototype look may not survive porting to Next/Tailwind. Rejected.
- **C. Redesign real pages directly.** Quick visible change, but repeats today's mistake — every page designed separately, no consistency. Rejected.

Design direction also picked by user: **Fresh clean light** (single light theme) over "polish existing 3 themes" and over "dark premium". Research (ui-ux-pro-max, retry result): Minimalism & Swiss Style — clean, grid-based, high contrast, best for enterprise dashboards; density 8/10 (dense dashboard spacing).

## Design Decisions (user's)

1. Fresh clean light, single theme. Glass themes deprecated (removed in rollout phase).
2. Library lives in-app at `/ui-kit`, dev/admin-only (inside `(main)` auth gate; builder verifies the existing Super Admin role-check pattern from superadmin pages — no new permission module).
3. Static first: kit uses mock data only, zero API calls.

## Proposal — Builder's Calls (open to correction)

Tokens (new values live beside `.ent-*` in Phase 1; class names kept so 209 pages don't break):
- Color: bg `#F8FAFC`, surface white, border slate-200, text slate-900, muted slate-500. Primary stays brand petrol-blue `#0b4d6e` (existing `primary` scale in `tailwind.config.js`). Semantic success/warning/danger/info unchanged. Minimalism research suggested deep blue `#1E40AF` + amber accent — petrol-blue is the same family and keeps brand continuity; amber reserved for warnings only, never decoration.
- Type: kill the 9px-black-uppercase habit. Page title 20px semibold slate-900 (no uppercase, no icon box overkill — icon becomes subtle or removed, builder decides in kit); section titles 14px semibold; body/table 13px; labels 12px medium slate-600; micro-labels only for table headers. Font: proposal Plus Jakarta Sans via `next/font/google` (research fit for B2B SaaS); fallback system stack if build/network verification fails — builder must verify build before committing to it.
- Spacing (4pt rhythm): page padding 16px mobile / 24px desktop; section gap 24px; card padding 16–20px; gaps 8/12/16px tiers only. No arbitrary values.
- Radius/shadow: radius 8px controls, 12px cards; border-first elevation (1px border, shadow only on overlays/menus).
- Motion: keep existing tokens (120/180/280ms, soft easing); `prefers-reduced-motion` respected (already in globals).

UI-Kit page sections (component-wise, each with name + usage note):
1. Foundations — color tokens, type scale, spacing/radius/shadow swatches.
2. Forms — Button (primary/secondary/danger/ghost, sizes, loading, disabled), Input/Textarea/Select/CustomSelect/MultiSelect/Switch with labels, hints, error state.
3. Feedback — Badge (all statuses with text, never color-only), Toast demo, Skeleton, Spinner, EmptyState, ErrorState, AlertDialog/ConfirmDialog.
4. Data — Table anatomy (dense), Pagination, MobileCardList at mobile width, FilterBar pattern, stat/KPI cards.
5. Layout patterns — PageHeader variants (title/subtitle/actions), Card, Dialog, Drawer, QuickAddModal.
6. Reference pages — one full list page mock (header + filters + table + mobile cards + empty/loading toggles) and one dashboard mock (stat row + chart placeholder card + recent list). Mock data only.
7. Shell preview — static Sidebar/TopHeader mock (Phase 2 design input, not wired to real shell).

Accessibility gate for the kit: text contrast ≥4.5:1, visible focus, keyboard-trappable dialogs (existing behavior verified, not assumed), touch targets ≥40px desktop dense rows excluded, `320px` no horizontal scroll, reduced-motion check, Lucide icons only (no emoji as icons).

## Work Split (Phase 1)

1. Tokens: adjust `:root` vars + add fresh-light token set in `globals.css`/`tailwind.config.js` without renaming existing classes; confirm 209 pages still build and default look is not silently broken (visual spot-check dashboard + one list).
2. UI-Kit page: `frontend/app/(main)/ui-kit/page.tsx` (+ small section components under `frontend/components/ui-kit/` if page grows too large), mock data inline.
3. Reference mocks inside kit (list + dashboard) using kit components only.
4. Verify: `npm run lint`, `npm run build`, in-app browser check desktop 1440 + mobile 390/320 (no h-scroll, console clean), screenshots for user approval.

Left to builder: exact font loading path, whether PageHeader icon-box keeps or drops (decide visually in kit, one variant only), file split inside ui-kit.

## Acceptance Criteria

- Kit renders at `/ui-kit` for Super Admin only; normal users get AccessDenied (or env-gated in production — builder picks existing pattern).
- Every `components/ui/` core component appears at least once with states (hover/focus/disabled/loading/error where applicable).
- No API calls from kit; no changes to existing pages' behavior.
- Lint + build pass; browser check clean at desktop and mobile widths; contrast spot-checks pass.
- User approves kit visuals before Phase 2 (shell) starts.

## What This Does Not Decide

Accent color evolution beyond petrol-blue, dark mode (deferred — single light theme now), sidebar IA/navigation changes (Phase 2), and per-module rollout order (Phase 4; suggested: Dashboard → HRMS → CRM → Finance → rest).
