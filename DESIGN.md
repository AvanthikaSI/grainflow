# Grainflow Design System (`DESIGN.md`)

Grainflow is an order-to-audit operating system for a small food manufacturer. Its primary surface mode is **Operate**: supervisors on a production floor, field salesmen on mobile phones, accountants reconciling GST ledgers, and factory owners reviewing daily margins.

## 1. Visual Thesis & Surface Mode

- **Mode:** Operate (high-trust operational software; scanability, consistency, and earned familiarity outrank decorative flourish).
- **Physical Scene:** Bright daylight factory office, warehouse floor, and mobile field visits. Light mineral canvas (`#f6f7f5`) with crisp pure-white elevated work surfaces (`#ffffff`) and warm botanical-slate ink (`#11211e`).
- **Color Strategy:** Restrained — warm mineral neutrals carry 92% of the UI; a single deep pine-teal accent (`#0f766e` / `#103b35`) anchors primary actions and active navigation; semantic amber (`#b45309`) is reserved for BOM variance flags and pending approvals; crimson (`#b91c1c`) is reserved for shortages, expired batches, and cancellations.

## 2. Color Tokens

| Role | Token | Value | Usage |
|---|---|---|---|
| Canvas | `--bg` | `#f6f7f5` | App viewport & shell backdrop |
| Subtle Surface | `--bg-subtle` | `#eef1ee` | Sidebar & secondary table headers |
| Panel Surface | `--surface` | `#ffffff` | Primary cards, tables, forms |
| Interactive Hover | `--surface-hover` | `#f8faf9` | Table row & subtle control hover |
| Border Hairline | `--border` | `#e2e7e3` | Single-layer card & divider hairline |
| Border Strong | `--border-strong` | `#cad3cd` | Inputs, selects, hovered borders |
| Primary Ink | `--ink` | `#11211e` | Headings, table primaries, labels |
| Secondary Ink | `--ink-muted` | `#4a5d58` | Subtitles, secondary descriptions |
| Tertiary Ink | `--ink-subtle` | `#697b76` | Table headers, timestamps (`>=4.5:1` on `#ffffff`) |
| Brand Primary | `--accent` | `#0f766e` | Active states, links, focus ring |
| Primary CTA | `--cta` | `#113d37` | Primary action buttons |
| Primary CTA Hover | `--cta-hover` | `#0a2a26` | Primary action hover |
| Accent Tint | `--accent-soft` | `#e6f4f1` | Active nav pill, positive pills |
| Accent Ink | `--accent-ink` | `#0b534d` | Text on `--accent-soft` |
| Positive | `--good` / `--good-soft` | `#15803d` / `#eaf7ee` | Covered stock, posted runs, healthy margin |
| Warning | `--warn` / `--warn-soft` | `#b45309` / `#fef4e6` | Variance flags, submitted orders |
| Danger | `--bad` / `--bad-soft` | `#b91c1c` / `#fdecec` | Shortages, expired stock, cancellations |

### Dark Mode (`html[data-theme="dark"]`)

- **Physical Scene:** Obsidian black & charcoal grey night-shift workspace. Deep obsidian canvas (`#090a0d`), charcoal grey sidebar (`#101216`), slate panel surface (`#14171c`), subtle muted rows (`#1a1e25`), neutral grey hairlines (`#262b34`), and crisp mineral off-white/slate ink (`#f1f3f6` / `#a3aab8` / `#788192`).
- **Interactive Accent & CTA:** Crisp blue replaces pine-teal (`#60a5fa` links/focus/active accents, `#2563eb` primary CTA fill with `#ffffff` text, `#17253e` active nav/badge surface with `#93c5fd` text) alongside neutral dark semantic status tints (`--good-soft: #132c1d`, `--warn-soft: #2b2112`, `--bad-soft: #2f1719`).
- **Persistence & Parity:** User selection persists in `localStorage` under `grainflow-theme` (defaulting to system `prefers-color-scheme`), sets `color-scheme` and `<meta name="theme-color">`, and runs before hydration to prevent theme flash.

## 3. Typography & Numerals

- **Primary Sans:** `Figtree` via `next/font/google` (`--font-sans`), weights 400, 500, 600, 700, 800.
- **Technical Mono:** `JetBrains Mono` via `next/font/google` (`--font-mono`), weights 400, 500, 600 — strictly for IDs, GSTINs, HSN codes, batch numbers, ledger diffs, and currency alignment, never as a decorative eyebrow costume.
- **Fixed Scale (rem):**
  - Page `h1`: `1.75rem` (28px), weight 700, tracking `-0.025em`, `text-wrap: balance`.
  - Section `h2`: `1.0625rem` (17px), weight 700, tracking `-0.015em`.
  - Card / Group `h3`: `0.9375rem` (15px), weight 600.
  - Body & Table Cell: `0.875rem` (14px) body, `0.8125rem` (13px) dense tables, line-height `1.5`.
  - Helper / Table Header / Badges: `0.75rem` (12px) minimum (`11px` compact pill only); zero 9px–10px micro-copy.
- **Numerals:** `font-variant-numeric: tabular-nums` on every metric tile, table cell, invoice line, and badge count.

## 4. Layout, Elevation & Craft Rules

- **No Kickers/Eyebrows:** Headings stand on their own without uppercase micro-labels stacked above them.
- **Single Elevation Declaration:** Panels and KPI cards use `1px solid var(--border)` on `--bg` (`#f6f7f5`) — never simultaneous border + drop shadow ghost cards. Shadows are reserved strictly for floating popovers, mobile drawers, and the sign-in surface.
- **Radius Scale:** `6px` (`--radius-sm`) for inline badges/row actions, `10px` (`--radius-md`) for inputs/buttons, `14px` (`--radius-lg`) for panels and cards, `9999px` for status pills.
- **Max Container Width:** `1440px` centered with symmetric `32px` desktop padding (`16px` mobile).

## 5. Motion, Accessibility & Mobile Native

- **Easing & Duration:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`. Interactive transitions stay `120ms–200ms` with explicit property lists (never `transition: all`).
- **Tactile Press:** Buttons and interactive controls apply `transform: scale(0.97)` on `:active`.
- **Hover Gating:** Hover transforms and lift states are wrapped in `@media (hover: hover) and (pointer: fine)` to prevent sticky hover states on touchscreens.
- **Reduced Motion:** `@media (prefers-reduced-motion: reduce)` removes movement/transform animations while preserving clarity.
- **Mobile Native:** `viewport-fit=cover`, `16px` minimum input size on coarse pointers to prevent iOS auto-zoom, `touch-action: manipulation`, `user-select: none` on buttons/tabs only, `44px` minimum mobile hit targets, and a full slide-over navigation drawer for all role links.
- **Browser Surfaces:** Themed `::selection`, `caret-color`, `accent-color`, `focus-visible` 2px ring, and skip-to-content link.
