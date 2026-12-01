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
