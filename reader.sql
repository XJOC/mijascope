-- A read-only account for MijaScope that sees only what the GLPI dashboard reads.
-- Run it as the database's root user. Change the password first.
-- It assumes the GLPI database is called glpi.
CREATE USER 'mijascope'@'%' IDENTIFIED BY 'change-this-password';
GRANT SELECT (id, entities_id, name, `date`, solvedate, time_to_resolve, status, priority, itilcategories_id, is_deleted)
  ON glpi.glpi_tickets TO 'mijascope'@'%';
GRANT SELECT (tickets_id, users_id, type) ON glpi.glpi_tickets_users TO 'mijascope'@'%';
GRANT SELECT (tickets_id, type) ON glpi.glpi_groups_tickets TO 'mijascope'@'%';
GRANT SELECT (id, name, realname, firstname) ON glpi.glpi_users TO 'mijascope'@'%';
GRANT SELECT (id, completename) ON glpi.glpi_itilcategories TO 'mijascope'@'%';
GRANT SELECT (id, name, completename) ON glpi.glpi_entities TO 'mijascope'@'%';
