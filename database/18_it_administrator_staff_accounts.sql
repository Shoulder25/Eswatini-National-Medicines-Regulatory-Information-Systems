-- Apply after 17_pharmacovigilance_workflow.sql.
-- IT Administrators manage staff directly; Board approval workflows are no longer active.
USE enmris;

CREATE TABLE IF NOT EXISTS staff_account_setup_tokens (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  token_hash BINARY(32) NOT NULL,
  totp_secret_encrypted VARBINARY(512) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  used_at DATETIME(3) NULL,
  delivery_status ENUM('NOT_SENT', 'SENT', 'FAILED') NOT NULL DEFAULT 'NOT_SENT',
  email_sent_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_staff_setup_token_hash (token_hash),
  KEY ix_staff_setup_user_expiry (user_id, expires_at),
  CONSTRAINT fk_staff_setup_user FOREIGN KEY (user_id)
    REFERENCES app_users (id) ON DELETE RESTRICT
) ENGINE=InnoDB;

DELIMITER //

DROP PROCEDURE IF EXISTS migrate_legacy_staff_roles //

CREATE PROCEDURE migrate_legacy_staff_roles()
BEGIN
  DECLARE position_column_count INT DEFAULT 0;
  DECLARE functional_column_count INT DEFAULT 0;
  DECLARE constraint_count INT DEFAULT 0;
  DECLARE index_count INT DEFAULT 0;

  SELECT COUNT(*) INTO position_column_count
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_users'
    AND COLUMN_NAME = 'officer_position';

  SELECT COUNT(*) INTO functional_column_count
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_users'
    AND COLUMN_NAME = 'functional_role_code';

  IF position_column_count = 1 AND functional_column_count = 1 THEN
    -- Existing Admin/Test Admin accounts become IT Administrators. Staff with
    -- recognized functional roles are assigned those roles directly.
    UPDATE app_users
    SET role_code = 'IT_ADMINISTRATOR',
        officer_position = NULL,
        functional_role_code = NULL
    WHERE role_code IN ('ADMIN', 'ADMIN_TESTER', 'HEAD_OF_IT');

    UPDATE app_users
    SET active = FALSE
    WHERE role_code IN ('BOARD_CHAIR', 'BOARD_VICE_CHAIR');

    UPDATE app_users
    SET active = FALSE
    WHERE role_code = 'OFFICER'
      AND officer_position IN ('BOARD_CHAIR', 'BOARD_VICE_CHAIR')
      AND (
        functional_role_code IS NULL
        OR functional_role_code NOT IN (
          'SENIOR_REGISTRAR', 'PRODUCT_REGISTRATION', 'ESTABLISHMENT_LICENSING',
          'IMPORT_EXPORT_CONTROLLED', 'PHARMACOVIGILANCE', 'CLINICAL_COMPLIANCE',
          'IT_ADMINISTRATOR'
        )
      );

    UPDATE app_users
    SET role_code = functional_role_code,
        officer_position = NULL,
        functional_role_code = NULL
    WHERE role_code = 'OFFICER'
      AND functional_role_code IN (
        'SENIOR_REGISTRAR', 'PRODUCT_REGISTRATION', 'ESTABLISHMENT_LICENSING',
        'IMPORT_EXPORT_CONTROLLED', 'PHARMACOVIGILANCE', 'CLINICAL_COMPLIANCE',
        'IT_ADMINISTRATOR'
      );

    UPDATE app_users
    SET role_code = officer_position,
        officer_position = NULL,
        functional_role_code = NULL
    WHERE role_code = 'OFFICER'
      AND officer_position IN (
        'SENIOR_REGISTRAR', 'PRODUCT_REGISTRATION', 'ESTABLISHMENT_LICENSING',
        'IMPORT_EXPORT_CONTROLLED', 'PHARMACOVIGILANCE', 'CLINICAL_COMPLIANCE',
        'IT_ADMINISTRATOR'
      );
  ELSE
    -- The clean fresh-install schema has no legacy role columns.
    UPDATE app_users
    SET role_code = 'IT_ADMINISTRATOR'
    WHERE role_code IN ('ADMIN', 'ADMIN_TESTER', 'HEAD_OF_IT');

    UPDATE app_users
    SET active = FALSE
    WHERE role_code IN ('BOARD_CHAIR', 'BOARD_VICE_CHAIR', 'OFFICER');
  END IF;

  UPDATE app_users SET active = FALSE WHERE role_code = 'OFFICER';

  SELECT COUNT(*) INTO constraint_count
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_users'
    AND CONSTRAINT_NAME = 'fk_app_users_officer_position';
  IF constraint_count > 0 THEN
    ALTER TABLE app_users DROP FOREIGN KEY fk_app_users_officer_position;
  END IF;

  SELECT COUNT(*) INTO constraint_count
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_users'
    AND CONSTRAINT_NAME = 'fk_app_users_functional_role';
  IF constraint_count > 0 THEN
    ALTER TABLE app_users DROP FOREIGN KEY fk_app_users_functional_role;
  END IF;

  SELECT COUNT(*) INTO constraint_count
  FROM information_schema.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_users'
    AND CONSTRAINT_NAME = 'chk_app_users_officer_position';
  IF constraint_count > 0 THEN
    ALTER TABLE app_users DROP CHECK chk_app_users_officer_position;
  END IF;

  SELECT COUNT(*) INTO index_count
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_users'
    AND INDEX_NAME = 'uq_app_users_officer_position';
  IF index_count > 0 THEN
    ALTER TABLE app_users DROP INDEX uq_app_users_officer_position;
  END IF;

  IF position_column_count > 0 THEN
    ALTER TABLE app_users DROP COLUMN officer_position;
  END IF;
  IF functional_column_count > 0 THEN
    ALTER TABLE app_users DROP COLUMN functional_role_code;
  END IF;
