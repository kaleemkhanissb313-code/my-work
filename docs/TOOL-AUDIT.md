# Duplicate-tool audit

Method: every sidebar entry in `src/app/nav.ts` traced to the component that actually backs it in
`src/app/routes.tsx`, then compared by **what the code does** — its imports, its data tables and its
outputs — not by name. 25 navigation leaves, 36 routes.

Verdict up front: **the app has far less duplication than it looks like.** Most of what reads as
repetition is one shared implementation serving several content types, which is the right design.
Three real findings, one already fixed.

---

## Not duplicates — shared implementation, distinct content

| Routes | Backed by | Why they stay separate |
| --- | --- | --- |
| `/documents`, `/notes`, `/templates` | **the same** `DocsPage` with `kind="document" \| "note" \| "template"` | One component, one `docs` table, three values of `kind`. Deleting a route here deletes a *content type*, not duplicate code. |
| `/graphs` vs `/reports` | `GraphsPage` (373 lines) vs `ReportsPage` (179) | Graphs **authors** charts: dataset CRUD, CSV import, chart builder, PNG/SVG export. Reports **reads** across modules: tasks, projects, time, finance rolled up by week/month with print output. Only `DataChart` is shared — correct reuse. |
| `/media` vs `/studio` | `MediaPage` (337) vs `StudioPage` (509) | Media is the library: upload, folders, thumbnails, quotas. Studio is an image **editor**: crop, adjust, filters, a render pipeline and a web-worker exporter. Studio saves *into* `mediaRepo`; it consumes the library rather than copying it. |
| `/security`, `/vault`, `/access`, `/privacy` | 4 pages, 830 lines total | Security = PIN, password, devices, login history, backup. Vault = client-encrypted items. Access = roles and per-feature permissions (admin). Privacy = per-item sharing. Four different jobs. See the UX note below. |
| `/calculator`, `/numbers`, `/text`, `/time` | 4 tool pages | Expression evaluation, numeric conversion/stats, string manipulation, timers and time tracking. No functional overlap except the item below. |
| 4 "templates" systems | docs HTML, project task-sets, personal sheets, (business sheets — removed) | Each builds a different object type. Not interchangeable. |
| `QuickAdd` vs `CommandMenu` | both mounted in `AppShell` | **Looks** like the classic duplicate pair; it isn't. `CommandMenu` is search + navigate and *delegates* creation by calling `openQuickAdd()` (`CommandMenu.tsx:34`). They are integrated, not competing. |
| `QuickAdd` (feature) vs `QuickAdd` (in `TaskBoard.tsx:113`) | different components, same name | A global natural-language dialog vs an inline "add card" row in a Kanban column. Exactly the "names look similar, functionality differs" case — **keep both**, consider renaming the local one. |

## Finding 1 — dead code from the GLAMIEX removal ✅ fixed

`src/features/sheets/templates.ts` exported `SHEET_TEMPLATES`, the business-sheet starter set. After
commit `e4164d3` removed the business module, **nothing imported that constant** — only the
`SheetTemplate` *type* was still referenced, by `personalTemplates.ts` and `SheetsPage.tsx`.

Done: moved the `SheetTemplate` interface into `personalTemplates.ts` (its only real consumer) and
deleted `templates.ts`. Verified after: typecheck 0 errors, 17 sheets tests pass, eslint clean.

## Finding 2 — number↔words is exposed on two pages (needs your decision)

`numberToWords` / `wordsToNumber` from `src/lib/numberWords.ts` are surfaced in **both**
`NumbersPage` and `TextPage`. So is `toUrduDigits` from `src/lib/symbols.ts`. The library is shared —
there is no duplicated logic — but the same *tool* appears in two places in the UI, which is what
makes the tool list feel repetitive.

Recommendation: keep number↔words and Urdu digits in **Number Tools**, drop them from Alphabet &
Text, and leave Text for string operations (case, diff, find/replace, sort, stats, NATO). Reversible
and touches no data.

## Finding 3 — navigation shape, not duplication

The clutter you're reacting to is mostly the sidebar, not the tools:

- **Four** separate security entries (`/security`, `/vault`, `/access`, `/privacy`) across two nav
  groups. They'd read better as one "Security & Sharing" group with four children.
- **"Dashboard" (`/`) and "Home" (`/home`) are different things** — `/home` is the *household* life
  area (bills, chores, shopping), `/` is the overview. The names actively mislead. Renaming `/home`
  to "Household" would cost nothing and remove the single most confusing label in the app.
- `/templates` sits beside Documents and Notes as a peer, though it's a *kind* of document. It
  belongs as a filter inside Documents.
- 25 leaves in one flat-ish sidebar, with no tool carrying a one-line description anywhere — which
  is why the tool list is hard to scan.

None of this deletes a feature; it's regrouping and relabelling.

---

## Nothing else was removed

No other tool was found redundant. Per your instruction, nothing was deleted on the strength of a
similar name — every pair above was compared by implementation first, and the only deletion was a
constant with zero remaining references.

**Not yet done:** findings 2 and 3 are proposals awaiting your approval, and the dashboard /
mobile redesign is queued behind the cloud database work, since a redesign is worth far less than
your data being safe.
