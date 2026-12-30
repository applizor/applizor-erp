# Fresh Clean Light UI Kit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a dev-only in-app `/ui-kit` showcase page with the fresh clean light design system (tokens, polished primitives, component-wise demos, one list + one dashboard reference mock) that the later shell/redesign phases will reuse — without changing any existing page's behavior.

**Architecture:** Phase 1 touches foundations only: (1) token/font decisions in `globals.css` + `tailwind.config.js`, (2) visual polish of existing `components/ui/` primitives with **identical props/APIs**, (3) a new gated showcase page under `(main)` consuming those primitives with mock data. Existing 209 pages keep working because no class names, exports, or props change — only token values and primitive styles.

**Tech Stack:** Next.js 14.0.4 App Router, React 18, TypeScript, Tailwind CSS 3.4, Lucide icons. No new dependencies. No test framework exists in `frontend/` — verification is `npm run lint` + `npm run build` + in-app browser checks (per `.agent/rules/ui-rules.md`).

**Spec:** `docs/superpowers/specs/2026-12-25-fresh-light-ui-kit-design.md`

## Global Constraints

- No Radix/shadcn or any new dependency (`.agent/rules/ui-rules.md`). Hand-rolled `components/ui/` only.
- No API calls from the kit; mock data inline only. No changes to existing pages' behavior, exports, or component props.
- Single fresh light theme; Liquid-Glass themes are deprecated but NOT deleted in this phase.
- Text contrast ≥ 4.5:1; visible `:focus-visible`; Lucide icons only, never emoji as icons.
- No horizontal scroll at 320px; responsive split only at `md` (768px) per ui-rules.
- Every task ends with `npm run lint` and `npm run build` in `frontend/` both passing (build alone is not sufficient — it ignores lint/type errors).

## Review Focus

1. Direct URL access: a non-Super-Admin opening `/ui-kit` (no sidebar entry exists) must see `AccessDenied`, never kit content — pinned in Task 3.
2. Token/primitive polish silently breaking an existing page layout: dashboard + one list page visually spot-checked after Task 2 (no overflow, no clipped actions).
3. 320px viewport on the reference list mock: `document.documentElement.scrollWidth <= innerWidth`, truncated strings, mobile cards render instead of table — pinned in Task 4.
4. `next/font/google` build failure (offline/sandbox): font is kept only if build passes with it; otherwise system stack — decision gate in Task 1, Step 2.
5. Dialog keyboard behavior in kit demo: Esc closes, focus trapped inside, focus returns to trigger on close (existing `useFocusTrap` in `Dialog.tsx`) — verified in Task 3 browser step.

## File Structure

- Modify: `frontend/app/globals.css` — `:root` token values, `.ent-*` type/spacing polish (Task 1–2).
- Modify: `frontend/tailwind.config.js` — `fontFamily.sans` only if font gate passes (Task 1).
- Modify: `frontend/app/layout.tsx` — font class on `<body>` only if font gate passes (Task 1).
- Modify: `frontend/components/ui/Button.tsx`, `frontend/components/ui/Badge.tsx` — style polish only, props unchanged (Task 2).
- Create: `frontend/app/(main)/ui-kit/page.tsx` — gated kit page composing sections (Tasks 3–5).
- Create: `frontend/components/ui-kit/Section.tsx` — section wrapper (`id`, `title`, `description`, `children`).
- Create: `frontend/components/ui-kit/ReferenceListMock.tsx` — list pattern mock with loading/empty/data toggle (Task 4).
- Create: `frontend/components/ui-kit/DashboardMock.tsx` — KPI cards + chart placeholder + recent list mock (Task 4).
- Create: `frontend/components/ui-kit/ShellMock.tsx` — static Sidebar/TopHeader preview (Task 5).
- Modify: `okf/frontend-map.md` — one bullet noting the kit + glass deprecation (Task 5).

---

### Task 1: Foundations — tokens and font gate

**Files:**
- Modify: `frontend/app/globals.css:5-47` (`:root` block)
- Modify (conditional): `frontend/tailwind.config.js:8-58`, `frontend/app/layout.tsx`

