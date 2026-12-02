DROP PROCEDURE IF EXISTS purge_staff_account_audit_history;

DELIMITER //

CREATE PROCEDURE purge_staff_account_audit_history(IN p_user_id CHAR(36))
SQL SECURITY DEFINER
BEGIN
  DELETE FROM audit_log
  WHERE actor_id = p_user_id
     OR (entity_name = 'app_users' AND record_id = p_user_id);
END //

DELIMITER ;
