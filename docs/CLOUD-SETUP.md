# Cloud setup — make one URL show the same data on every device

**Why this document exists.** The live site at
`https://kaleemkhanissb313-code.github.io/my-work/` currently stores your data **only in each
device's own browser**. Two things are broken:

1. The deployed JavaScript bundle contains **no Supabase URL and no key**. Verified by downloading
   the live bundle and searching it — zero matches for `supabase.co`. The build reads those values
   from GitHub Actions secrets (`.github/workflows/static.yml`), and those secrets are not set.
2. The Supabase project the code was last pointed at (`ydcpssqjsepadvhabjpm`) **no longer exists** —
   its hostname does not resolve in DNS. A paused project still resolves; a deleted one does not.

That is why the HP → Dell move lost everything: there was never a copy in the cloud to come back.

**Honest statement about the old data.** Anything that lived only in the HP laptop's browser
storage is gone and cannot be recovered from here or from Supabase. What follows makes sure it
never happens again.

Work through the steps in order. Steps 1–3 and 5 are yours (they involve credentials); the rest is
code already in this repo.

---

## 1. Create the Supabase project

In <https://supabase.com/dashboard> → **New project**.

| Field | Value |
| --- | --- |
| Name | `workmywork` |
| Region | Pick the one closest to you (e.g. `ap-south-1` / Mumbai for Pakistan) |
| Database password | Generate a strong one and save it in your password manager |

Keep the project on a plan you intend to keep paying attention to. On the free plan a project is
**paused after ~1 week of inactivity** — a paused project is restorable, but the site cannot sync
while it is paused. If this workspace matters, the Pro plan removes that pause behaviour.

## 2. Create the database schema

Open **SQL Editor** → **New query**, then paste the entire contents of
[`supabase/all-migrations.sql`](../supabase/all-migrations.sql) and run it.

That one file is the ten migrations in `supabase/migrations/` concatenated in order. It is
idempotent — every statement is `create ... if not exists` or `create or replace`, so re-running it
is safe and never drops data. It creates:

- every synced table (`docs`, `folders`, `projects`, `tasks`, `events`, `media_files`, `bookmarks`,
  `timer_sessions`, `datasets`, `records`, `habit_logs`, `vault_items`, `palettes`, `ws_sheets`)
  with `user_id`, soft-delete and version columns,
- **Row Level Security on every one of them**, owner-only (`user_id = auth.uid()`),
- the `media` storage bucket plus policies that confine each user to their own folder,
- roles, per-feature permissions (default **deny**), permission audit, access requests, sharing,
- device sessions, MFA state and login history.

One thing that looks odd but is correct: migrations 2–5 create the retired business-module tables
and migration 10 drops them again, along with its Access Control feature key. On a fresh database
that is a few wasted milliseconds and the end state is clean — no business tables, no GLAMIEX
feature. Don't skip migrations to avoid it; later ones depend on earlier ones.

Regenerate the file after adding a migration:

```powershell
cd "C:\Users\k  H  a  N\Desktop\my work\basic-to-advanced"; bash -c 'out=supabase/all-migrations.sql; { echo "-- workMYwork — all migrations, concatenated in order for the Supabase SQL editor."; echo "-- Generated $(date -u +%Y-%m-%dT%H:%M:%SZ). Safe to re-run: every statement is idempotent."; echo "-- Source of truth is supabase/migrations/*.sql — regenerate, do not hand-edit."; echo; } > "$out"; for f in supabase/migrations/*.sql; do echo "-- ===== $(basename "$f") ===== " >> "$out"; cat "$f" >> "$out"; echo >> "$out"; done'
```

## 3. Name yourself as the owner

Feature access is **default deny**, enforced in Postgres with restrictive RLS policies. Without
this step you can sign in and still see nothing. In the SQL Editor, with your real email:

```sql
insert into public.app_config (key, value)
values ('owner_email', 'you@example.com')
on conflict (key) do update set value = excluded.value;
```

`app_config` has no RLS policies at all, so this is only ever settable here in the SQL editor —
never from the browser. After you sign in (step 6) the app's **Access** page offers *Claim
ownership*; it calls `public.claim_ownership()`, which checks your confirmed email against this row.
Once you are owner, `has_feature()` returns true for every feature, so nothing stays locked.

## 3b. Authorise the accounts that share this workspace

Several accounts can use one workspace (see migration `20261203000001_workspace.sql`). Membership comes
from `public.workspace_allowlist`, which has **no write policy** — it is editable only here in the SQL
editor, never from the browser.

Paste the contents of **`supabase/workspace-allowlist.local.sql`**. That file is git-ignored on purpose:
this repository is public, so real addresses must not be committed to it.

Roles: `owner` may permanently delete shared data; `editor` can view, add, edit and upload but not
permanently delete; `viewer` is read-only. Each authorised person signs in once and the app calls
`join_workspace()` for them — nothing else to do. An address that is not on the list is simply not let in.

To remove someone later:

