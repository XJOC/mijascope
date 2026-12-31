-- A read-only account for MijaScope that sees only what the Snipe-IT dashboard reads.
-- Change the password first. It assumes the Snipe-IT database is called snipeit.
CREATE USER 'mijascope'@'%' IDENTIFIED BY 'change-this-password';
GRANT SELECT (id, asset_tag, name, model_id, status_id, assigned_to, purchase_date, purchase_cost, warranty_months,
  next_audit_date, location_id, company_id, archived, deleted_at) ON snipeit.assets TO 'mijascope'@'%';
GRANT SELECT (id, name, deployable, pending, archived, deleted_at) ON snipeit.status_labels TO 'mijascope'@'%';
GRANT SELECT (id, name, category_id) ON snipeit.models TO 'mijascope'@'%';
GRANT SELECT (id, name) ON snipeit.categories TO 'mijascope'@'%';
GRANT SELECT (id, name, currency) ON snipeit.locations TO 'mijascope'@'%';
GRANT SELECT (id, name) ON snipeit.companies TO 'mijascope'@'%';
GRANT SELECT (id, default_currency) ON snipeit.settings TO 'mijascope'@'%';
GRANT SELECT (id, name, seats, company_id, expiration_date, termination_date, deleted_at) ON snipeit.licenses TO 'mijascope'@'%';
GRANT SELECT (license_id, assigned_to, asset_id, unreassignable_seat, deleted_at) ON snipeit.license_seats TO 'mijascope'@'%';
GRANT SELECT (item_id, item_type, action_type, action_date, deleted_at) ON snipeit.action_logs TO 'mijascope'@'%';
