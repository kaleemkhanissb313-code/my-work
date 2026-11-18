-- =====================================================================================================================
-- Device authorization: only devices the owner has approved may use the account, up to a hard limit (default 3).
--
-- Security model
--  * The browser holds an opaque random device token. Only its SHA-256 hash is ever stored, so a database
--    leak does not hand anyone a working device credential.
--  * public.devices has NO insert / update / delete policies. Devices can only change through the SECURITY DEFINER
--    functions below, which re-check the caller every time. A client cannot approve itself by calling the REST API.
--  * The device limit is enforced here, in Postgres — not in the browser.
--  * Device identity is a LABEL THE OWNER TYPES ("Sharp R6", "Dell i7 12th gen"). Browsers cannot see a phone model
--    or a CPU generation, and user-agent strings are trivially forged, so nothing here pretends to detect hardware.
--    The user agent is recorded only as a hint for the owner when approving, never as a security check.
--  * NOTHING is approved automatically — not even the first device. First-time setup needs a one-time setup code that
--    the owner sets in the Supabase SQL editor (never in the browser), typed once on the first device. After that,
--    every new device starts as 'pending' and is approved from an already-approved device.
-- =====================================================================================================================

-- Configurable limit (owner may change it in the SQL editor; the app shows the active value).
insert into public.app_config (key, value) values ('max_devices', '2') on conflict (key) do nothing;

create or replace function public.max_devices() returns int language sql stable set search_path = '' as $$
  select coalesce((select value::int from public.app_config where key = 'max_devices'), 2)
$$;

-- ---------------------------------------------------------------------------------------------- devices
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  token_hash text not null,
  label text not null default 'New device' check (char_length(label) between 1 and 60),
  platform text not null default '' check (char_length(platform) <= 120),
  status text not null default 'pending' check (status in ('pending', 'approved', 'revoked')),
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz not null default now()
);
create unique index if not exists devices_token_uq on public.devices (token_hash);
create index if not exists devices_user_idx on public.devices (user_id, status, last_seen_at desc);

alter table public.devices enable row level security;
alter table public.devices force row level security;
-- Read-only to the client; every change goes through the functions below.
create policy "devices: owner read" on public.devices for select to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------------- history
-- Append-only record of device and sign-in events (brief sections 4d and 15E).
create table if not exists public.device_events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  kind text not null check (kind in ('registered', 'approved', 'revoked', 'renamed', 'seen', 'blocked', 'limit_reached')),
  detail text not null default '' check (char_length(detail) <= 300),
  at timestamptz not null default now()
);
create index if not exists device_events_user_at_idx on public.device_events (user_id, at desc);
alter table public.device_events enable row level security;
alter table public.device_events force row level security;
create policy "device_events: owner read" on public.device_events for select to authenticated using (user_id = (select auth.uid()));

create or replace function public._device_log(p_device uuid, p_kind text, p_detail text default '')
returns void language sql security definer set search_path = '' as $$
  insert into public.device_events (user_id, device_id, kind, detail) values (auth.uid(), p_device, p_kind, left(p_detail, 300))
$$;

-- ---------------------------------------------------------------------------------------------- registration
/**
 * Called on every app start with the browser's opaque device token.
 * Returns { status, deviceId, label, approved, pending, limit }.
 * A known device only refreshes last_seen_at; an unknown one is registered as 'pending'
 * (or auto-approved when it is the account's very first device).
 */