**Interfaces:**
- Consumes: spec token values (bg `#F8FAFC`, surface white, border slate-200, text slate-900, muted slate-500, primary petrol-blue `#0b4d6e` unchanged).
- Produces: CSS vars `--background`, `--foreground`, `--surface`, `--border`, `--muted`, radius/shadow/motion vars with fresh values; optionally `fontFamily.sans` = Plus Jakarta Sans stack. Later tasks consume these values only via existing Tailwind classes and `.ent-*` classes — no new class names introduced here.

- [ ] **Step 1: Read current token block**

Read `frontend/app/globals.css` lines 5–47 and `frontend/tailwind.config.js`. Confirm current values (`--primary: 11 77 110`, `--background: 248 250 252`, etc.) before editing.

- [ ] **Step 2: Font decision gate (build-verified)**

Add `Plus_Jakarta_Sans` from `next/font/google` in `frontend/app/layout.tsx`, expose its `variable` class on `<body>`, and set `fontFamily.sans` in `tailwind.config.js` to `['var(--font-jakarta)', 'ui-sans-serif', 'system-ui', 'sans-serif']`. Run `npm run build` in `frontend/`.
Expected if kept: build PASS. If build fails because the font cannot be fetched, revert all three font changes (layout, tailwind) and keep the default system stack — record "font: system stack (build gate failed)" as a comment next to the `:root` block. Do not retry more than once.

- [ ] **Step 3: Set fresh token values in `:root`**

Update only values, keep every var name: `--background: 248 250 252` (unchanged, already `#F8FAFC`), `--foreground: 15 23 42`, `--surface: 255 255 255`, `--border: 226 232 240`, `--muted: 100 116 139`, radius `--radius-sm: 0.5rem; --radius-md: 0.75rem; --radius-lg: 1rem` (already present — keep), semantic colors unchanged. Add a dated comment `/* Fresh Light tokens 2026-12-25 (UI-Kit Phase 1) */` above the block. Do not touch `[data-theme]` glass blocks.

- [ ] **Step 4: Verify**

Run: `npm run lint && npm run build` (in `frontend/`)
Expected: both PASS. Spot-check: start dev server only if build passes; open `/dashboard` logged in and confirm no layout breakage (this is a token-value-only change).

- [ ] **Step 5: Commit**

```bash
git add frontend/app/globals.css frontend/tailwind.config.js frontend/app/layout.tsx
git commit -m "feat(ui): fresh light design tokens (UI-Kit Phase 1)"
```

### Task 2: Polish core primitives (visual only, zero API change)

**Files:**
- Modify: `frontend/components/ui/Button.tsx` (`baseStyles`, `variants`, `sizes`)
- Modify: `frontend/components/ui/Badge.tsx` (`variants`)
- Modify: `frontend/app/globals.css` — `.ent-page-title`, `.ent-button-*`, `.ent-label`, `.ent-input`, `.ent-table` header cells, `.stat-label`/`.stat-value`

**Interfaces:**
- Consumes: Task 1 tokens.
- Produces (unchanged contracts, later tasks rely on these exact signatures):
  - `Button`: `variant?: 'primary'|'secondary'|'danger'|'ghost'|'outline'`, `size?: 'default'|'sm'|'lg'|'icon'`, `isLoading?: boolean`, `icon?: LucideIcon`, all native button attrs.
  - `Badge`: `variant?: 'default'|'secondary'|'outline'|'destructive'|'success'`, all div attrs.
  - `PageHeader`: `{ title: string; subtitle?: string; icon: LucideIcon; actions?: ReactNode }` (`frontend/components/ui/PageHeader.tsx` — props unchanged, only its `.ent-*` styles change).

- [ ] **Step 1: Button polish in `Button.tsx`**

In `baseStyles` replace `font-black uppercase tracking-widest` with `font-semibold normal-case tracking-normal text-sm`. Keep `rounded-lg`, transitions, `active:scale-[0.985]`, disabled rules, and every variant/size mapping otherwise identical. Do not change the `isGlass` logic.

- [ ] **Step 2: Badge polish in `Badge.tsx`**

Replace the base `font-black uppercase tracking-widest` classes with `font-medium text-[11px] leading-5 normal-case tracking-normal`. Keep all five variant color mappings byte-identical.

- [ ] **Step 3: `.ent-*` type polish in `globals.css`**

