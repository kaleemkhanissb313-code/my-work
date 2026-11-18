-- =====================================================================================================================
-- Two-factor enforcement + login history.
--
-- Supabase already provides TOTP enrollment (auth.mfa). What it does NOT do on its own is *require* the second
-- factor: signInWithPassword returns a working session at assurance level aal1 even when the account has a
-- verified factor. Without the policy below, enabling 2FA would decorate the interface and protect nothing.
--
--  * public.mfa_satisfied() is the official Supabase pattern: accounts WITHOUT a verified factor are unaffected
--    (aal1 is fine), accounts WITH one must reach aal2. This can never lock out an account that has no 2FA.
--  * It is applied as a RESTRICTIVE policy, so it is AND-ed with the existing owner-only policies on the
--    the business tables. A half-authenticated session cannot read a single business row, whatever the
--    browser does.
--  * Login history is recorded by the client after a successful sign-in; it is append-only to the owner.
-- =====================================================================================================================

/** True when this session's assurance level is enough for this account. */
create or replace function public.mfa_satisfied() returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
      then coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
    else true
  end
$$;

/** Does this account have 2FA switched on? Drives the interface (never the only check). */
create or replace function public.mfa_enrolled() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
$$;

-- Business tables refuse a session that has not completed 2FA.
do $$
declare t text;
begin
  foreach t in array array[
    'gx_products','gx_stock_moves','gx_orders','gx_refunds','gx_people','gx_payments','gx_ad_income','gx_ad_spend',
    'gx_expenses','gx_sheets','gx_returns','gx_shipments','gx_partners','gx_rider_payments','np_people','np_payments',
    'bp_partners','bp_txns','pr_records'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "%1$s: mfa gate" on public.%1$I', t);
      execute format(
        'create policy "%1$s: mfa gate" on public.%1$I as restrictive for all to authenticated using (public.mfa_satisfied()) with check (public.mfa_satisfied())', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------- login history
create table if not exists public.login_events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  kind text not null check (kind in ('sign_in', 'sign_out', 'mfa_passed', 'mfa_failed', 'password_changed', 'sessions_revoked')),
  aal text not null default 'aal1' check (aal in ('aal1', 'aal2')),
  platform text not null default '' check (char_length(platform) <= 120),
  at timestamptz not null default now()
);
create index if not exists login_events_user_at_idx on public.login_events (user_id, at desc);
alter table public.login_events enable row level security;
alter table public.login_events force row level security;
create policy "login_events: owner read" on public.login_events for select to authenticated using (user_id = (select auth.uid()));
-- No insert policy: entries are written only through record_login() below, which stamps the real server time
-- and the session's real assurance level rather than anything the client claims.

/** Record a sign-in (or related security event) for this session. */
create or replace function public.record_login(p_kind text, p_token text default '', p_platform text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_device uuid;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_kind not in ('sign_in', 'sign_out', 'mfa_passed', 'mfa_failed', 'password_changed', 'sessions_revoked') then
    raise exception 'Unknown event.' using errcode = '22023';
  end if;
  select id into v_device from public.devices
   where user_id = v_uid and token_hash = public.sha256_hex(coalesce(p_token, ''));
  insert into public.login_events (user_id, device_id, kind, aal, platform)
  values (v_uid, v_device, p_kind, coalesce(auth.jwt() ->> 'aal', 'aal1'), left(coalesce(p_platform, ''), 120));
end $$;

create or replace function public.login_history(p_limit int default 50)
returns table (id bigint, kind text, aal text, platform text, device_label text, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.id, e.kind, e.aal, e.platform, coalesce(d.label, '—'), e.at
    from public.login_events e
    left join public.devices d on d.id = e.device_id
   where e.user_id = auth.uid()
   order by e.at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

grant execute on function public.mfa_satisfied(), public.mfa_enrolled(),
                          public.record_login(text, text, text), public.login_history(int) to authenticated;