```sql
delete from public.workspace_allowlist where email = 'someone@example.com';
delete from public.workspace_members   where user_id = (select id from auth.users where email = 'someone@example.com');
```

## 4. Collect the two public values

**Project Settings → API**:

- **Project URL** → `https://<ref>.supabase.co`
- **anon / publishable key** → the long `eyJ...` JWT, or a newer `sb_publishable_...` key. Either
  works.

Both of these are *designed* to ship in browser code; security comes from RLS, not from hiding
them. The **`service_role` / secret key is different** — it bypasses RLS entirely. Never put it in
a `VITE_` variable, this repo, or any GitHub secret used by the Pages build.

## 5. Set the two GitHub secrets

Go to
<https://github.com/kaleemkhanissb313-code/my-work/settings/secrets/actions>
→ **New repository secret**, twice:

| Name | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | the Project URL from step 4 |
| `VITE_SUPABASE_ANON_KEY` | the anon / publishable key from step 4 |

The names must match exactly — the workflow reads those two.

Then redeploy: **Actions** → *Deploy to GitHub Pages* → **Run workflow** on `main`.

**Verify the keys actually landed in the build** (this is the check that was failing before):

```powershell
$h = (Invoke-WebRequest "https://kaleemkhanissb313-code.github.io/my-work/" -UseBasicParsing).Content; if ($h -match '(/my-work/assets/index-[^"]+\.js)') { $b = (Invoke-WebRequest "https://kaleemkhanissb313-code.github.io$($Matches[1])" -UseBasicParsing).Content; if ($b -match 'https://[a-z0-9]+\.supabase\.co') { "CLOUD OK: $($Matches[0])" } else { "NO KEYS IN BUILD" } }
```

`True` means cloud sync is live on the real site. `False` means the secrets did not reach the
build — fix that before trusting any data to it.

## 6. Create your account and confirm it

Open the site → **Sign in** → create the account with the same email as step 3.

New Supabase projects require email confirmation, and the built-in email sender is rate-limited to
a few messages per hour. If the mail does not arrive, confirm the user by hand in
**Authentication → Users** (⋯ → *Confirm email*), or add your own SMTP under
**Project Settings → Auth → SMTP**. `claim_ownership()` refuses an unconfirmed account, by design.

Then: **Access** page → *Claim ownership*.

## 7. Local development

```powershell
cd "C:\Users\k  H  a  N\Desktop\my work\basic-to-advanced"; Copy-Item .env.example .env.local
```

Put the same two values in `.env.local`. It is git-ignored. Point it at the **same** project as
production only if you are happy for dev edits to land in your real data; otherwise create a second
Supabase project for development and run step 2 against it too.

## 8. Prove cross-device sync before trusting it

Do this once, deliberately, with throwaway content:

1. Dell laptop: sign in, create a document titled `sync-test-1`, wait for the sync status to read
   **Saved**.
2. Android phone: open the same URL, sign in with the same account. `sync-test-1` must appear
   without any import step.
3. Phone: create `sync-test-2`. Back on the laptop it must appear (auto-sync runs on focus, on
   reconnect, every 2 minutes while visible, and ~5 seconds after a change).
4. Delete both test documents, then empty them from **Trash** on one device and confirm they
   disappear on the other.

Until step 3 passes on two separate physical devices, treat cross-device sync as unverified.

---

## How your data is actually stored

The app is **offline-first**, not device-first. There is **one** central Postgres database. Each
device additionally keeps a local IndexedDB **cache** so the app works on a plane or a dead mobile
signal, and every row carries `updatedAt` / `version` / `syncedAt` so the sync can tell new from
old. That local copy is a cache of the cloud, never the only copy — which is the exact opposite of
how the site behaves today.

Conflicts are not silently resolved in favour of whoever saved last by clock: `src/lib/syncResolve.ts`
compares versions against the last sync point, and when two devices genuinely edited the same
document, the losing edit is kept as a separate *"(conflicted copy)"* document rather than thrown
away.

## What still only lives on the device

Be aware of these, because they do **not** travel between devices:

- **Vault passphrase.** Vault rows sync as ciphertext; the key is derived from your passphrase and
  never leaves the device. Enter the same passphrase on the new device to read them. Lose the
  passphrase and the contents are unrecoverable — that is the point of it.
- **Site-entry password and PIN**, and WebAuthn/passkey credentials, which are bound by the
  standard to the device that created them. Register a passkey per device; keep password or PIN as
  the fallback.

## Backups

The cloud database is the live copy, not the backup. Both of these are worth doing:

- **Supabase side.** Managed daily backups are a paid-plan feature; on the free plan, take your own
  from **Database → Backups**, or `supabase db dump`. Keep copies off Supabase.
- **App side.** **Security Center (`/security`) → Backup** writes a full JSON file (media included, vault rows
  still encrypted). Import merges by id, last-write-wins on `updatedAt`, so re-importing an old file
  never clobbers newer edits. Do this before any risky change, and keep one copy somewhere that is
  not a laptop you might replace.