Exact targets (find by selector, change only listed declarations):
- `.ent-page-title`: 20px, `font-weight: 600`, slate-900, `letter-spacing: -0.01em`, normal case (remove `uppercase`/`italic`/`font-black` habits).
- `.ent-page-subtitle`: 13px, slate-500, normal case.
- `.ent-label`: 12px `font-medium` slate-600, normal case, `margin-bottom: 6px`.
- `.ent-table th` (header cells): 11px `font-semibold` slate-500, keep uppercase + `letter-spacing: 0.08em` for headers only.
- `.ent-button-primary/.ent-button-secondary/.ent-button-danger`: `font-semibold normal-case tracking-normal text-[13px]`; keep colors, padding `10px 16px`, radius.
- `.ent-input`: 13px slate-900, keep height/border/focus ring.
- `.stat-label`: 11px `font-semibold` slate-500 normal-case; `.stat-value`: 22px `font-bold` slate-900 `tabular-nums`.

- [ ] **Step 4: Verify existing pages still cohere**

Run: `npm run lint && npm run build` in `frontend/` — Expected: PASS.
Browser: login, open `/dashboard` and one list page (e.g. Employees). Expected: titles/buttons/badges show the new type style; nothing clipped, overflowing, or misaligned. Screenshot both for the reviewer.

- [ ] **Step 5: Commit**

```bash
git add frontend/components/ui/Button.tsx frontend/components/ui/Badge.tsx frontend/app/globals.css
git commit -m "feat(ui): polish Button/Badge/ent type scale to fresh light (props unchanged)"
```

### Task 3: UI-Kit page shell + gate + Foundations/Forms/Feedback sections

**Files:**
- Create: `frontend/app/(main)/ui-kit/page.tsx`
- Create: `frontend/components/ui-kit/Section.tsx`

**Interfaces:**
- Consumes: polished `Button`, `Badge`, `Input`, `Textarea`, `Select`, `CustomSelect` (`options: {label,value}[]`, `value`, `onChange(value: string)`, `label`, `error`, `searchable`), `Switch` (`checked`, `onCheckedChange(checked: boolean)`, `disabled`, `ariaLabel`), `Dialog` (`isOpen`, `onClose`, `title`, `maxWidth`), `Skeleton`, `LoadingSpinner` (`size?: 'sm'|'md'|'lg'`), `EmptyState` (`icon`, `title`, `description`, `action`), `ErrorState` (`title`, `message`, `onRetry`), `useAuth()` from `@/lib/auth`, `AccessDenied` default export from `@/components/AccessDenied`.
- Produces: `Section({ id, title, description, children })` wrapper used by Tasks 4–5; default-exported page component gated to Super Admins.

- [ ] **Step 1: Create `Section.tsx`**

A `'use client'`-free presentational component (no hooks) rendering `<section id={id}>` with 16px-semibold title, 13px slate-500 description, and children in a `space-y-4` container. Card-less by default (page supplies grouping) so it works inside both light surfaces.

- [ ] **Step 2: Create gated `ui-kit/page.tsx` — gate first, content second**

Page is `'use client'`. Before any kit markup: `const { user } = useAuth()` (match the exact destructuring used in `frontend/components/Sidebar.tsx`); compute `const isSuperAdmin = user?.roles?.some(r => r.toLowerCase() === 'super admin' || r.toLowerCase() === 'platform admin')` (same expression as `Sidebar.tsx:256`); if not super admin, `return <AccessDenied />`. No sidebar entry is added, so direct-URL access is the only path — this gate is the security boundary. While `user` is undefined (auth loading), render `LoadingSpinner` centered.

- [ ] **Step 3: Foundations section**

Swatch grid (static divs, no state): Background `#F8FAFC`, Surface `#FFFFFF`, Border `#E2E8F0`, Primary `#0b4d6e`, Success/Warning/Danger/Info (hex from Task 1 semantic vars), plus type-scale rows (20px title / 14px section / 13px body / 12px label) and radius/shadow samples. Each swatch labelled with token name + hex in 12px mono.

- [ ] **Step 4: Forms section (interactive mock state)**