END //

CALL migrate_legacy_staff_roles() //
DROP PROCEDURE migrate_legacy_staff_roles //

DELIMITER ;

DROP TABLE IF EXISTS account_recovery_approvals;
DROP TABLE IF EXISTS account_recovery_requests;
DROP TABLE IF EXISTS admin_invitations;
DROP TABLE IF EXISTS officer_replacement_requests;

UPDATE app_sessions
SET revoked_at = UTC_TIMESTAMP(3)
WHERE revoked_at IS NULL;

DELETE FROM app_user_permissions
WHERE permission_code IN (
  'invite_admin', 'start_replacement', 'approve_admin_replacement',
  'approve_replacement'
);

UPDATE roles
SET active = role_code IN (
  'SENIOR_REGISTRAR', 'PRODUCT_REGISTRATION', 'ESTABLISHMENT_LICENSING',
  'IMPORT_EXPORT_CONTROLLED', 'PHARMACOVIGILANCE', 'CLINICAL_COMPLIANCE',
  'IT_ADMINISTRATOR', 'SYSTEM', 'CLIENT'
),
is_position = FALSE
WHERE role_code IN (
  'ADMIN', 'ADMIN_TESTER', 'OFFICER', 'HEAD_OF_IT', 'BOARD_CHAIR',
  'BOARD_VICE_CHAIR', 'SENIOR_REGISTRAR', 'PRODUCT_REGISTRATION',
  'ESTABLISHMENT_LICENSING', 'IMPORT_EXPORT_CONTROLLED',
  'PHARMACOVIGILANCE', 'CLINICAL_COMPLIANCE', 'IT_ADMINISTRATOR'
);

DELETE FROM role_permissions
WHERE role_code NOT IN (
  'SENIOR_REGISTRAR', 'PRODUCT_REGISTRATION', 'ESTABLISHMENT_LICENSING',
  'IMPORT_EXPORT_CONTROLLED', 'PHARMACOVIGILANCE', 'CLINICAL_COMPLIANCE',
  'IT_ADMINISTRATOR', 'SYSTEM', 'CLIENT'
);

DELETE FROM role_permissions WHERE permission_code IN (
  'invite_admin', 'start_replacement', 'approve_admin_replacement',
  'approve_replacement'
);

UPDATE roles SET display_label = 'IT Administrator', is_position = FALSE
WHERE role_code = 'IT_ADMINISTRATOR';

