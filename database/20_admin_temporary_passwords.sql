-- Track accounts that must replace an administrator-issued temporary password.
USE enmris;

SET @migration_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'app_users'
      AND column_name = 'password_change_required'
  ),
  'SELECT 1',
  'ALTER TABLE app_users ADD COLUMN password_change_required BOOLEAN NOT NULL DEFAULT FALSE AFTER password_hash'
);
PREPARE migration_statement FROM @migration_sql;
EXECUTE migration_statement;
DEALLOCATE PREPARE migration_statement;
