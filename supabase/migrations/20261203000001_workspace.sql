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
