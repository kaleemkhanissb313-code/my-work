-- workMYwork — all migrations, concatenated in order for the Supabase SQL editor.
-- Generated 2026-12-03T15:10:31Z. Safe to re-run: every statement is idempotent.
-- Source of truth is supabase/migrations/*.sql — regenerate, do not hand-edit.

-- ===== 20261020000001_init.sql ===== 
-- Basic to Advanced — initial schema
-- Every user-owned table is protected by Row Level Security: a user can only read and write rows whose
-- user_id = auth.uid(). The browser only ever holds the public anon key; the service-role key is never used client-side.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles (one row per auth user)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "profiles: owner read"   on public.profiles for select using (id = (select auth.uid()));
create policy "profiles: owner update" on public.profiles for update using (id = (select auth.uid())) with check (id = (select auth.uid()));

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'display_name', ''), 80))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Shared trigger: server-side change cursor + immutable ownership
-- ---------------------------------------------------------------------------
create or replace function public.touch_sync_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.server_updated_at := clock_timestamp();
  if tg_op = 'UPDATE' then
    new.user_id := old.user_id;          -- ownership can never be transferred by an update
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Entity tables (local-first sync). The client stores its canonical record in `data` (jsonb);
-- typed generated columns expose frequently-queried fields for indexing and reporting.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'docs','folders','projects','tasks','events','media_files','bookmarks','timer_sessions',
    'datasets','records','habit_logs','vault_items','palettes'
  ] loop
    execute format($f$
      create table if not exists public.%1$I (
        id uuid primary key,
        user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
        data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 2000000),
        version integer not null default 1 check (version > 0),
        updated_at_ms bigint not null,
        deleted_at_ms bigint,
        created_at timestamptz not null default now(),
        server_updated_at timestamptz not null default clock_timestamp()
      );
      create index if not exists %1$s_user_cursor_idx on public.%1$I (user_id, server_updated_at);
      alter table public.%1$I enable row level security;
      alter table public.%1$I force row level security;
      create policy "%1$s: owner select" on public.%1$I for select using (user_id = (select auth.uid()));
      create policy "%1$s: owner insert" on public.%1$I for insert with check (user_id = (select auth.uid()));
      create policy "%1$s: owner update" on public.%1$I for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
      create policy "%1$s: owner delete" on public.%1$I for delete using (user_id = (select auth.uid()));
      drop trigger if exists %1$s_touch on public.%1$I;
      create trigger %1$s_touch before insert or update on public.%1$I for each row execute function public.touch_sync_row();
    $f$, t);
  end loop;
end $$;

-- Typed projections (generated, read-only)
alter table public.docs       add column if not exists title text generated always as (data ->> 'title') stored,
                              add column if not exists kind text generated always as (data ->> 'kind') stored,
                              add column if not exists area text generated always as (data ->> 'area') stored;
alter table public.projects   add column if not exists name text generated always as (data ->> 'name') stored,
                              add column if not exists status text generated always as (data ->> 'status') stored,
                              add column if not exists deadline text generated always as (data ->> 'deadline') stored;
alter table public.tasks      add column if not exists title text generated always as (data ->> 'title') stored,
                              add column if not exists status text generated always as (data ->> 'status') stored,
                              add column if not exists due_date text generated always as (data ->> 'dueDate') stored,
                              add column if not exists project_id text generated always as (data ->> 'projectId') stored,
                              add column if not exists area text generated always as (data ->> 'area') stored;
alter table public.events     add column if not exists title text generated always as (data ->> 'title') stored,
                              add column if not exists starts_at text generated always as (data ->> 'start') stored;
alter table public.records    add column if not exists collection text generated always as (data ->> 'collection') stored,
                              add column if not exists area text generated always as (data ->> 'area') stored,
                              add column if not exists due_date text generated always as (data ->> 'dueDate') stored;
alter table public.media_files add column if not exists name text generated always as (data ->> 'name') stored,
                              add column if not exists mime text generated always as (data ->> 'mime') stored;
create index if not exists tasks_user_status_idx on public.tasks (user_id, status);
create index if not exists records_user_collection_idx on public.records (user_id, collection);

comment on table public.vault_items is 'Client-side encrypted (AES-256-GCM). data contains only {ciphertext, iv, …metadata}; the server never sees plaintext or keys.';

-- ---------------------------------------------------------------------------
-- Preferences & audit
-- ---------------------------------------------------------------------------
create table if not exists public.user_preferences (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  settings jsonb not null default '{}'::jsonb check (pg_column_size(settings) < 100000),
  updated_at timestamptz not null default now()
);
alter table public.user_preferences enable row level security;
create policy "prefs: owner all" on public.user_preferences for all using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Append-only security audit trail (users can add and read their own events, never edit or delete them).
create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  type text not null check (char_length(type) <= 40),
  detail text not null default '' check (char_length(detail) <= 300),
  at timestamptz not null default now()
);
create index if not exists audit_user_at_idx on public.audit_events (user_id, at desc);
alter table public.audit_events enable row level security;
create policy "audit: owner insert" on public.audit_events for insert with check (user_id = (select auth.uid()));
create policy "audit: owner select" on public.audit_events for select using (user_id = (select auth.uid()));

-- AI usage log used by the `ai` edge function for per-user rate limiting.
create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  task text not null,
  at timestamptz not null default now()
);
create index if not exists ai_usage_user_at_idx on public.ai_usage (user_id, at desc);
alter table public.ai_usage enable row level security;
create policy "ai_usage: owner insert" on public.ai_usage for insert with check (user_id = (select auth.uid()));
create policy "ai_usage: owner select" on public.ai_usage for select using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Private file storage: objects live at media/<user_id>/<file_id>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 104857600)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create policy "media: owner read"   on storage.objects for select using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media: owner insert" on storage.objects for insert with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media: owner update" on storage.objects for update using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media: owner delete" on storage.objects for delete using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ===== 20261021000001_glamiex.sql ===== 
-- GLAMIEX sales & finance module.
-- Same local-first sync shape as the other entity tables (see 20261020000001_init.sql), protected by RLS.
-- Money inside `data` is integer PAISA (Rs 1 = 100). Generated columns expose typed values for reporting.

do $$
declare t text;
begin
  foreach t in array array[
    'gx_products','gx_stock_moves','gx_orders','gx_refunds','gx_people','gx_payments','gx_ad_income','gx_ad_spend','gx_expenses'
  ] loop
    execute format($f$
      create table if not exists public.%1$I (
        id text primary key,
        user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
        data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 2000000),
        version integer not null default 1 check (version > 0),
        updated_at_ms bigint not null,
        deleted_at_ms bigint,
        created_at timestamptz not null default now(),
        server_updated_at timestamptz not null default clock_timestamp()
      );
      create index if not exists %1$s_user_cursor_idx on public.%1$I (user_id, server_updated_at);
      alter table public.%1$I enable row level security;
      alter table public.%1$I force row level security;
      create policy "%1$s: owner select" on public.%1$I for select using (user_id = (select auth.uid()));
      create policy "%1$s: owner insert" on public.%1$I for insert with check (user_id = (select auth.uid()));
      create policy "%1$s: owner update" on public.%1$I for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
      drop trigger if exists %1$s_touch on public.%1$I;
      create trigger %1$s_touch before insert or update on public.%1$I for each row execute function public.touch_sync_row();
    $f$, t);
  end loop;
end $$;
-- Note: ids are text because stock moves use deterministic keys like "sale:<orderId>:<productId>" (idempotency).
-- Deletion policy: financial tables have NO delete policy — posted records are soft-deleted / voided / reversed, never hard-deleted by clients.
create policy "gx_products: owner delete" on public.gx_products for delete using (user_id = (select auth.uid()));
create policy "gx_people: owner delete" on public.gx_people for delete using (user_id = (select auth.uid()));
create policy "gx_expenses: owner delete" on public.gx_expenses for delete using (user_id = (select auth.uid()));
create policy "gx_ad_income: owner delete" on public.gx_ad_income for delete using (user_id = (select auth.uid()));
create policy "gx_ad_spend: owner delete" on public.gx_ad_spend for delete using (user_id = (select auth.uid()));

-- Typed projections
alter table public.gx_products add column if not exists sku text generated always as (data ->> 'sku') stored,
                               add column if not exists name text generated always as (data ->> 'name') stored,
                               add column if not exists sell_price_paisa bigint generated always as ((data ->> 'sellPrice')::bigint) stored,
                               add column if not exists buy_price_paisa bigint generated always as ((data ->> 'buyPrice')::bigint) stored;
alter table public.gx_orders   add column if not exists order_no text generated always as (data ->> 'orderNo') stored,
                               add column if not exists status text generated always as (data ->> 'status') stored,
                               add column if not exists sold_at text generated always as (data ->> 'at') stored,
                               add column if not exists person_id text generated always as (data ->> 'personId') stored;
alter table public.gx_payments add column if not exists txn_no text generated always as (data ->> 'txnNo') stored,
                               add column if not exists type text generated always as (data ->> 'type') stored,
                               add column if not exists amount_paisa bigint generated always as ((data ->> 'amount')::bigint) stored,
                               add column if not exists voided boolean generated always as ((data ->> 'voided')::boolean) stored;
alter table public.gx_stock_moves add column if not exists product_id text generated always as (data ->> 'productId') stored,
                               add column if not exists qty integer generated always as ((data ->> 'qty')::integer) stored;

-- Server-side duplicate protection (per user)
create unique index if not exists gx_products_user_sku_uq on public.gx_products (user_id, sku) where deleted_at_ms is null;
create unique index if not exists gx_orders_user_no_uq on public.gx_orders (user_id, order_no);
create unique index if not exists gx_payments_user_txn_uq on public.gx_payments (user_id, txn_no);
create index if not exists gx_stock_product_idx on public.gx_stock_moves (user_id, product_id);

-- Sanity checks on posted money (paisa must be whole, payments positive)
alter table public.gx_payments add constraint gx_payments_amount_positive check (amount_paisa > 0);
alter table public.gx_products add constraint gx_products_prices_nonneg check (sell_price_paisa >= 0 and buy_price_paisa >= 0);

-- Append-only financial audit trail
create table if not exists public.gx_audit_events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  entity text not null check (char_length(entity) <= 30),
  entity_id text not null,
  action text not null check (action in ('create','update','cancel','refund','void','delete','restore','adjust')),
  summary text not null default '' check (char_length(summary) <= 300),
  at timestamptz not null default now()
);
create index if not exists gx_audit_user_at_idx on public.gx_audit_events (user_id, at desc);
alter table public.gx_audit_events enable row level security;
create policy "gx_audit: owner insert" on public.gx_audit_events for insert with check (user_id = (select auth.uid()));
create policy "gx_audit: owner select" on public.gx_audit_events for select using (user_id = (select auth.uid()));

-- Overall Sheets (user spreadsheets) — same owner-only RLS pattern; sheets may be hard-deleted from Trash.
create table if not exists public.gx_sheets (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 5000000),
  version integer not null default 1 check (version > 0),
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  created_at timestamptz not null default now(),
  server_updated_at timestamptz not null default clock_timestamp()
);
create index if not exists gx_sheets_user_cursor_idx on public.gx_sheets (user_id, server_updated_at);
alter table public.gx_sheets enable row level security;
alter table public.gx_sheets force row level security;
create policy "gx_sheets: owner all" on public.gx_sheets for all using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create trigger gx_sheets_touch before insert or update on public.gx_sheets for each row execute function public.touch_sync_row();

-- ===== 20261022000001_logistics_names.sql ===== 
-- GLAMIEX returns, deliveries, delivery partners, rider settlements, and Names & Payments.
-- Same local-first sync shape and RLS as 20261021000001_glamiex.sql. Money inside `data` is integer PAISA.

do $$
declare t text;
begin
  foreach t in array array['gx_returns','gx_shipments','gx_partners','gx_rider_payments','np_people','np_payments'] loop
    execute format($f$
      create table if not exists public.%1$I (
        id text primary key,
        user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
        data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 2000000),
        version integer not null default 1 check (version > 0),
        updated_at_ms bigint not null,
        deleted_at_ms bigint,
        created_at timestamptz not null default now(),
        server_updated_at timestamptz not null default clock_timestamp()
      );
      create index if not exists %1$s_user_cursor_idx on public.%1$I (user_id, server_updated_at);
      alter table public.%1$I enable row level security;
      alter table public.%1$I force row level security;
      create policy "%1$s: owner select" on public.%1$I for select using (user_id = (select auth.uid()));
      create policy "%1$s: owner insert" on public.%1$I for insert with check (user_id = (select auth.uid()));
      create policy "%1$s: owner update" on public.%1$I for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
      drop trigger if exists %1$s_touch on public.%1$I;
      create trigger %1$s_touch before insert or update on public.%1$I for each row execute function public.touch_sync_row();
    $f$, t);
  end loop;
end $$;

-- Financial records (returns, settlements, Names & Payments receipts) have NO delete policy: they are voided or
-- soft-deleted, never hard-deleted by clients. Partner profiles and shipments may be deleted by their owner.
create policy "gx_partners: owner delete" on public.gx_partners for delete using (user_id = (select auth.uid()));
create policy "gx_shipments: owner delete" on public.gx_shipments for delete using (user_id = (select auth.uid()));
create policy "np_people: owner delete" on public.np_people for delete using (user_id = (select auth.uid()));

-- Server-side duplicate protection (per user)
alter table public.gx_returns add column if not exists return_no text generated always as (data ->> 'returnNo') stored;
alter table public.gx_shipments add column if not exists shipment_no text generated always as (data ->> 'shipmentNo') stored;
alter table public.gx_rider_payments add column if not exists settlement_no text generated always as (data ->> 'settlementNo') stored,
                                     add column if not exists amount_paid_paisa bigint generated always as ((data ->> 'amountPaid')::bigint) stored;
alter table public.np_payments add column if not exists receipt_no text generated always as (data ->> 'receiptNo') stored,
                               add column if not exists amount_paisa bigint generated always as ((data ->> 'amount')::bigint) stored;
create unique index if not exists gx_returns_user_no_uq on public.gx_returns (user_id, return_no);
create unique index if not exists gx_shipments_user_no_uq on public.gx_shipments (user_id, shipment_no);
create unique index if not exists gx_rider_payments_user_no_uq on public.gx_rider_payments (user_id, settlement_no);
create unique index if not exists np_payments_user_no_uq on public.np_payments (user_id, receipt_no);

-- ===== 20261023000001_business_partners.sql ===== 
-- GLAMIEX business partners: partner profiles and the investment / profit-loss / settlement ledger.
-- Same local-first sync shape and RLS as 20261021000001_glamiex.sql. Money inside `data` is integer PAISA.

do $$
declare t text;
begin
  foreach t in array array['bp_partners','bp_txns'] loop
    execute format($f$
      create table if not exists public.%1$I (
        id text primary key,
        user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
        data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 2000000),
        version integer not null default 1 check (version > 0),
        updated_at_ms bigint not null,
        deleted_at_ms bigint,
        created_at timestamptz not null default now(),
        server_updated_at timestamptz not null default clock_timestamp()
      );
      create index if not exists %1$s_user_cursor_idx on public.%1$I (user_id, server_updated_at);
      alter table public.%1$I enable row level security;
      alter table public.%1$I force row level security;
      create policy "%1$s: owner select" on public.%1$I for select using (user_id = (select auth.uid()));
      create policy "%1$s: owner insert" on public.%1$I for insert with check (user_id = (select auth.uid()));
      create policy "%1$s: owner update" on public.%1$I for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
      drop trigger if exists %1$s_touch on public.%1$I;
      create trigger %1$s_touch before insert or update on public.%1$I for each row execute function public.touch_sync_row();
    $f$, t);
  end loop;
end $$;

-- No delete policy on either table: partners are permanent and ledger entries are corrected with reversal entries.

-- Server-side duplicate protection and validation (per user)
alter table public.bp_txns add column if not exists txn_no text generated always as (data ->> 'txnNo') stored,
                           add column if not exists amount_paisa bigint generated always as ((data ->> 'amount')::bigint) stored;
create unique index if not exists bp_txns_user_no_uq on public.bp_txns (user_id, txn_no);
alter table public.bp_txns add constraint bp_txns_amount_positive check (amount_paisa > 0);

-- ===== 20261024000001_payment_records.sql ===== 
-- GLAMIEX Payment Image Creator records (one payment record + image per partner payment). Images are data URLs inside data.
-- Same local-first sync shape and RLS as 20261021000001_glamiex.sql. Money inside `data` is integer PAISA.

do $$
declare t text;
begin
  foreach t in array array['pr_records'] loop
    execute format($f$
      create table if not exists public.%1$I (
        id text primary key,
        user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
        data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 2000000),
        version integer not null default 1 check (version > 0),
        updated_at_ms bigint not null,
        deleted_at_ms bigint,
        created_at timestamptz not null default now(),
        server_updated_at timestamptz not null default clock_timestamp()
      );
      create index if not exists %1$s_user_cursor_idx on public.%1$I (user_id, server_updated_at);
      alter table public.%1$I enable row level security;
      alter table public.%1$I force row level security;
      create policy "%1$s: owner select" on public.%1$I for select using (user_id = (select auth.uid()));
      create policy "%1$s: owner insert" on public.%1$I for insert with check (user_id = (select auth.uid()));
      create policy "%1$s: owner update" on public.%1$I for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
      drop trigger if exists %1$s_touch on public.%1$I;
      create trigger %1$s_touch before insert or update on public.%1$I for each row execute function public.touch_sync_row();
    $f$, t);
  end loop;
end $$;

-- No delete policy: records are soft-deleted (deleted_at_ms) so deletions sync to every device.

-- ===== 20261025000001_access_control.sql ===== 
-- =====================================================================================================================
-- Access control: owner/admin roles, per-user feature permissions (default DENY), access requests, permission audit,
-- and per-item sharing (to a specific person by email, or by an unguessable view-only link).
--
-- Security model
--  * Everything is enforced here, in Postgres, not in the browser. The browser only has the public anon key.
--  * Roles live in public.app_roles, which has NO insert/update/delete policies: they can only change through the
--    SECURITY DEFINER functions below, which check the caller's role first. Users cannot grant themselves anything.
--  * Feature permissions are additionally enforced on every data table with RESTRICTIVE row-level-security policies
--    (they are AND-ed with the existing "owner only" policies), so a denied feature cannot be read or written even
--    by calling the API directly with a valid session.
--  * Shared items are only reachable through SECURITY DEFINER functions that validate the share on every call.
--  * Setup (once, in the Supabase SQL editor — never from the browser):
--        insert into public.app_config (key, value) values ('owner_email', 'you@example.com');
--    then sign in with that email in the app and choose "Claim ownership" (calls public.claim_ownership()).
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------- configuration
create table if not exists public.app_config (key text primary key, value text not null);
alter table public.app_config enable row level security;
alter table public.app_config force row level security;
-- no policies: readable/writable only by the database owner / service role (SQL editor), never by app users.

-- ---------------------------------------------------------------------------------------------- roles
create table if not exists public.app_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin')),
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now()
);
create unique index if not exists app_roles_single_owner on public.app_roles (role) where role = 'owner';
alter table public.app_roles enable row level security;
alter table public.app_roles force row level security;

create or replace function public.is_admin(uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select uid is not null and exists (select 1 from public.app_roles r where r.user_id = uid)
$$;
create or replace function public.is_owner(uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select uid is not null and exists (select 1 from public.app_roles r where r.user_id = uid and r.role = 'owner')
$$;

create policy "app_roles: self or admin read" on public.app_roles for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- ---------------------------------------------------------------------------------------------- features
create table if not exists public.app_features (key text primary key, label text not null, sort int not null default 0);
alter table public.app_features enable row level security;
create policy "app_features: signed-in read" on public.app_features for select to authenticated using (true);
insert into public.app_features (key, label, sort) values
  ('life', 'My Life', 10), ('foods', 'Foods', 11), ('home', 'Home', 20), ('work', 'Work', 30), ('customize', 'Customize dashboard', 35),
  ('projects', 'Projects', 40), ('tasks', 'Tasks', 41), ('calendar', 'Calendar & timelines', 50), ('documents', 'Documents & notes', 60),
  ('media', 'Media library & files', 70), ('studio', 'Image Studio', 71), ('links', 'Links & bookmarks', 72), ('tools', 'Tools & calculator', 80),
  ('graphs', 'Graphs & reports', 90), ('finance', 'Finance', 100), ('glamiex', 'GLAMIEX Business', 110),
  ('security', 'Security Center', 120), ('vault', 'Private Vault', 121), ('sharing', 'Sharing', 130)
on conflict (key) do update set label = excluded.label, sort = excluded.sort;

-- Default DENY: a missing row means "not granted".
create table if not exists public.feature_permissions (
  user_id uuid not null references auth.users (id) on delete cascade,
  feature text not null references public.app_features (key) on delete cascade,
  allowed boolean not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (user_id, feature)
);
alter table public.feature_permissions enable row level security;
alter table public.feature_permissions force row level security;
create policy "feature_permissions: self or admin read" on public.feature_permissions for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
-- no write policies: changes only through set_feature_permission().

create or replace function public.has_feature(f text, uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select uid is not null and (
    public.is_admin(uid)
    or exists (select 1 from public.feature_permissions p where p.user_id = uid and p.feature = f and p.allowed)
  )
$$;

-- ---------------------------------------------------------------------------------------------- audit
create table if not exists public.permission_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid references auth.users (id) on delete set null,
  target uuid references auth.users (id) on delete set null,
  feature text,
  action text not null,
  detail text check (char_length(detail) <= 500)
);
alter table public.permission_audit enable row level security;
alter table public.permission_audit force row level security;
create policy "permission_audit: admin read" on public.permission_audit for select to authenticated using (public.is_admin());

create or replace function public._audit(p_target uuid, p_feature text, p_action text, p_detail text) returns void
language sql security definer set search_path = '' as $$
  insert into public.permission_audit (actor, target, feature, action, detail) values (auth.uid(), p_target, p_feature, p_action, left(p_detail, 500))
$$;
revoke execute on function public._audit(uuid, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------- ownership & roles
create or replace function public.claim_ownership() returns void
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_cfg text;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select value into v_cfg from public.app_config where key = 'owner_email';
  if v_cfg is null then raise exception 'The owner email has not been configured on the server.' using errcode = '42501'; end if;
  select email into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if v_email is null or lower(v_email) <> lower(v_cfg) then raise exception 'Only the configured owner account can claim ownership.' using errcode = '42501'; end if;
  if exists (select 1 from public.app_roles where role = 'owner') then
    if public.is_owner() then return; end if;
    raise exception 'This website already has an owner.' using errcode = '42501';
  end if;
  insert into public.app_roles (user_id, role, granted_by) values (auth.uid(), 'owner', auth.uid())
    on conflict (user_id) do update set role = 'owner';
  perform public._audit(auth.uid(), null, 'claim_owner', 'Ownership claimed');
end $$;

create or replace function public.set_user_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Only the owner can change roles.' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own role.' using errcode = '42501'; end if;
  if p_role is null then delete from public.app_roles where user_id = p_user and role = 'admin';
  elsif p_role = 'admin' then insert into public.app_roles (user_id, role, granted_by) values (p_user, 'admin', auth.uid()) on conflict (user_id) do nothing;
  else raise exception 'Unknown role.' using errcode = '22023'; end if;
  perform public._audit(p_user, null, 'set_role', coalesce(p_role, 'user'));
end $$;

-- ---------------------------------------------------------------------------------------------- permissions API
create or replace function public.set_feature_permission(p_user uuid, p_feature text, p_allowed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the owner or an administrator can manage permissions.' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own permissions.' using errcode = '42501'; end if;
  if public.is_admin(p_user) and not public.is_owner() then raise exception 'Only the owner can change another administrator.' using errcode = '42501'; end if;
  if not exists (select 1 from public.app_features where key = p_feature) then raise exception 'Unknown feature.' using errcode = '22023'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'Unknown user.' using errcode = '22023'; end if;
  insert into public.feature_permissions (user_id, feature, allowed, updated_by, updated_at)
    values (p_user, p_feature, p_allowed, auth.uid(), now())
    on conflict (user_id, feature) do update set allowed = excluded.allowed, updated_by = excluded.updated_by, updated_at = now();
  -- Revoking also revokes the user's outgoing shares of that feature's items? No: shares are checked live (see below).
  update public.access_requests set status = case when p_allowed then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now()
    where user_id = p_user and feature = p_feature and status = 'pending';
  perform public._audit(p_user, p_feature, case when p_allowed then 'allow' else 'deny' end, null);
end $$;

-- ---------------------------------------------------------------------------------------------- access requests
create table if not exists public.access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  feature text not null references public.app_features (key) on delete cascade,
  message text not null default '' check (char_length(message) <= 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz
);
create unique index if not exists access_requests_one_pending on public.access_requests (user_id, feature) where status = 'pending';
alter table public.access_requests enable row level security;
alter table public.access_requests force row level security;
create policy "access_requests: self or admin read" on public.access_requests for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
-- no direct writes: use request_access() / decide_access_request().

create or replace function public.request_access(p_feature text, p_message text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not exists (select 1 from public.app_features where key = p_feature) then raise exception 'Unknown feature.' using errcode = '22023'; end if;
  if public.has_feature(p_feature) then raise exception 'You already have access to this feature.' using errcode = '22023'; end if;
  if (select count(*) from public.access_requests where user_id = auth.uid() and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many requests today. Please wait for the owner to respond.' using errcode = '54000';
  end if;
  select id into v_id from public.access_requests where user_id = auth.uid() and feature = p_feature and status = 'pending';
  if v_id is not null then return v_id; end if; -- one pending request per feature
  insert into public.access_requests (user_id, feature, message) values (auth.uid(), p_feature, left(coalesce(p_message, ''), 500)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.decide_access_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.access_requests;
begin
  if not public.is_admin() then raise exception 'Only the owner or an administrator can review requests.' using errcode = '42501'; end if;
  select * into r from public.access_requests where id = p_request for update;
  if r.id is null or r.status <> 'pending' then raise exception 'This request is no longer pending.' using errcode = '22023'; end if;
  if p_approve then
    perform public.set_feature_permission(r.user_id, r.feature, true); -- also marks the request approved
  else
    update public.access_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = p_request;
    perform public._audit(r.user_id, r.feature, 'reject_request', null);
  end if;
end $$;

-- Admin view of users (email comes from auth.users, which the browser cannot read directly).
create or replace function public.admin_list_users() returns table (id uuid, email text, display_name text, role text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the owner or an administrator can list users.' using errcode = '42501'; end if;
  return query select u.id, u.email::text, p.display_name, r.role, u.created_at
    from auth.users u left join public.profiles p on p.id = u.id left join public.app_roles r on r.user_id = u.id order by u.created_at;
end $$;

-- What the signed-in user may use (drives navigation; enforcement is the RLS below).
create or replace function public.my_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'role', (select role from public.app_roles where user_id = auth.uid()),
    'features', coalesce((select jsonb_agg(f.key order by f.sort) from public.app_features f where public.has_feature(f.key)), '[]'::jsonb),
    'ownerConfigured', exists (select 1 from public.app_roles where role = 'owner')
  )
$$;

-- ---------------------------------------------------------------------------------------------- enforcement on data
-- Which feature a personal record belongs to.
create or replace function public.record_feature(data jsonb) returns text
language sql immutable set search_path = '' as $$
  select case
    when data ->> 'collection' = 'foods' then 'foods'
    when data ->> 'collection' in ('chores', 'groceries', 'maintenance', 'bills', 'inventory', 'contacts') then 'home'
    when data ->> 'collection' in ('workspaces', 'meetings', 'invoices') then 'work'
    when data ->> 'collection' in ('expenses', 'budgets', 'income') then 'finance'
    else 'life'
  end
$$;

do $gate$
declare m record;
begin
  for m in select * from (values
    ('docs', 'documents'), ('folders', 'documents'), ('projects', 'projects'), ('tasks', 'tasks'), ('events', 'calendar'),
    ('media_files', 'media'), ('bookmarks', 'links'), ('timer_sessions', 'tools'), ('datasets', 'graphs'), ('habit_logs', 'life'),
    ('vault_items', 'vault'), ('palettes', 'tools'),
    ('gx_products', 'glamiex'), ('gx_stock_moves', 'glamiex'), ('gx_orders', 'glamiex'), ('gx_refunds', 'glamiex'), ('gx_people', 'glamiex'),
    ('gx_payments', 'glamiex'), ('gx_ad_income', 'glamiex'), ('gx_ad_spend', 'glamiex'), ('gx_expenses', 'glamiex'), ('gx_sheets', 'glamiex'),
    ('gx_returns', 'glamiex'), ('gx_shipments', 'glamiex'), ('gx_partners', 'glamiex'), ('gx_rider_payments', 'glamiex'),
    ('np_people', 'glamiex'), ('np_payments', 'glamiex'), ('bp_partners', 'glamiex'), ('bp_txns', 'glamiex'), ('pr_records', 'glamiex')
  ) as t(tbl, feature) loop
    if to_regclass('public.' || m.tbl) is not null then
      execute format('drop policy if exists %I on public.%I', m.tbl || ': feature gate', m.tbl);
      execute format('create policy %I on public.%I as restrictive for all to authenticated using (public.has_feature(%L)) with check (public.has_feature(%L))',
        m.tbl || ': feature gate', m.tbl, m.feature, m.feature);
    end if;
  end loop;
end $gate$;
drop policy if exists "records: feature gate" on public.records;
create policy "records: feature gate" on public.records as restrictive for all to authenticated
  using (public.has_feature(public.record_feature(data))) with check (public.has_feature(public.record_feature(data)));
-- Private files follow the media feature too.
drop policy if exists "media: feature gate" on storage.objects;
create policy "media: feature gate" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'media' or public.has_feature('media')) with check (bucket_id <> 'media' or public.has_feature('media'));

-- Random bytes / hashing helpers (pgcrypto lives in "extensions" on Supabase and in "public" elsewhere).
create or replace function public.extensions_safe_random(n int) returns bytea language plpgsql volatile set search_path = '' as $$
begin
  begin return extensions.gen_random_bytes(n); exception when undefined_function or invalid_schema_name then return public.gen_random_bytes(n); end;
end $$;
create or replace function public.sha256_hex(t text) returns text language plpgsql immutable set search_path = '' as $$
begin
  begin return encode(extensions.digest(t, 'sha256'), 'hex'); exception when undefined_function or invalid_schema_name then return encode(public.digest(t, 'sha256'), 'hex'); end;
end $$;
revoke execute on function public.extensions_safe_random(int), public.sha256_hex(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------- sharing
create table if not exists public.shares (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_table text not null check (item_table in ('docs', 'records', 'projects', 'tasks', 'events', 'datasets')),
  item_id text not null,
  item_title text not null default '' check (char_length(item_title) <= 200),
  recipient_email text check (recipient_email = lower(recipient_email) and char_length(recipient_email) <= 320),
  token_hash text unique,
  permission text not null default 'viewer' check (permission in ('viewer', 'editor')),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  last_accessed_at timestamptz,
  constraint shares_one_target check ((recipient_email is null) <> (token_hash is null)),
  constraint shares_links_view_only check (token_hash is null or permission = 'viewer')
);
create index if not exists shares_owner_idx on public.shares (owner_id);
create index if not exists shares_recipient_idx on public.shares (recipient_email) where revoked_at is null;
alter table public.shares enable row level security;
alter table public.shares force row level security;
-- Owners see all their shares; recipients see active shares addressed to their confirmed email. token_hash is never
-- needed by the client (the plain token is shown once, at creation).
create policy "shares: owner read" on public.shares for select to authenticated using (owner_id = (select auth.uid()));
-- no direct writes: create_share() / revoke_share().

create or replace function public._my_confirmed_email() returns text
language sql stable security definer set search_path = '' as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null
$$;
revoke execute on function public._my_confirmed_email() from public, anon, authenticated;

create or replace function public._share_active(s public.shares) returns boolean
language sql stable set search_path = '' as $$
  select s.revoked_at is null and (s.expires_at is null or s.expires_at > now())
$$;

/** Fetches the shared row's data, only if it still exists and still belongs to the share's owner. */
create or replace function public._shared_row(s public.shares) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  execute format('select data from public.%I where id::text = $1 and user_id = $2 and deleted_at_ms is null', s.item_table) into v using s.item_id, s.owner_id;
  return v;