Local `useState` only: all five `Button` variants × sizes default/sm/lg/icon, one `isLoading`, one `disabled`; `Input` default + error-style (`ent-input-error` class) with hint text; `Textarea`; native `Select` with 3 options; `CustomSelect` with `searchable` and a selected-value readout; `Switch` on/off/disabled trio bound to state; `Label` from `components/ui/Label.tsx` if it exports one — verify export first, otherwise plain `<label className="ent-label">`.

- [ ] **Step 5: Feedback section**

All five `Badge` variants with text labels; Toast demo buttons calling `useToast()` (`success/error/warning/info`); `Skeleton` bars + `CardSkeleton`; `LoadingSpinner` sm/md/lg; `EmptyState` (`Users` icon, title, description, action Button); `ErrorState` with `onRetry` that briefly shows spinner then restores (local state); Dialog demo: button opens `<Dialog isOpen onClose title="Example dialog" maxWidth="md">` with two paragraphs and a footer Button that closes it.

- [ ] **Step 6: Verify**

Run: `npm run lint && npm run build` — Expected: PASS.
Browser as Super Admin: `/ui-kit` renders all three sections; Dialog opens on click, Esc closes it, focus returns to trigger.
Browser as normal user (second account if available; if not available, stop and report that this check is unverified — do not claim it): `/ui-kit` shows AccessDenied. Also open `/ui-kit` logged out: `(main)` layout gate redirects to `/login` (existing behavior, just confirm no kit flash).

- [ ] **Step 7: Commit**

```bash
git add frontend/app/\(main\)/ui-kit/page.tsx frontend/components/ui-kit/Section.tsx
git commit -m "feat(ui): gated /ui-kit showcase — foundations, forms, feedback"
```

### Task 4: Data section + Reference list & Dashboard mocks

**Files:**
- Create: `frontend/components/ui-kit/ReferenceListMock.tsx`
- Create: `frontend/components/ui-kit/DashboardMock.tsx`
- Modify: `frontend/app/(main)/ui-kit/page.tsx` (add `data` and `reference` sections)

**Interfaces:**
- Consumes: `Section` (Task 3), `Card/CardHeader/CardTitle/CardContent`, `Table` family from `components/ui/Table.tsx`, `MobileCardList/MobileCard/MobileCardHeader/MobileCardFields/MobileCardField/MobileCardActions/MobileCardSkeleton` from `components/ui/MobileCardList.tsx` (props: `MobileCardHeader({primary, secondary, right})`, `MobileCardField({label, value, align?, mono?})`), `Pagination({page, pageSize, total, onPageChange, onPageSizeChange?, pageSizeOptions?})`, `EmptyState`, `TableRowSkeleton`/`MobileCardSkeleton`, `Badge`.
- Produces: `ReferenceListMock` (self-contained, mock rows internal) and `DashboardMock` — the visual patterns Phase 3+ will copy.

- [ ] **Step 1: `ReferenceListMock` — structure per ui-rules anatomy**

Internal mock data: 5 employee rows `{id, name, department, status, joined}` and a `state: 'data'|'loading'|'empty'` toggle (`useState`), three small Buttons to switch. Layout exactly: `ent-card overflow-hidden` → desktop: `div.hidden.md:block` containing `table.ent-table` (caption `sr-only` "Employees (mock)"); mobile: `MobileCardList` with `className="md:hidden"` and `label="Employees"`. Loading: desktop `TableRowSkeleton rows={4}` **and** `MobileCardSkeleton label="Employees"` in one branch. Empty: single `EmptyState` for both breakpoints. Table columns: Employee (name + email stacked), Department, Status (`Badge` success/secondary with text), Joined (mono right-aligned). Mobile cards mirror the same fields and one `View` text-button action with `aria-label={`View ${name}`}`.

- [ ] **Step 2: `DashboardMock`**

Four KPI cards in `grid grid-cols-2 lg:grid-cols-4 gap-4`: label (`.stat-label`), value (`.stat-value`, `tabular-nums`), delta line (12px, emerald-600 `▲ 8%` / rose-600 `▼ 2%` — include the text, aids a11y). Below: left Card "Activity (placeholder)" containing 12 vertical bars (divs with fixed heights, slate-200 track, primary-600 bars) labelled "Chart placeholder — Phase 3 wires recharts"; right Card "Recent items" list of 4 rows (name, muted subline, Badge). All static mock strings.

