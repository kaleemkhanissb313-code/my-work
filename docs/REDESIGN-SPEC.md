# Redesign — implementation specification

Part 01 of the brief asks for a deep inspection and a written specification before any code is
written. This is that document. Nothing in the app has been changed to produce it.

---

## 1. What the application actually is

| | |
| --- | --- |
| Framework | React 18.3 + TypeScript 5.6, Vite 5.4 |
| Routing | react-router 7 (`src/app/routes.tsx`), 33 routes, every page lazy-loaded |
| Styling | Tailwind 3.4 + a CSS custom-property token layer (`src/index.css`, 237 lines) |
| Local store | Dexie / IndexedDB (`src/lib/db.ts`), 21 stores, per-account database |
| Cloud | Supabase Postgres + Auth + Storage, 11 migrations, RLS on every table |
| Editor | TipTap 3 | 
| Charts | Recharts 2.13 (`features/charts`) |
| Shells | PWA (vite-plugin-pwa, autoUpdate), Tauri, Capacitor |
| Tests | Vitest — 202 unit tests, 28 files; Playwright e2e |

## 2. The finding that determines the whole plan

**The app is already fully tokenised, and its UI is already centralised.**

- Every colour in `src/index.css` is a CSS variable holding an RGB triplet (`--bg`, `--surface`,
  `--raised`, `--line`, `--fg`, `--muted`, `--accent`, `--accent2`, …). `tailwind.config.js` maps
  each to a Tailwind colour with `<alpha-value>` support, so `bg-surface/60` already works.
- Theming is driven by `:root[data-accent='…']` and a `.dark` class. **A `violet` accent and a full
  dark palette already exist.**
- `src/components/ui/index.tsx` is a single 242-line file exporting **18 primitives** — `Button`,
  `IconButton`, `Card`, `CardTitle`, `Field`, `Input`, `Textarea`, `Select`, `Checkbox`, `Toggle`,
  `Badge`, `Progress`, `EmptyState`, `Spinner`, `PageHeader`, `Tabs`, `Modal`, `TagInput` —
  **imported by 49 of the 50 page and feature files.**

Two consequences, and they are the difference between a week and a month of work:

1. **The black-and-purple dashboard theme is a palette, not a rewrite.** Retheming is roughly 20
   token values in one file. Every page follows automatically.
2. **The Liquid Glass kit must *upgrade the existing primitives*, not add new ones.** Shipping
   `LiquidPrimaryButton` alongside `Button` would leave all 49 files using the old look, and the
   redesign would be permanently half-applied. The brief's component names map onto what exists:

   | Brief | Build as |
   | --- | --- |
   | `LiquidPrimaryButton` / `LiquidSecondaryButton` | `Button` variants `primary` / `soft` (exist) |
   | `LiquidIconButton` | `IconButton` (exists) |
   | `LiquidInput` / `LiquidSearch` | `Input` + the existing search field |
   | `LiquidSelect` / `LiquidDropdown` | `Select` + `app/layout/Popover.tsx` |
   | `LiquidSwitch` | `Toggle` (exists) |
   | `LiquidTabs` | `Tabs` (exists) |
   | `LiquidCard` | `Card` + `.card-hover` (exists) |

   Net new components required: **zero.** The work is in `.btn`, `.card`, `.input` in the
   `@layer components` block, plus the token palette.

## 3. Phases

Each phase ends green — typecheck, eslint, 202 tests, production build — and is a separate commit,
so any phase can be reverted alone.

**Phase 1 — Dashboard theme (black + electric purple).** Add a `midnight` accent and a near-black
dark palette to `index.css`. No component or page files touched. Reversible by one token block.

**Phase 2 — Component polish (Liquid Glass language).** Upgrade `.btn`, `.card`, `.input` and the
`Toggle`/`Tabs` primitives: glass surfaces, iridescent edge lighting, press/hover transitions, focus
rings. All 49 consumers inherit it. Honour `prefers-reduced-motion` and the existing `reduceMotion`
setting.

**Phase 3 — Shell.** `Sidebar.tsx` (133 lines) regrouped into MAIN / WORKSPACE / TOOLS / SYSTEM per
the brief, mapped onto `nav.ts` entries that actually exist; `Topbar.tsx` header; `BottomNav.tsx`
mobile.

**Phase 4 — Dashboard content.** `Dashboard.tsx` card grid, using the existing widget system
(`DASHBOARD_WIDGETS` in `services/settings.ts`) and real data only.

**Phase 5 — Login.** `AuthPage.tsx` (113 lines) and `PasswordGate.tsx` (51). Emerald glass, scoped
so the green cannot leak into the dashboard (see §4).

**Phase 6 — Documents workspace, then the remaining tools** page by page.

**Phase 7 — Responsive + performance measurement** at real breakpoints, with numbers rather than
claims.

## 4. Decisions the brief leaves open

**Two themes in one app.** The login is emerald green; the dashboard is black and purple. The token
system has one active palette at a time, so the login must set its own scope (e.g.
`data-theme="login"` on the auth route) and tear it down on navigate. Without that, the green leaks.
Planned, not incidental.

**Pixel accuracy needs the images.** "Near pixel-level recreation" cannot be verified against
references I cannot see. From the text alone I can build the described *language* — emerald 3D glass,
floating spheres, yellow pill button, black/purple dashboard — but not match proportions, placement
or exact colour values. Part 12's compare-and-correct loop needs them as the baseline.

**3D objects versus the performance target.** Part 02 asks for WebGL/3D spheres and reflections;
Part 11 asks for fast loads and minimal animation; Part 07 asks the same of mobile. These pull
against each other. Proposal: CSS 3D transforms, radial gradients and `backdrop-filter` only — no
WebGL runtime, no 3D asset download. That keeps the login bundle near zero extra bytes and still
reads as a dimensional glass scene. If the reference genuinely needs real 3D, that is a deliberate
trade to make with the numbers in front of us.

**`backdrop-filter` is the one real compatibility risk.** Heavy blur on large surfaces is expensive
on mid-range Android. Mitigation: blur confined to small surfaces, with a solid-colour fallback via
`@supports not (backdrop-filter: blur(1px))`.

## 5. Authentication (Part 08) — what is already built

Already present and tested, needing only a live database: Supabase email/password
(`services/auth.ts`), secure sessions, password recovery, generic auth errors that do not reveal
whether an account exists, PIN lock (`services/security.ts`, hashed), WebAuthn/passkeys and login
history (`services/mfa.ts`, migration `20261117000002`), device sessions, failed-login protection.

**`0211` cannot be the account password.** Supabase enforces a 6-character minimum and
`auth.signUp` in this codebase enforces 8, so it is rejected outright. It also cannot be
"configured server-side as an initial credential" because no Supabase project currently exists.

What it *can* be, legitimately: **the app PIN**, which already exists, is stored hashed, never
travels to the database in plaintext, and is set by you in Security Center. The account password
must be chosen by you at signup and never appear in this repository, in chat, or in any file.

## 6. Blocked on the database

Parts 10, 12 and 14 require cross-device sync verified against the real backend. The deployed bundle
still contains **no Supabase URL and no key** (verified by downloading it), and the project the app
pointed at no longer resolves. Until [CLOUD-SETUP.md](CLOUD-SETUP.md) is completed, those acceptance
criteria cannot be met, and I will not mark them as met.

## 7. Standing constraints

Previously removed and to stay removed: GLAMIEX, Graphs & Reports, Finance & Expenses. Verified
absent from source and from the deployed bundle. "Kaleem" is untouched. No existing record is
deleted by any phase above — the redesign changes presentation only.
