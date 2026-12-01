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