- [ ] **Step 3: Wire into page + Data section**

Add `Section id="data"`: `Pagination` demo (`page` state, `pageSize 10`, `total 96`, `onPageChange` setState, `onPageSizeChange` present) above the mocks; add `Section id="reference"` containing `ReferenceListMock` then `DashboardMock`.

- [ ] **Step 4: Verify responsive + states**

Run: `npm run lint && npm run build` — Expected: PASS.
Browser desktop 1440px: table visible, mobile list hidden. Emulate 390px and 320px: mobile cards visible, table hidden; evaluate `document.documentElement.scrollWidth <= window.innerWidth` → true at both widths. Toggle loading/empty in mock: skeleton (both layouts) and single empty state appear. Screenshot desktop + 320px for reviewer.

- [ ] **Step 5: Commit**

```bash
git add frontend/app/\(main\)/ui-kit/page.tsx frontend/components/ui-kit/ReferenceListMock.tsx frontend/components/ui-kit/DashboardMock.tsx
git commit -m "feat(ui): kit data section + list/dashboard reference mocks"
```

### Task 5: Shell preview + docs + final gate

**Files:**
- Create: `frontend/components/ui-kit/ShellMock.tsx`
- Modify: `frontend/app/(main)/ui-kit/page.tsx` (add `shell` section)
- Modify: `okf/frontend-map.md` (Theming/Styling section: one bullet)

**Interfaces:**
- Consumes: `Section`, `Input`, `Button`, Lucide icons only.
- Produces: `ShellMock` static preview (Phase 2 input; intentionally not wired to real Sidebar/TopHeader).

- [ ] **Step 1: `ShellMock`**

A bordered, non-sticky mock frame: left sidebar column (240px, white bg, slate-200 right border) with logo wordmark text "Applizor", 8 nav rows (Lucide icon 16px + 13px label, first row active = primary-50 bg + primary-700 text + left 2px primary bar), section label "HRMS" in 11px slate-400 uppercase; top bar (white, bottom border) with search `Input` (placeholder "Search…  ⌘K" is text only, no handler), bell icon button with badge dot, avatar circle with initials "AR". A toggle Button switches sidebar 240px ↔ 64px (labels hidden) via local state to preview collapse. Right side shows three muted placeholder lines. Entire mock inside a scrolling `overflow-hidden rounded-xl border` container; `aria-hidden` on decorative preview? No — interactive toggle must be labelled: give toggle `aria-label="Toggle sidebar preview width"`.

- [ ] **Step 2: Wire + docs bullet**

Add `Section id="shell"` with `ShellMock`. In `okf/frontend-map.md` Styling/Theming area add one bullet: fresh-light UI-Kit at `/ui-kit` (Super Admin only, mock data), glass themes deprecated pending rollout phases; link the spec path. Do not renumber counts.

- [ ] **Step 3: Final verification**

Run in `frontend/`: `npm run lint && npm run build` — Expected: PASS both, quoted verbatim in the task report.
Browser: Super Admin `/ui-kit` end-to-end scroll (foundations → shell), console error-free; 390px pass re-checked (no h-scroll). Capture desktop + mobile screenshots and attach to the handoff.
Run repo gate if environment permits: `bash scripts/preflight.sh` from repo root — if it fails on pre-existing/backend-env grounds unrelated to this change, report the exact failing step rather than claiming pass.

- [ ] **Step 4: Commit**

```bash
git add frontend/app/\(main\)/ui-kit/page.tsx frontend/components/ui-kit/ShellMock.tsx okf/frontend-map.md
git commit -m "feat(ui): kit shell preview + frontend-map note"
```

## Self-Review Notes (author, pre-handoff)

- Spec coverage: tokens+font (T1), primitive polish (T2), kit page + gate + mock-only (T3), reference list/dashboard mocks incl. loading/empty (T4), shell preview (T5), glass-not-deleted (T1 Step 3), no-prop-change (T2 interfaces), lint/build/browser gates (every task). Phase 2–4 explicitly out of scope.
- Review Focus items 1–5 each map to a verification step (gate T3S6, spot-check T2S4, 320px T4S4, font T1S2, dialog T3S6).
- Known unverifiable-by-plan item: second non-admin account availability for T3S6 — flagged in-step as report-don't-claim.