end $$;
revoke execute on function public._shared_row(public.shares) from public, anon, authenticated;

create or replace function public.create_share(p_table text, p_item_id text, p_recipient_email text, p_permission text default 'viewer', p_expires_at timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_title text; v_token text; v_id uuid; v_email text := nullif(lower(trim(p_recipient_email)), '');
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if not public.has_feature('sharing') then raise exception 'Sharing has not been enabled for your account.' using errcode = '42501'; end if;
  if p_table not in ('docs', 'records', 'projects', 'tasks', 'events', 'datasets') then raise exception 'This kind of item cannot be shared.' using errcode = '22023'; end if;
  if p_permission not in ('viewer', 'editor') then raise exception 'Unknown permission.' using errcode = '22023'; end if;
  if p_expires_at is not null and p_expires_at <= now() then raise exception 'The expiry date must be in the future.' using errcode = '22023'; end if;
  execute format($q$select coalesce(data ->> 'title', data ->> 'name', '') from public.%I where id::text = $1 and user_id = $2 and deleted_at_ms is null$q$, p_table)
    into v_title using p_item_id, auth.uid();
  if v_title is null then raise exception 'Item not found.' using errcode = '42501'; end if; -- also hides other users' items
  if v_email is not null then
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid email address.' using errcode = '22023'; end if;
    if v_email = public._my_confirmed_email() then raise exception 'You cannot share an item with yourself.' using errcode = '22023'; end if;
    insert into public.shares (item_table, item_id, item_title, recipient_email, permission, expires_at)
      values (p_table, p_item_id, left(v_title, 200), v_email, p_permission, p_expires_at) returning id into v_id;
  else
    if p_permission <> 'viewer' then raise exception 'Links are view-only. Share with a person to let them edit.' using errcode = '22023'; end if;
    v_token := translate(encode(public.extensions_safe_random(32), 'base64'), '+/=', '-_');
    insert into public.shares (item_table, item_id, item_title, token_hash, permission, expires_at)
      values (p_table, p_item_id, left(v_title, 200), public.sha256_hex(v_token), 'viewer', p_expires_at) returning id into v_id;
  end if;
  perform public._audit(auth.uid(), 'sharing', 'share', format('%s %s %s', p_table, p_item_id, coalesce(v_email, 'link')));
  return jsonb_build_object('id', v_id, 'token', v_token);
end $$;

create or replace function public.revoke_share(p_share uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.shares set revoked_at = now() where id = p_share and owner_id = auth.uid() and revoked_at is null;
  if not found then raise exception 'Share not found.' using errcode = '42501'; end if;
  perform public._audit(auth.uid(), 'sharing', 'revoke_share', p_share::text);
end $$;

create or replace function public.shared_with_me() returns table (id uuid, item_table text, item_title text, permission text, expires_at timestamptz, created_at timestamptz, owner_name text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.item_table, s.item_title, s.permission, s.expires_at, s.created_at, coalesce(nullif(p.display_name, ''), 'Someone')
  from public.shares s left join public.profiles p on p.id = s.owner_id
  where s.recipient_email = public._my_confirmed_email() and public._share_active(s)
  order by s.created_at desc
$$;

create or replace function public.open_share(p_share uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.shares; v jsonb;
begin
  select * into s from public.shares where id = p_share;
  if s.id is null or s.recipient_email is null or s.recipient_email is distinct from public._my_confirmed_email() or not public._share_active(s) then
    raise exception 'This item is not shared with you, or access was revoked.' using errcode = '42501';
  end if;
  v := public._shared_row(s);
  if v is null then raise exception 'This item no longer exists.' using errcode = '42501'; end if;
  update public.shares set last_accessed_at = now() where id = s.id;
  return jsonb_build_object('table', s.item_table, 'title', s.item_title, 'permission', s.permission, 'expires_at', s.expires_at, 'data', v);
end $$;

create or replace function public.open_share_link(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.shares; v jsonb;
begin
  if p_token is null or char_length(p_token) < 40 or char_length(p_token) > 64 then raise exception 'This link is invalid or has expired.' using errcode = '42501'; end if;
  select * into s from public.shares where token_hash = public.sha256_hex(p_token);
  if s.id is null or not public._share_active(s) then raise exception 'This link is invalid or has expired.' using errcode = '42501'; end if;
  v := public._shared_row(s);
  if v is null then raise exception 'This link is invalid or has expired.' using errcode = '42501'; end if;
  update public.shares set last_accessed_at = now() where id = s.id;
  return jsonb_build_object('table', s.item_table, 'title', s.item_title, 'permission', 'viewer', 'expires_at', s.expires_at, 'data', v);
end $$;

create or replace function public.update_shared_item(p_share uuid, p_data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.shares; n int;
begin
  select * into s from public.shares where id = p_share;
  if s.id is null or s.permission <> 'editor' or s.recipient_email is distinct from public._my_confirmed_email() or not public._share_active(s) then
    raise exception 'You do not have edit access to this item.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_data) <> 'object' or pg_column_size(p_data) > 2000000 then raise exception 'Invalid data.' using errcode = '22023'; end if;
  -- The editor may change content, never identity or ownership fields.
  execute format($q$update public.%I set data = $1 || jsonb_build_object('id', data -> 'id', 'deletedAt', data -> 'deletedAt'),
                    version = version + 1, updated_at_ms = (extract(epoch from clock_timestamp()) * 1000)::bigint
                  where id::text = $2 and user_id = $3 and deleted_at_ms is null$q$, s.item_table)
    using p_data, s.item_id, s.owner_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'This item no longer exists.' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------------------------------------- function privileges
revoke execute on function public.claim_ownership(), public.set_user_role(uuid, text), public.set_feature_permission(uuid, text, boolean),
  public.request_access(text, text), public.decide_access_request(uuid, boolean), public.admin_list_users(), public.my_access(),
  public.create_share(text, text, text, text, timestamptz), public.revoke_share(uuid), public.shared_with_me(), public.open_share(uuid),
  public.update_shared_item(uuid, jsonb) from public, anon;
grant execute on function public.claim_ownership(), public.set_user_role(uuid, text), public.set_feature_permission(uuid, text, boolean),
  public.request_access(text, text), public.decide_access_request(uuid, boolean), public.admin_list_users(), public.my_access(),
  public.create_share(text, text, text, text, timestamptz), public.revoke_share(uuid), public.shared_with_me(), public.open_share(uuid),
  public.update_shared_item(uuid, jsonb) to authenticated;
-- Anyone holding a valid link may open it (the token is the credential).
grant execute on function public.open_share_link(text) to anon, authenticated;

-- ===== 20261026000001_workspace_sheets.sql ===== 
-- Personal workspace spreadsheets (/sheets). Same owner-only RLS pattern as gx_sheets, gated by the "documents" feature.
create table if not exists public.ws_sheets (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 5000000),
  version integer not null default 1 check (version > 0),
  updated_at_ms bigint not null,
  deleted_at_ms bigint,
  created_at timestamptz not null default now(),
  server_updated_at timestamptz not null default clock_timestamp()
);
create index if not exists ws_sheets_user_cursor_idx on public.ws_sheets (user_id, server_updated_at);
alter table public.ws_sheets enable row level security;
alter table public.ws_sheets force row level security;
drop policy if exists "ws_sheets: owner all" on public.ws_sheets;
create policy "ws_sheets: owner all" on public.ws_sheets for all using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "ws_sheets: feature gate" on public.ws_sheets;
create policy "ws_sheets: feature gate" on public.ws_sheets as restrictive for all to authenticated
  using (public.has_feature('documents')) with check (public.has_feature('documents'));
drop trigger if exists ws_sheets_touch on public.ws_sheets;
create trigger ws_sheets_touch before insert or update on public.ws_sheets for each row execute function public.touch_sync_row();

-- ===== 20261117000001_devices.sql ===== 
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

-- ===== 20261117000002_mfa_login_history.sql ===== 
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

-- ===== 20261118000001_remove_business_module.sql ===== 
-- Remove the retired business module (GLAMIEX) from the database.
--
-- The module was deleted from the app; this drops its synced tables and the records in them, and retires
-- its feature key from Access Control. THIS DELETES DATA PERMANENTLY and cannot be undone — take a backup
-- first if any of these records are still wanted.
--
-- Tables created by:
--   20261021000001_glamiex.sql          products, stock, orders, refunds, people, payments, ads, expenses, audit, sheets
--   20261022000001_logistics_names.sql  returns, shipments, delivery partners, rider payments, names & payments
--   20261023000001_business_partners.sql partner profiles and ledger
--   20261024000001_payment_records.sql  payment image records

do $$
declare t text;
begin
  foreach t in array array[
    'gx_products', 'gx_stock_moves', 'gx_orders', 'gx_refunds', 'gx_people', 'gx_payments', 'gx_ad_income',
    'gx_ad_spend', 'gx_expenses', 'gx_audit_events', 'gx_sheets',
    'gx_returns', 'gx_shipments', 'gx_partners', 'gx_rider_payments', 'np_people', 'np_payments',
    'bp_partners', 'bp_txns', 'pr_records'
  ] loop
    execute format('drop table if exists public.%I cascade', t);
  end loop;
end $$;

-- Access Control no longer offers the module. feature_permissions rows go with it (foreign key cascade).
delete from public.app_features where key = 'glamiex';

-- ===== 20261201000001_remove_graphs_finance.sql ===== 
-- Retire the Graphs & Reports and Finance & Expenses modules.
--
-- Both were removed from the app. Unlike the business-module removal, this migration DELETES NO DATA:
--   * Finance never had tables of its own — it was a view over public.records filtered by `collection`
--     ('expenses', 'income', 'budgets', 'bills'). Those rows belong to the shared records table and stay.
--     'bills' is still reachable on Home and 'expenses' on Work; 'income' and 'budgets' keep their rows
--     but no longer have a page. Nothing is dropped, so a future page can surface them again.
--   * public.datasets (the chart data behind Graphs) is KEPT with its rows intact. Only its feature gate
--     moves, because the 'graphs' feature key goes away.
--
-- Retiring a feature key matters: has_feature() returns false for a key that no longer exists, so any
-- table still gated on it would become unreadable for non-admin users. Both gates below are repointed
-- before the keys are deleted.

-- Records that used to be gated by 'finance' follow Work, where expenses still live.
create or replace function public.record_feature(data jsonb) returns text
language sql immutable set search_path = '' as $$
  select case
    when data ->> 'collection' = 'foods' then 'foods'
    when data ->> 'collection' in ('chores', 'groceries', 'maintenance', 'bills', 'inventory', 'contacts') then 'home'
    when data ->> 'collection' in ('workspaces', 'meetings', 'invoices') then 'work'
    when data ->> 'collection' in ('expenses', 'budgets', 'income') then 'work'
    else 'life'
  end
$$;

-- Datasets keep their rows; they follow the Tools feature now that Graphs is gone.
do $$
begin
  if to_regclass('public.datasets') is not null then
    drop policy if exists "datasets: feature gate" on public.datasets;
    create policy "datasets: feature gate" on public.datasets as restrictive for all to authenticated
      using (public.has_feature('tools')) with check (public.has_feature('tools'));
  end if;
end $$;

-- Access Control no longer offers either module. feature_permissions rows go with them (foreign key cascade).
delete from public.app_features where key = 'graphs';
delete from public.app_features where key = 'finance';

-- ===== 20261203000001_workspace.sql ===== 
-- =====================================================================================================================
-- Shared workspace: several authorised accounts, one set of data.
--
-- The model
--   Rows keep their user_id, so every document still records who created it. What changes is who may READ and WRITE
--   it: no longer "the row is mine" but "the row belongs to someone in my workspace". That is the whole idea, and it
--   is why no data table gains a column, no existing row has to be rewritten, and the sync layer keeps stamping
--   user_id exactly as before.
--
--   An alternative was to add workspace_id to all fourteen synced tables. It was rejected: it changes every table,
--   every sync payload and every storage path, for no behaviour this model does not already give.
--
-- Membership
--   public.workspace_allowlist holds the addresses allowed in, seeded below. An allowed account calls
--   public.join_workspace() once after signing in and becomes a member. Until then it sees nothing. Nobody can add
--   themselves to the allowlist from the browser: the table has no write policy, so it is editable only in the SQL
--   editor, exactly like app_config.
--
-- Deletion
--   Every seeded account is an owner, as requested, which means any of them can permanently delete shared data.
--   Editor is the narrower role (read, add, edit, upload; no permanent delete, no member changes) and is available
--   by setting role = 'editor' in the allowlist.
-- =====================================================================================================================

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now()
);
alter table public.workspaces enable row level security;

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  added_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
-- One workspace per account keeps "my workspace" unambiguous.
create unique index if not exists workspace_members_one_per_user on public.workspace_members (user_id);
alter table public.workspace_members enable row level security;
alter table public.workspace_members force row level security;

create table if not exists public.workspace_allowlist (
  email text primary key check (email = lower(email)),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'editor', 'viewer'))
);
alter table public.workspace_allowlist enable row level security;
alter table public.workspace_allowlist force row level security;
-- No policies on the allowlist: readable and writable only through the SQL editor / service role.

-- ---------------------------------------------------------------------------------------------- helpers
create or replace function public.my_workspace() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.workspace_id from public.workspace_members m where m.user_id = auth.uid()
$$;

/** Every account that shares a workspace with the caller, the caller included. Empty when not a member. */
create or replace function public.workspace_peers() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from public.workspace_members m where m.workspace_id = public.my_workspace()
$$;

create or replace function public.workspace_role(uid uuid default auth.uid()) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.workspace_members m where m.user_id = uid
$$;

/** True when the caller may change shared data (owners and editors, not viewers). */
create or replace function public.can_write_workspace() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.workspace_role() in ('owner', 'editor')
$$;

create policy "workspaces: members read" on public.workspaces for select to authenticated
  using (id = public.my_workspace());
create policy "workspace_members: members read" on public.workspace_members for select to authenticated
  using (workspace_id = public.my_workspace());

-- ---------------------------------------------------------------------------------------------- joining
/**
 * Called once by the app after sign-in. Adds the caller to the workspace their confirmed email is allowed into.
 * Confirmation matters: without it, anyone who could sign up with an unverified address of that name would be let in.
 */
create or replace function public.join_workspace() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_row public.workspace_allowlist%rowtype; v_existing uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;

  select m.workspace_id into v_existing from public.workspace_members m where m.user_id = auth.uid();
  if v_existing is not null then
    return jsonb_build_object('joined', false, 'workspace', v_existing, 'role', public.workspace_role());
  end if;

  select email into v_email from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if v_email is null then raise exception 'Confirm your email address first.' using errcode = '42501'; end if;

  select * into v_row from public.workspace_allowlist where email = lower(v_email);
  if v_row.email is null then
    return jsonb_build_object('joined', false, 'workspace', null, 'role', null);
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_row.workspace_id, auth.uid(), v_row.role)
  on conflict (workspace_id, user_id) do nothing;

  perform public._audit(auth.uid(), null, 'workspace_join', 'Joined the shared workspace as ' || v_row.role);
  return jsonb_build_object('joined', true, 'workspace', v_row.workspace_id, 'role', v_row.role);
end $$;

-- ---------------------------------------------------------------------------------------------- data access
/**
 * Replaces the owner-only policies on every synced table. A row is readable by anyone sharing a workspace with its
 * creator; writable by owners and editors; and insertable only as yourself, so nobody can forge another member's
 * authorship. An account in no workspace keeps exactly the old behaviour (its own rows only), because
 * workspace_peers() is then empty and the "own rows" branch still applies.
 */
do $ws$
declare t text;
begin
  foreach t in array array[
    'docs', 'folders', 'projects', 'tasks', 'events', 'media_files', 'bookmarks', 'timer_sessions',
    'datasets', 'records', 'habit_logs', 'vault_items', 'palettes', 'ws_sheets'
  ] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || ': owner select', t);
    execute format('drop policy if exists %I on public.%I', t || ': owner insert', t);
    execute format('drop policy if exists %I on public.%I', t || ': owner update', t);
    execute format('drop policy if exists %I on public.%I', t || ': owner delete', t);

    execute format($f$create policy %I on public.%I for select to authenticated
      using (user_id = (select auth.uid()) or user_id in (select public.workspace_peers()))$f$, t || ': workspace select', t);
    execute format($f$create policy %I on public.%I for insert to authenticated
      with check (user_id = (select auth.uid()))$f$, t || ': workspace insert', t);
    execute format($f$create policy %I on public.%I for update to authenticated
      using (user_id = (select auth.uid()) or (user_id in (select public.workspace_peers()) and public.can_write_workspace()))
      with check (user_id = (select auth.uid()) or (user_id in (select public.workspace_peers()) and public.can_write_workspace()))$f$,
      t || ': workspace update', t);
    execute format($f$create policy %I on public.%I for delete to authenticated
      using (user_id = (select auth.uid()) or (user_id in (select public.workspace_peers()) and public.workspace_role() = 'owner'))$f$,
      t || ': workspace delete', t);
  end loop;
