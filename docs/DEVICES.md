# Device authorization

Only devices you approve can open the app, up to a hard limit (default **2**).

**Nothing is approved automatically — not even your first device.**

## How it works

1. On first start, the browser generates an opaque 256-bit random **device token** and keeps it in
   `localStorage`. Only its SHA-256 hash is sent to the server.
2. `register_device()` records the device as **pending**. It never grants access on its own.
3. A pending, revoked or unknown device sees **"Sorry for that ☠️"** instead of the app.
4. **First device:** approved once with a one-time setup code you set in the database (below).
5. **Every later device:** approved from an already-approved device, in
   **Settings → Device Management**.

## First-time owner setup

There is no approved device yet, so there is nobody to approve the first one. You prove ownership with a
one-time code set where only you can reach it — the Supabase SQL editor, never the browser:

```sql
insert into public.app_config (key, value)
values ('device_setup_code', public.sha256_hex('pick-a-long-random-code'))
on conflict (key) do update set value = excluded.value;
```

Then sign in on your first device, open the app, and type that code into **Set up your first device**.

The code is:
- stored **only as a SHA-256 hash** — the plain code is never in the database,
- **consumed on first successful use** (the row is deleted),
- refused once the account has any approved device, so it cannot be replayed to smuggle in an extra device.

If you ever lose access to every approved device, set a new setup code the same way and start again.

## Changing the device limit

```sql
update public.app_config set value = '3' where key = 'max_devices';
```

## Why it is safe

- The limit, approval and revocation live in Postgres (`supabase/migrations/20261117000001_devices.sql`).
  `public.devices` has **no insert/update/delete policies**, so a client cannot approve itself by calling the
  REST API directly — only the `SECURITY DEFINER` functions can change a device, and each re-checks the caller.
- `approve_device`, `revoke_device` and `rename_device` all require the caller to present a token belonging to
  an **approved** device.
- Only a hash of the device token is stored, so a database leak does not yield a working credential.
- Hiding the UI is not the protection: row-level security refuses the business rows regardless.
- Incorrect setup-code attempts are recorded in `device_events` as `blocked`.

## What it does *not* do

A browser **cannot** read a phone model, a CPU generation or a serial number, and user-agent strings are
trivially forged. So:

- Device names are **labels you type** ("Sharp R6", "Dell i7 12th gen").
- The `platform` field ("Windows · Chrome") is a *hint for you* when approving — never a security check.

Clearing site data forgets the token: that device becomes pending again and must be re-approved. No business
data is lost, because the data lives in the cloud, not in the token.

## Setup

```bash
supabase db push
```

Then set the setup code (above) and approve your first device.

## Tables and functions

| Object | Purpose |
|---|---|
| `public.devices` | One row per device: label, platform hint, status, timestamps, token hash |
| `public.device_events` | Append-only history (registered / approved / revoked / renamed / blocked / limit reached) |
| `register_device(token, label, platform)` | Register or refresh this device; always pending when new |
| `claim_device(token, code)` | First-time setup with the one-time code |
| `device_setup_state()` | Whether first-time setup is still needed |
| `device_status(token)` | Cheap check used by the gate |
| `my_devices()` | List for Device Management (never returns the token hash) |
| `approve_device(id, token)` / `revoke_device(id, token)` / `rename_device(id, label, token)` | Owner actions, approved-device only |
| `device_history(limit)` | Device authorization history |

## Still missing (not built yet)

- **Two-factor authentication** on the account itself.
- **Login history and remote session revocation** (`device_events` covers device actions, not sign-ins).
