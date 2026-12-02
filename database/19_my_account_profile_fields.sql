-- Add optional contact and job identity fields for each staff member's account page.
-- Check each field independently so an interrupted or manually partial upgrade can be resumed.
USE enmris;

SET @migration_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'app_users'
      AND column_name = 'phone_number'
  ),
  'SELECT 1',
  'ALTER TABLE app_users ADD COLUMN phone_number VARCHAR(32) NULL AFTER email'
);
PREPARE migration_statement FROM @migration_sql;
EXECUTE migration_statement;
DEALLOCATE PREPARE migration_statement;

SET @migration_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'app_users'
      AND column_name = 'job_title'
  ),
  'SELECT 1',
  'ALTER TABLE app_users ADD COLUMN job_title VARCHAR(120) NULL AFTER phone_number'
);
PREPARE migration_statement FROM @migration_sql;
EXECUTE migration_statement;
DEALLOCATE PREPARE migration_statement;

SET @migration_sql = IF(
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'app_users'
      AND column_name = 'department'
  ),
  'SELECT 1',
  'ALTER TABLE app_users ADD COLUMN department VARCHAR(120) NULL AFTER job_title'
);
PREPARE migration_statement FROM @migration_sql;
EXECUTE migration_statement;
DEALLOCATE PREPARE migration_statement;