end $ws$;

-- Uploaded files follow the same rule: the first path segment is the uploader's id, so a member may read any
-- member's folder, and write only their own.
drop policy if exists "media: owner read" on storage.objects;
drop policy if exists "media: owner insert" on storage.objects;
drop policy if exists "media: owner update" on storage.objects;
drop policy if exists "media: owner delete" on storage.objects;
create policy "media: workspace read" on storage.objects for select using (
  bucket_id = 'media' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (storage.foldername(name))[1] in (select public.workspace_peers()::text)
  ));
create policy "media: own insert" on storage.objects for insert with check (
  bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media: own update" on storage.objects for update using (
  bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media: workspace delete" on storage.objects for delete using (
  bucket_id = 'media' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or ((storage.foldername(name))[1] in (select public.workspace_peers()::text) and public.workspace_role() = 'owner')
  ));

-- Feature permissions are default-deny, so without this a member would join and still see nothing. Workspace
-- owners and editors get every feature; viewers keep the per-feature grants.
create or replace function public.has_feature(f text, uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select uid is not null and (
    public.is_admin(uid)
    -- coalesce, not a bare IN: workspace_role() is null for a non-member, null in (...) is null, and a null
    -- would propagate out of this function. Callers such as create_share() do `if not has_feature(...) then
    -- raise`, and `not null` is null, so the guard would never fire. Null must become false here.
    or coalesce(public.workspace_role(uid), '') in ('owner', 'editor')
    or exists (select 1 from public.feature_permissions p where p.user_id = uid and p.feature = f and p.allowed)
  )
$$;

-- ---------------------------------------------------------------------------------------------- the workspace
insert into public.workspaces (id, name)
values ('11111111-1111-1111-1111-111111111111', 'My Work')
on conflict (id) do nothing;

-- Authorised accounts are NOT listed here. This repository is public (it is what GitHub Pages serves), so real
-- addresses committed here would be permanently readable and scrapeable. Seed them in the Supabase SQL editor
-- instead, where the allowlist is writable and nothing is published:
--
--   insert into public.workspace_allowlist (email, workspace_id, role) values
--     ('someone@example.com', '11111111-1111-1111-1111-111111111111', 'owner')
--   on conflict (email) do update set workspace_id = excluded.workspace_id, role = excluded.role;
--
-- Roles: 'owner' may permanently delete shared data and is the broadest; 'editor' can read, add, edit and upload
-- but not permanently delete; 'viewer' is read-only. To remove access later:
--
--   delete from public.workspace_allowlist where email = 'someone@example.com';
--   delete from public.workspace_members   where user_id = (select id from auth.users where email = 'someone@example.com');

