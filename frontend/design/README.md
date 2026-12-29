# Applizor ERP Design System — Mo CRM Light Glass Aurora

Chosen direction: **Mo CRM (`mouikit.xyz`) Light Glass Aurora** (default light theme, zero `backdrop-filter: blur` for 60fps Intel MacBook smoothness).

## Core Principles

- **Canvas:** Soft pastel Aurora mesh (`#c4e0ff` sky, `#ffdeca` peach, `#e8d6ff` lavender, `#ccecff` ice blue, `#fee2e8` blush on `#f3f6fb`). Static CSS radial gradients — never `background-attachment: fixed`.
- **Surfaces:** Translucent frosted-look white cards (`rgba(255,255,255,0.80–0.92)`) with `1px solid rgba(255,255,255,0.95)` inner specular rim and diffused soft shadows — **zero `backdrop-filter: blur`**.
- **Top Header:** Sticky `z-40` opaque Aurora strip (`rgba(244,247,253,0.98)` → `rgba(252,244,248,0.98)`) with hairline border so scrolled content never collides behind search or profile controls.
- **Enterprise Radius Scale (`tokens.css`):**
  - `6px` — Status tags and compact badges (`.ent-badge`)
  - `8px` — Buttons, Inputs, CustomSelects, Search bars, Tab pills (`--radius-control`)
  - `12px` — Cards and Tables (`--radius-card`)
  - `14px` — Modals and Slide-over Drawers (`--radius-modal`)
  - `9999px` — Strictly circular user/icon avatars, switches, spinners, and status dots
- **Structural Rules:**
  - Read-only profile/detail screens NEVER render disabled `<input disabled />` boxes — use clean hairline key-value grids and Profile Bento cards (`Slide 06`), switching to `.ent-input` / `CustomSelect` only in active Edit mode.
  - Zero raw `<select>` elements (use `CustomSelect`) and zero raw `<input type="file">` (`[Choose file] No file chosen`); use custom frosted dropzone / file-picker buttons.
  - Avoid underline tabs (`border-b-2`); use `.ent-seg-tabs` and interactive `StageStepper` bars (`Slide 04/05`).
- **Typography:** `Inter` (`400`, `500`, `600`, `700`), sentence case everywhere (zero harsh `font-black uppercase`), `tabular-nums` on numbers, INR (`₹`) values, dates, and counters.

## Files

- `frontend/design/ui-library.html` — **Static Master Component Library** (all 10 interactive UI sections: Tokens, Sidebar/Header, Buttons/Tabs/Steppers/Badges, Forms/CustomSelect/File Uploaders, Profile & Lead Bento Views, Dashboard KPI & Micro-Charts, Tables/Filters/Empty States, Kanban/Calendar/Inbox, Paper Invoices/Quotes, Modals/Drawer/⌘K/Toasts).
- `frontend/design/tokens.css` — semantic CSS custom properties.
- `frontend/tailwind.config.js` — monochrome `primary` scale (`#111827` at `600`) and `var(--font-inter)`.
- `frontend/app/globals.css` — Aurora mesh body, `.ent-card`, `.ent-table`, `.btn-primary`/`.btn-secondary`, `.ent-input`, `.ent-badge-*`, `.ent-seg-tabs`, `.app-header`, and opt-in glass themes.
