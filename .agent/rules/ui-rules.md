# UI Rules — Applizor ERP Frontend

Next.js 14 App Router (React 18, TypeScript), port 3000. Poora frontend map `okf/frontend-map.md` me hai; page routes `okf/routing-map.md` me.

## Structure & Layouts

- Teen surfaces: `(main)` authenticated ERP shell (Sidebar + TopHeader), `portal/` client portal (apna layout/gate), public pages (`/public/[token]`, `/careers/[companyId]`, login/register/forgot/reset).
- Naya page `(main)` ke andar banao to use Sidebar me entry chahiye hogi (module/action ke saath) — bina permission gating ke page banaya to sabko dikhega. Sidebar definition `components/Sidebar.tsx` hai.
- Nested layouts (payroll/recruitment tabs, projects/[id] header) existing patterns follow karo; naya nested layout tab-bar ke liye payroll pattern dekho.

## Page Construction (standard pattern)

1. **Header: `components/ui/PageHeader.tsx`** hi use karo (`title`, `subtitle`, `icon` (lucide), `actions`) — har page ka standard header yahi hai. Apna bespoke header mat banao.
2. **Styling do layer me**: Tailwind utilities + `globals.css` ke `.ent-*` component classes (ent-table, ent-card, ent-button-*, ent-badge-*, ent-input…). Naya visual element banana hai to pehle `.ent-*` classes dekho, phir Tailwind. Colors: `primary` petrol-blue scale tailwind.config se; hard-coded hex naya mat lao (purane hardcoded overrides kuch pages me hain, unhe copy mat karo).
3. **Components `components/ui/` se lo** (Button, Card, Table, Dialog, Drawer, Select/CustomSelect/MultiSelect, Switch, Skeleton, Toast…). Ye hand-rolled hain — **Radix/shadcn install mat karo**, inke props/variants existing pages se dekho.
4. **List pages ka triplet pattern**: `*FilterBar` + `*EmptyState` + `*ListSkeleton` (invoices/clients/leads/quotations me maujood) — naya list page isi pattern par banao, skeletons ke saath.
5. Forms: `react-hook-form` + `@hookform/resolvers` + zod existing pages me hai; naya form isi stack par likho. Rich text: Lexical editors (`RichTextEditor`) templates/pages me.

## Theming (Liquid Glass)

- Themes `context/ThemeContext.tsx` se: **default** (existing look), **liquid-glass** (light), **liquid-glass-dark**. `data-theme` attribute `<html>` par lagta hai (default par attribute hata diya jata hai), localStorage key `app_theme`. Switcher: TopHeader profile dropdown, `/settings/appearance`, Sidebar → Appearance.
- Naya UI banate waqt: glass effects sirf `[data-theme]` scoped classes se (`glass-card`, `glass-overlay`, `glass-input`…) aur hamesha default theme ke liye non-glass branch rakho (default theme pixel-identical rehna chahiye).
- Colors directly `text-gray-900`/`text-slate-500` jaisi hardcoded mat likho agar surface themed ho sakti hai — glass themes ke liye `[data-theme]` override ya `var(--glass-text)`/`var(--glass-text-muted)` use karo (contrast AA in dono glass themes).
- Blur discipline (perf): `backdrop-filter` sirf shell (sidebar/header) aur overlays (dialog/drawer/toast) par; cards/tables/inputs par solid translucent background. Blurred parent ke andar dobara blur (nested backdrop-filter) mat lagao.
- Dark glass me images/logos ke liye dhyaan: agar asset ko light background chahiye to `bg-white/…` wrapper.

## Data Layer

- **Axios client `lib/api.ts` hi use karo** (Bearer interceptor + 401 handling yahi hai). Raw `fetch('/api/...')` mat likho (do purani jagah galat hain: locale.ts, exit page — unhe pattern mat samjho).
- API wrappers `lib/api/*.ts` me rakho (typed module per domain). ⚠️ Known duplicates se bacho:
  - `employeesApi` do jagah hai (`employees.ts` project pages, `hrms.ts` HRMS pages) — naya kaam ek hi choose karke consistent rakho, teesra mat banao.
  - `tickets.ts` aur `sales.ts` libs **toote hue endpoints** call karte hain — unhe use mat karo; pages direct sahi endpoints use karte hain.
  - DocumentTemplate types do libs me hain; documents backend JSON shape leta hai (`document-templates.ts` wala) — multipart wala documents.ts shape backend accept nahi karta.
- Base URL: `NEXT_PUBLIC_API_URL` env; browser me `getBaseUrl()` origin se bhi resolve karta hai. Hardcoded `localhost:5000` naye code me mat likho (purani jagah hain tech debt).

## Auth & Permissions (UI side)

- Auth purely client-side hai: token+user `localStorage` me, `(main)/layout` gate, koi cookies/refresh nahi. Naya protected page `(main)` ke andar hi rakho warna gate bypass hoga.
- Permission checks: `usePermission().can(module, action)` page-level gate ke liye, `<PermissionGuard>` chhote UI hisso ke liye, `AccessDenied` full-page denial ke liye. Module names `hooks/usePermission.ts` ke union se lo (2026-12-17 se FE union backend SYSTEM_MODULES ke 49 modules se exactly synced hai; `can()` string bhi leta hai).
- Student role ko sidebar filtered set dikhta hai — student-facing page banate waqt student role behavior check karo (LMS classroom pattern).
- Portal pages staff layout ke bahar hain aur `portalType=client` gate hai — staff components portal me reuse karte waqt auth assumptions (staff token) dhyaan se dekho (portal pay mismatch jaise cases hain).

## Feedback & States

- Toasts: `useToast()` (`context/ToastContext` + hooks/useToast) hi dominant pattern hai (saare providers ab `frontend/context/` me ek jagah hain). `useAlert` (AlertContext) legacy hai, naya kaam usme mat likho.
- Confirmations: `useConfirm()` promise-based (ConfirmationContext) destructive actions se pehle use karo.
- Loading: skeletons (domain `*ListSkeleton` ya `components/skeletons/`), spinner `LoadingSpinner`. Empty states: domain `*EmptyState` components. Har list page me teeno states (loading/empty/denied) hone chahiye.
- Socket realtime: `useSocket()` (SocketContext) — notifications auto toast+ping milte hain; project room join task/project pages me existing pattern dekho (`join-project`).

## Verification (frontend)

- Koi test framework nahi hai. Har UI change par: `npm run lint` (frontend) **aur** `npm run build` chalao — build lint/type ignore karta hai isliye sirf build green hona kaafi nahi.
- Deployment gate: `bash scripts/preflight.sh` (repo root) — frontend lint+build usi me shaamil hain; gate fail ho to deploy nahi.
- Page naya hai to routing-map me listed route pattern follow karo (dynamic `[id]` segments, nested layouts).

## Known UI Debt (copy mat karo)

2026-12-17 cleanup ke baad: dead `Layout.tsx`, duplicate ScheduleInterviewModal, unused `crm/KanbanBoard`, shipped dev page `/documents/test`, `public/debug-permissions.html`, `contexts/` split aur duplicate `hooks/useCurrency.ts` sab delete ho chuke hain (ab sirf `context/CurrencyContext` wala formatter). Baaki: CRM dashboard ke toote links/fields (agar abhi bhi hon) aur 151 `exhaustive-deps` warnings tracked debt hain.