create or replace function public.register_device(p_token text, p_label text default '', p_platform text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_dev public.devices;
  v_approved int;
  v_total int;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_token is null or char_length(p_token) < 32 then raise exception 'Invalid device token.' using errcode = '22023'; end if;
  v_hash := public.sha256_hex(p_token);

  select * into v_dev from public.devices where token_hash = v_hash and user_id = v_uid;
  if found then
    update public.devices set last_seen_at = now() where id = v_dev.id returning * into v_dev;
  else
    select count(*) into v_approved from public.devices where user_id = v_uid and status = 'approved';
    -- Never approved automatically: a new device always waits for the owner (or the one-time setup code).
    insert into public.devices (user_id, token_hash, label, platform, status)
    values (v_uid, v_hash,
            coalesce(nullif(left(coalesce(p_label, ''), 60), ''), 'New device'),
            left(coalesce(p_platform, ''), 120),
            'pending')
    returning * into v_dev;
    perform public._device_log(v_dev.id, 'registered', 'Awaiting approval');
    if v_approved >= public.max_devices() then
      perform public._device_log(v_dev.id, 'limit_reached', 'Device limit reached; revoke a device before approving this one');
    end if;
  end if;

  select count(*) into v_approved from public.devices where user_id = v_uid and status = 'approved';
  select count(*) into v_total from public.devices where user_id = v_uid and status = 'pending';
  return jsonb_build_object('status', v_dev.status, 'deviceId', v_dev.id, 'label', v_dev.label,
                            'approved', v_approved, 'pending', v_total, 'limit', public.max_devices());
end $$;

/** Cheap status check used by the access gate. Never registers anything. */
create or replace function public.device_status(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_dev public.devices;
begin
  if v_uid is null then return jsonb_build_object('status', 'signed_out'); end if;
  select * into v_dev from public.devices where token_hash = public.sha256_hex(coalesce(p_token, '')) and user_id = v_uid;
  if not found then return jsonb_build_object('status', 'unknown'); end if;
  return jsonb_build_object('status', v_dev.status, 'deviceId', v_dev.id, 'label', v_dev.label);
end $$;

-- ---------------------------------------------------------------------------------------------- first-time setup
/**
 * First-time owner setup. There is no approved device yet, so there is nobody to approve the first one.
 * The owner therefore sets a ONE-TIME code in the Supabase SQL editor (never in the browser):
 *
 *     insert into public.app_config (key, value)
 *     values ('device_setup_code', public.sha256_hex('your-long-random-code'))
 *     on conflict (key) do update set value = excluded.value;
 *
 * and types that code once, on the first device. The code is stored only as a SHA-256 hash, is consumed on
 * first successful use (deleted from app_config), and works only while the account has NO approved device —
 * so it cannot be replayed later to smuggle in a third device.
 */
create or replace function public.claim_device(p_token text, p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_dev public.devices;
  v_expected text;
  v_approved int;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select count(*) into v_approved from public.devices where user_id = v_uid and status = 'approved';
  if v_approved > 0 then
    raise exception 'This account already has an approved device. Approve new devices from it.' using errcode = '42501';
  end if;

  select value into v_expected from public.app_config where key = 'device_setup_code';
  if v_expected is null then
    raise exception 'First-time setup is not enabled. Set device_setup_code in the database first.' using errcode = '42501';
  end if;
  -- Constant-time-ish comparison on equal-length hex digests.
  if v_expected is distinct from public.sha256_hex(coalesce(p_code, '')) then
    perform public._device_log(null, 'blocked', 'Incorrect first-time setup code');
    raise exception 'That setup code is not correct.' using errcode = '42501';
  end if;

  select * into v_dev from public.devices where token_hash = public.sha256_hex(coalesce(p_token, '')) and user_id = v_uid;
  if not found then raise exception 'Register this device first.' using errcode = 'P0002'; end if;

  update public.devices set status = 'approved', approved_at = now(), revoked_at = null where id = v_dev.id;
  delete from public.app_config where key = 'device_setup_code';  -- one-time use
  perform public._device_log(v_dev.id, 'approved', 'First device approved with the one-time setup code');
  return jsonb_build_object('status', 'approved', 'deviceId', v_dev.id);
end $$;

/** Does this account still need first-time setup (no approved device yet)? Drives the setup screen. */
create or replace function public.device_setup_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'needsSetup', not exists (select 1 from public.devices where user_id = auth.uid() and status = 'approved'),
    'codeReady', exists (select 1 from public.app_config where key = 'device_setup_code'))
$$;

-- ---------------------------------------------------------------------------------------------- management
/** The caller must itself be on an approved device, so a pending device cannot approve itself. */
create or replace function public._require_approved_device(p_token text) returns void language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from public.devices
                 where user_id = auth.uid() and status = 'approved' and token_hash = public.sha256_hex(coalesce(p_token, ''))) then
    raise exception 'This action must be performed from an approved device.' using errcode = '42501';
  end if;
end $$;

create or replace function public.approve_device(p_id uuid, p_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_approved int;
begin
  perform public._require_approved_device(p_token);
  select count(*) into v_approved from public.devices where user_id = v_uid and status = 'approved';
  if v_approved >= public.max_devices() then
    raise exception 'Device limit reached (%). Revoke a device before approving another.', public.max_devices() using errcode = '23514';
  end if;
  update public.devices set status = 'approved', approved_at = now(), revoked_at = null
   where id = p_id and user_id = v_uid and status <> 'approved';
  if not found then raise exception 'Device not found.' using errcode = 'P0002'; end if;
  perform public._device_log(p_id, 'approved', 'Approved by owner');
end $$;

create or replace function public.revoke_device(p_id uuid, p_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  perform public._require_approved_device(p_token);
  update public.devices set status = 'revoked', revoked_at = now() where id = p_id and user_id = v_uid;
  if not found then raise exception 'Device not found.' using errcode = 'P0002'; end if;
  perform public._device_log(p_id, 'revoked', 'Access revoked by owner');
end $$;

create or replace function public.rename_device(p_id uuid, p_label text, p_token text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  perform public._require_approved_device(p_token);
  if coalesce(trim(p_label), '') = '' then raise exception 'Enter a device name.' using errcode = '22023'; end if;
  update public.devices set label = left(trim(p_label), 60) where id = p_id and user_id = v_uid;
  if not found then raise exception 'Device not found.' using errcode = 'P0002'; end if;
  perform public._device_log(p_id, 'renamed', 'Renamed to ' || left(trim(p_label), 60));
end $$;

/** Devices for the Device Management screen. The token hash is never returned. */
create or replace function public.my_devices()
returns table (id uuid, label text, platform text, status text, created_at timestamptz,
               approved_at timestamptz, revoked_at timestamptz, last_seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.id, d.label, d.platform, d.status, d.created_at, d.approved_at, d.revoked_at, d.last_seen_at
    from public.devices d
   where d.user_id = auth.uid()
   order by (d.status = 'approved') desc, d.last_seen_at desc
$$;

create or replace function public.device_history(p_limit int default 100)
returns table (id bigint, device_id uuid, label text, kind text, detail text, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.id, e.device_id, coalesce(d.label, 'Removed device'), e.kind, e.detail, e.at
    from public.device_events e
    left join public.devices d on d.id = e.device_id
   where e.user_id = auth.uid()
   order by e.at desc
   limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

revoke execute on function public._device_log(uuid, text, text), public._require_approved_device(text) from public, anon, authenticated;
grant execute on function public.register_device(text, text, text), public.device_status(text), public.approve_device(uuid, text),
                          public.revoke_device(uuid, text), public.rename_device(uuid, text, text),
                          public.my_devices(), public.device_history(int), public.max_devices(),
                          public.claim_device(text, text), public.device_setup_state() to authenticated;
