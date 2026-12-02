const crypto = require('node:crypto');
const express = require('express');
const { getUtcConnection } = require('../config/connection');
const { requirePermission } = require('../middleware/authorization');
const { requireSameOrigin } = require('../middleware/csrf');
const { PERMISSION_CODES, ROLE_CODES } = require('../config/roles');
const {
  createLoginBucket,
  createRecoveryCodes,
  createTotpEnrollment,
  decodeKey,
  decryptTotpSecret,
  encryptTotpSecret,
  buildTotpUri,
  getTotpStep,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} = require('../services/auth');
const { writeAudit } = require('../services/audit');
const { validateEmailAddress } = require('../services/email-domain');
const { sendStaffSetupEmail } = require('../services/mailer');

const STAFF_ROLE_CODES = Object.freeze([
  ROLE_CODES.SENIOR_REGISTRAR,
  ROLE_CODES.PRODUCT_REGISTRATION,
  ROLE_CODES.ESTABLISHMENT_LICENSING,
  ROLE_CODES.IMPORT_EXPORT_CONTROLLED,
  ROLE_CODES.PHARMACOVIGILANCE,
  ROLE_CODES.CLINICAL_COMPLIANCE,
  ROLE_CODES.IT_ADMINISTRATOR,
]);
const SETUP_TOKEN_HOURS = 24;
const PASSWORD_MIN_LENGTH = 12;
const DELETE_STEP_UP_WINDOW_MINUTES = 15;
const DELETE_STEP_UP_MAX_FAILURES = 5;

function respondError(res, req, status, code, message) {
  return res.status(status).json({
    error: { code, message },
    requestId: req.requestId,
  });
}

function validSetupToken(token) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest();
}

async function createSetupToken(connection, user, requestId, actorId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const enrollment = createTotpEnrollment(user.name);
  await connection.execute(
    `UPDATE staff_account_setup_tokens
     SET used_at = UTC_TIMESTAMP(3)
     WHERE user_id = ? AND used_at IS NULL`,
    [user.id],
  );
  await connection.execute(
    `INSERT INTO staff_account_setup_tokens
       (id, user_id, token_hash, totp_secret_encrypted, expires_at)
     VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? HOUR))`,
    [
      crypto.randomUUID(),
      user.id,
      tokenHash(token),
      encryptTotpSecret(enrollment.secret, process.env.AUTH_ENCRYPTION_KEY),
      SETUP_TOKEN_HOURS,
    ],
  );
  await writeAudit(connection, {
    actorId,
    action: 'STAFF_SETUP_LINK_CREATED',
    entityName: 'app_users',
    recordId: user.id,
    afterValue: { roleCode: user.role_code, expiresInHours: SETUP_TOKEN_HOURS },
    requestId,
  });
  return { token, enrollment };
}

async function deliverSetupLink(database, user, setup, actorId, requestId) {
  let failureCode = null;
  try {
    await sendStaffSetupEmail({
      email: user.email,
      name: user.name,
      token: setup.token,
    });
  } catch (error) {
    failureCode = typeof error.code === 'string' ? error.code : 'SMTP_DELIVERY_FAILED';
  }

  const connection = await getUtcConnection(database);
  try {
    await connection.beginTransaction();
    await connection.execute(
      `UPDATE staff_account_setup_tokens
       SET delivery_status = ?, email_sent_at = ${failureCode ? 'NULL' : 'UTC_TIMESTAMP(3)'}
       WHERE token_hash = ? AND used_at IS NULL`,
      [failureCode ? 'FAILED' : 'SENT', tokenHash(setup.token)],
    );
    await writeAudit(connection, {
      actorId,
      action: failureCode ? 'STAFF_SETUP_EMAIL_FAILED' : 'STAFF_SETUP_EMAIL_SENT',
      entityName: 'app_users',
      recordId: user.id,
      afterValue: { roleCode: user.role_code, deliveryStatus: failureCode ? 'FAILED' : 'SENT' },
      reason: failureCode,
      requestId,
    });
    await connection.commit();
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
  return failureCode;
}

function createStaffAccountsRouter({ database, authenticate }) {
  const router = express.Router();
  const manageSystem = requirePermission(PERMISSION_CODES.MANAGE_SYSTEM);

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/', authenticate, manageSystem, async (req, res, next) => {
    let connection;
    try {
      connection = await getUtcConnection(database);
      const [users] = await connection.execute(
        `SELECT u.id, u.name, u.email, u.role_code AS roleCode,
                r.display_label AS roleLabel, u.active, u.mfa_enabled AS mfaEnabled,
                u.password_change_required AS passwordChangeRequired,
                u.created_at AS createdAt
         FROM app_users u
         JOIN roles r ON r.role_code = u.role_code
         WHERE u.role_code IN (${STAFF_ROLE_CODES.map(() => '?').join(', ')})
         ORDER BY u.name, u.email`,
        STAFF_ROLE_CODES,
      );
      return res.status(200).json({ data: users });
    } catch (error) {
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.post('/', authenticate, requireSameOrigin, manageSystem, async (req, res, next) => {
    const { name, email, roleCode } = req.body || {};
    const onboardingMethod = req.body?.onboardingMethod || 'EMAIL_SETUP';
    const temporaryPassword = req.body?.temporaryPassword;
    if (
      typeof name !== 'string' || !name.trim() || name.length > 160 ||
      typeof email !== 'string' || email.length > 254 ||
      !STAFF_ROLE_CODES.includes(roleCode) ||
      !['EMAIL_SETUP', 'TEMPORARY_PASSWORD'].includes(onboardingMethod) ||
      (
        onboardingMethod === 'TEMPORARY_PASSWORD' &&
        (typeof temporaryPassword !== 'string' || temporaryPassword.length < PASSWORD_MIN_LENGTH || temporaryPassword.length > 1024)
      )
    ) {
      return respondError(res, req, 400, 'INVALID_REQUEST', 'A valid name, email, staff role, onboarding method, and temporary password are required');
    }
    const emailResult = validateEmailAddress(email);
    if (!emailResult.valid) {
      return respondError(res, req, 400, 'EMAIL_NOT_ALLOWED', 'The email address is not allowed by the configured policy');
    }

    let connection;
    let user;
    let setup;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      const [roles] = await connection.execute(
        `SELECT role_code FROM roles WHERE role_code = ? AND active = TRUE FOR UPDATE`,
        [roleCode],
      );
      if (!roles[0]) {
        await connection.rollback();
        return respondError(res, req, 400, 'INVALID_ROLE', 'The selected staff role is unavailable');
      }
      if (roleCode !== ROLE_CODES.IT_ADMINISTRATOR) {
        const [assignedRoles] = await connection.execute(
          'SELECT id FROM app_users WHERE role_code = ? LIMIT 1 FOR UPDATE',
          [roleCode],
        );
        if (assignedRoles.length > 0) {
          await connection.rollback();
          return respondError(
            res,
            req,
            409,
            'STAFF_ROLE_ALREADY_ASSIGNED',
            "An account already uses this staff role. Change that account's role before assigning it to someone else",
          );
        }
      }

      user = {
        id: crypto.randomUUID(),
        name: name.trim(),
        email: emailResult.email,
        role_code: roleCode,
      };
      await connection.execute(
        `INSERT INTO app_users
           (id, name, email, password_hash, role_code, active, password_change_required)
         VALUES (?, ?, ?, ?, ?, TRUE, ?)`,
        [
          user.id,
          user.name,
          user.email,
          await hashPassword(
            onboardingMethod === 'TEMPORARY_PASSWORD'
              ? temporaryPassword
              : crypto.randomBytes(48).toString('base64url'),
          ),
          roleCode,
          onboardingMethod === 'TEMPORARY_PASSWORD',
        ],
      );
      if (onboardingMethod === 'EMAIL_SETUP') {
        setup = await createSetupToken(connection, user, req.requestId, req.user.id);
      } else {
        await writeAudit(connection, {
          actorId: req.user.id,
          action: 'STAFF_TEMPORARY_PASSWORD_CREATED',
          entityName: 'app_users',
          recordId: user.id,
          afterValue: { roleCode, passwordChangeRequired: true, mfaEnabled: false },
          requestId: req.requestId,
        });
      }
      await connection.commit();
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      if (error.code === 'ER_DUP_ENTRY') {
        return respondError(res, req, 409, 'EMAIL_ALREADY_EXISTS', 'An account already uses this email address');
      }
      return next(error);
    } finally {
      if (connection) connection.release();
    }

    if (onboardingMethod === 'TEMPORARY_PASSWORD') {
      return res.status(201).json({
        data: {
          id: user.id,
          onboardingMethod,
        },
      });
    }

    try {
      const failureCode = await deliverSetupLink(database, user, setup, req.user.id, req.requestId);
      if (failureCode) {
        return respondError(res, req, 502, 'SETUP_EMAIL_FAILED', 'The account was created, but the setup email could not be delivered. Use Reset credentials to email a new setup link.');
      }
      return res.status(201).json({ data: { id: user.id, deliveryStatus: 'SENT' } });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/:id', authenticate, requireSameOrigin, manageSystem, async (req, res, next) => {
    const { active, email, roleCode } = req.body || {};
    if (
      (active === undefined && email === undefined && roleCode === undefined) ||
      (active !== undefined && typeof active !== 'boolean') ||
      (email !== undefined && (typeof email !== 'string' || email.length > 254)) ||
      (roleCode !== undefined && !STAFF_ROLE_CODES.includes(roleCode))
    ) {
      return respondError(res, req, 400, 'INVALID_REQUEST', 'Provide a valid email, active status, or staff role');
    }
    const emailResult = email === undefined ? null : validateEmailAddress(email);
    if (emailResult && !emailResult.valid) {
      return respondError(res, req, 400, 'EMAIL_NOT_ALLOWED', 'The email address is not allowed by the configured policy');
    }
    if (req.params.id === req.user.id) {
      return respondError(res, req, 400, 'SELF_MODIFICATION_NOT_ALLOWED', 'Use a different IT Administrator to change your own account');
    }

    let connection;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      if (roleCode && roleCode !== ROLE_CODES.IT_ADMINISTRATOR) {
        await connection.execute(
          'SELECT role_code FROM roles WHERE role_code = ? FOR UPDATE',
          [roleCode],
        );
      }
      const [users] = await connection.execute(
        'SELECT id, email, role_code, active FROM app_users WHERE id = ? FOR UPDATE',
        [req.params.id],
      );
      const user = users[0];
      if (!user || !STAFF_ROLE_CODES.includes(user.role_code)) {
        await connection.rollback();
        return respondError(res, req, 404, 'STAFF_NOT_FOUND', 'Staff account was not found');
      }
      const nextRole = roleCode || user.role_code;
      const nextActive = typeof active === 'boolean' ? active : Boolean(user.active);
      const nextEmail = emailResult?.email || user.email;
      if (nextRole !== ROLE_CODES.IT_ADMINISTRATOR && user.role_code !== nextRole) {
        const [assignedRoles] = await connection.execute(
          'SELECT id FROM app_users WHERE role_code = ? AND id <> ? LIMIT 1 FOR UPDATE',
          [nextRole, user.id],
        );
        if (assignedRoles.length > 0) {
          await connection.rollback();
          return respondError(
            res,
            req,
            409,
            'STAFF_ROLE_ALREADY_ASSIGNED',
            "An account already uses this staff role. Change that account's role before assigning it to someone else",
          );
        }
      }
      if (
        user.role_code === ROLE_CODES.IT_ADMINISTRATOR &&
        user.active &&
        (nextRole !== ROLE_CODES.IT_ADMINISTRATOR || !nextActive)
      ) {
        const [admins] = await connection.execute(
          `SELECT id FROM app_users
           WHERE role_code = ? AND active = TRUE AND id <> ?
           FOR UPDATE`,
          [ROLE_CODES.IT_ADMINISTRATOR, user.id],
        );
        if (admins.length === 0) {
          await connection.rollback();
          return respondError(res, req, 409, 'LAST_IT_ADMINISTRATOR', 'At least one active IT Administrator must remain');
        }
      }

      await connection.execute(
        'UPDATE app_users SET email = ?, role_code = ?, active = ? WHERE id = ?',
        [nextEmail, nextRole, nextActive, user.id],
      );
      if (!nextActive || nextEmail !== user.email) {
        await connection.execute(
          'UPDATE app_sessions SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL',
          [user.id],
        );
        await connection.execute(
          `UPDATE staff_account_setup_tokens
           SET used_at = UTC_TIMESTAMP(3)
           WHERE user_id = ? AND used_at IS NULL`,
          [user.id],
        );
      }
      await writeAudit(connection, {
        actorId: req.user.id,
        action: 'STAFF_ACCOUNT_UPDATED',
        entityName: 'app_users',
        recordId: user.id,
        beforeValue: { email: user.email, roleCode: user.role_code, active: Boolean(user.active) },
        afterValue: { email: nextEmail, roleCode: nextRole, active: nextActive },
        requestId: req.requestId,
      });
      await connection.commit();
      return res.status(200).json({ data: { id: user.id, email: nextEmail, roleCode: nextRole, active: nextActive } });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      if (error.code === 'ER_DUP_ENTRY') {
        return respondError(res, req, 409, 'EMAIL_ALREADY_EXISTS', 'An account already uses this email address');
      }
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.delete('/:id', authenticate, requireSameOrigin, manageSystem, async (req, res, next) => {
    const { currentPassword, totpCode } = req.body || {};
    if (
      typeof currentPassword !== 'string' || currentPassword.length === 0 || currentPassword.length > 1024 ||
      typeof totpCode !== 'string' || !/^\d{6}$/.test(totpCode)
    ) {
      return respondError(res, req, 400, 'INVALID_REQUEST', 'Enter your current password and six-digit authenticator code');
    }
    if (req.params.id === req.user.id) {
      return respondError(res, req, 400, 'SELF_DELETION_NOT_ALLOWED', 'Use a different IT Administrator to delete this account');
    }

    let bucketHash;
    try {
      decodeKey(process.env.AUTH_ENCRYPTION_KEY, 'AUTH_ENCRYPTION_KEY');
      bucketHash = createLoginBucket(req.user.email, req.ip || 'unknown', process.env.AUTH_RATE_LIMIT_KEY);
    } catch (error) {
      console.error('Staff account deletion authentication configuration error:', error.message);
      return respondError(res, req, 503, 'AUTH_UNAVAILABLE', 'Account deletion authentication is not configured');
    }

    let connection;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      await connection.execute(
        `INSERT IGNORE INTO auth_login_attempts (bucket_hash, window_started_at, failure_count, locked_until)
         VALUES (?, UTC_TIMESTAMP(3), 0, NULL)`,
        [bucketHash],
      );
      const [attemptRows] = await connection.execute(
        `SELECT failure_count, locked_until,
                window_started_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? MINUTE) AS window_active
         FROM auth_login_attempts WHERE bucket_hash = ? FOR UPDATE`,
        [DELETE_STEP_UP_WINDOW_MINUTES, bucketHash],
      );
      const attempt = attemptRows[0] || { failure_count: 0, locked_until: null, window_active: 1 };
      if (attempt.locked_until && new Date(attempt.locked_until).getTime() > Date.now()) {
        await connection.commit();
        res.setHeader('Retry-After', String(DELETE_STEP_UP_WINDOW_MINUTES * 60));
        return respondError(res, req, 429, 'RATE_LIMITED', 'Too many verification attempts; try again later');
      }

      let failures = Number(attempt.failure_count) || 0;
      if (!Number(attempt.window_active)) {
        failures = 0;
        await connection.execute(
          `UPDATE auth_login_attempts
           SET window_started_at = UTC_TIMESTAMP(3), failure_count = 0, locked_until = NULL
           WHERE bucket_hash = ?`,
          [bucketHash],
        );
      }

      const userIds = [req.user.id, req.params.id].sort();
      const [users] = await connection.execute(
        `SELECT id, name, email, role_code, active, password_hash,
                totp_secret_encrypted, totp_last_used_step, mfa_enabled
         FROM app_users WHERE id IN (?, ?) ORDER BY id FOR UPDATE`,
        userIds,
      );
      const actor = users.find((user) => user.id === req.user.id);
      const target = users.find((user) => user.id === req.params.id);
      if (!actor || !actor.active) {
        await connection.rollback();
        return respondError(res, req, 401, 'UNAUTHORIZED', 'Authentication is required');
      }
      if (!target || !STAFF_ROLE_CODES.includes(target.role_code)) {
        await connection.rollback();
        return respondError(res, req, 404, 'STAFF_NOT_FOUND', 'Staff account was not found');
      }
      if (target.role_code === ROLE_CODES.IT_ADMINISTRATOR && target.active) {
        const [otherAdmins] = await connection.execute(
          `SELECT id FROM app_users
           WHERE role_code = ? AND active = TRUE AND id <> ?
           FOR UPDATE`,
          [ROLE_CODES.IT_ADMINISTRATOR, target.id],
        );
        if (otherAdmins.length === 0) {
          await connection.rollback();
          return respondError(res, req, 409, 'LAST_IT_ADMINISTRATOR', 'At least one active IT Administrator must remain');
        }
      }

      const passwordMatches = await verifyPassword(currentPassword, actor.password_hash);
      let codeStep = null;
      if (passwordMatches && actor.mfa_enabled && actor.totp_secret_encrypted) {
        const secret = decryptTotpSecret(actor.totp_secret_encrypted, process.env.AUTH_ENCRYPTION_KEY);
        codeStep = getTotpStep(secret, totpCode, 1);
      }
      const previousStep = actor.totp_last_used_step === null
        ? null
        : Number(actor.totp_last_used_step);
      if (!passwordMatches || codeStep === null || (previousStep !== null && codeStep <= previousStep)) {
        failures += 1;
        const locked = failures >= DELETE_STEP_UP_MAX_FAILURES;
        await connection.execute(
          `UPDATE auth_login_attempts
           SET failure_count = ?, locked_until = ${locked ? 'DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 15 MINUTE)' : 'NULL'}
           WHERE bucket_hash = ?`,
          [failures, bucketHash],
        );
        await connection.commit();
        if (locked) {
          res.setHeader('Retry-After', String(DELETE_STEP_UP_WINDOW_MINUTES * 60));
        }
        return respondError(
          res,
          req,
          locked ? 429 : 401,
          locked ? 'RATE_LIMITED' : 'STEP_UP_AUTHENTICATION_FAILED',
          locked
            ? 'Too many verification attempts; try again later'
            : 'The administrator password or authenticator code is incorrect',
          locked ? DELETE_STEP_UP_WINDOW_MINUTES * 60 : undefined,
        );
      }

      const [consumedCode] = await connection.execute(
        `UPDATE app_users SET totp_last_used_step = ?
         WHERE id = ? AND (totp_last_used_step IS NULL OR totp_last_used_step < ?)`,
        [codeStep, actor.id, codeStep],
      );
      if (consumedCode.affectedRows !== 1) {
        await connection.rollback();
        return respondError(res, req, 401, 'STEP_UP_AUTHENTICATION_FAILED', 'The authenticator code has already been used');
      }

      await connection.execute(
        `UPDATE auth_login_attempts SET failure_count = 0, locked_until = NULL
         WHERE bucket_hash = ?`,
        [bucketHash],
      );
      await connection.execute('DELETE FROM app_sessions WHERE user_id = ?', [target.id]);
      await connection.execute('DELETE FROM user_recovery_codes WHERE user_id = ?', [target.id]);
      await connection.execute('DELETE FROM staff_account_setup_tokens WHERE user_id = ?', [target.id]);
      await connection.execute('DELETE FROM app_user_permissions WHERE user_id = ?', [target.id]);
      await connection.execute('CALL purge_staff_account_audit_history(?)', [target.id]);
      await connection.execute(
        `UPDATE app_users
         SET name = 'Deleted staff account',
             email = ?,
             password_hash = ?,
             role_code = ?,
             active = FALSE,
             totp_secret_encrypted = NULL,
             totp_last_used_step = NULL,
             mfa_enrollment_token_hash = NULL,
             mfa_enrollment_expires_at = NULL,
             mfa_enrollment_secret_encrypted = NULL,
             mfa_enabled = FALSE,
             password_change_required = FALSE
         WHERE id = ?`,
        [
          `deleted+${target.id}@invalid.local`,
          await hashPassword(crypto.randomBytes(48).toString('base64url')),
          ROLE_CODES.SYSTEM,
          target.id,
        ],
      );
      await writeAudit(connection, {
        actorId: actor.id,
        action: 'STAFF_ACCOUNT_DELETED',
        entityName: 'app_users',
        recordId: target.id,
        beforeValue: { roleCode: target.role_code },
        afterValue: { accountDeleted: true, regulatoryRecordsRetained: true },
        requestId: req.requestId,
      });
      await connection.commit();
      return res.status(200).json({ data: { id: target.id, deleted: true } });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      if ([
        'ER_COLUMNACCESS_DENIED_ERROR',
        'ER_PROCACCESS_DENIED_ERROR',
        'ER_SPECIFIC_ACCESS_DENIED_ERROR',
        'ER_TABLEACCESS_DENIED_ERROR',
      ].includes(error.code)) {
        console.error(`Staff-account deletion database permission error (${req.requestId}, ${error.code}).`);
        return respondError(
          res,
          req,
          503,
          'STAFF_DELETION_DATABASE_GRANTS_REQUIRED',
          'The application database account lacks the permissions required for staff deletion. Apply the migration 21 grants documented in the README, then retry.',
        );
      }
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.post('/:id/reset-credentials', authenticate, requireSameOrigin, manageSystem, async (req, res, next) => {
    if (req.params.id === req.user.id) {
      return respondError(res, req, 400, 'SELF_RESET_NOT_ALLOWED', 'Use another IT Administrator to reset your credentials');
    }
    let connection;
    let user;
    let setup;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      const [users] = await connection.execute(
        `SELECT id, name, email, role_code FROM app_users
         WHERE id = ? AND active = TRUE FOR UPDATE`,
        [req.params.id],
      );
      user = users[0];
      if (!user || !STAFF_ROLE_CODES.includes(user.role_code)) {
        await connection.rollback();
        return respondError(res, req, 404, 'STAFF_NOT_FOUND', 'Active staff account was not found');
      }
      await connection.execute(
        `UPDATE app_users
         SET password_hash = ?, password_change_required = FALSE,
             mfa_enabled = FALSE, totp_secret_encrypted = NULL,
             totp_last_used_step = NULL, mfa_enrollment_token_hash = NULL,
             mfa_enrollment_expires_at = NULL, mfa_enrollment_secret_encrypted = NULL
         WHERE id = ?`,
        [await hashPassword(crypto.randomBytes(48).toString('base64url')), user.id],
      );
      await connection.execute(
        `UPDATE app_sessions SET revoked_at = UTC_TIMESTAMP(3)
         WHERE user_id = ? AND revoked_at IS NULL`,
        [user.id],
      );
      await connection.execute(
        'DELETE FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL',
        [user.id],
      );
      await writeAudit(connection, {
        actorId: req.user.id,
        action: 'STAFF_CREDENTIALS_RESET',
        entityName: 'app_users',
        recordId: user.id,
        afterValue: { roleCode: user.role_code, mfaEnabled: false, sessionsRevoked: true },
        requestId: req.requestId,
      });
      setup = await createSetupToken(connection, user, req.requestId, req.user.id);
      await connection.commit();
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      if (connection) connection.release();
    }

    try {
      const failureCode = await deliverSetupLink(database, user, setup, req.user.id, req.requestId);
      if (failureCode) {
        return respondError(res, req, 502, 'RESET_EMAIL_FAILED', 'Credentials were reset, but the setup email could not be delivered. Try Reset credentials again.');
      }
      return res.status(200).json({ data: { id: user.id, deliveryStatus: 'SENT' } });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/:id/temporary-password', authenticate, requireSameOrigin, manageSystem, async (req, res, next) => {
    if (req.params.id === req.user.id) {
      return respondError(res, req, 400, 'SELF_RESET_NOT_ALLOWED', 'Use another IT Administrator to issue your temporary password');
    }

    const temporaryPassword = crypto.randomBytes(24).toString('base64url');
    let connection;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      const [users] = await connection.execute(
        `SELECT id, name, role_code, mfa_enabled FROM app_users
         WHERE id = ? AND active = TRUE FOR UPDATE`,
        [req.params.id],
      );
      const user = users[0];
      if (!user || !STAFF_ROLE_CODES.includes(user.role_code)) {
        await connection.rollback();
        return respondError(res, req, 404, 'STAFF_NOT_FOUND', 'Active staff account was not found');
      }
      if (Number(user.mfa_enabled) !== 1) {
        await connection.rollback();
        return respondError(
          res,
          req,
          409,
          'STAFF_SETUP_PENDING',
          'Temporary password reissue is available only after the staff member completes setup',
        );
      }

      await connection.execute(
        `UPDATE app_users
         SET password_hash = ?, password_change_required = TRUE,
             mfa_enabled = FALSE, totp_secret_encrypted = NULL, totp_last_used_step = NULL,
             mfa_enrollment_token_hash = NULL, mfa_enrollment_expires_at = NULL,
             mfa_enrollment_secret_encrypted = NULL
         WHERE id = ? AND active = TRUE`,
        [await hashPassword(temporaryPassword), user.id],
      );
      await connection.execute(
        `UPDATE app_sessions SET revoked_at = UTC_TIMESTAMP(3)
         WHERE user_id = ? AND revoked_at IS NULL`,
        [user.id],
      );
      await connection.execute(
        'DELETE FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL',
        [user.id],
      );
      await connection.execute(
        `UPDATE staff_account_setup_tokens
         SET used_at = UTC_TIMESTAMP(3)
         WHERE user_id = ? AND used_at IS NULL`,
        [user.id],
      );
      await writeAudit(connection, {
        actorId: req.user.id,
        action: 'STAFF_TEMPORARY_PASSWORD_ISSUED',
        entityName: 'app_users',
        recordId: user.id,
        afterValue: { roleCode: user.role_code, passwordChangeRequired: true, mfaEnabled: false },
        requestId: req.requestId,
      });
      await connection.commit();
      return res.status(200).json({ data: { id: user.id, temporaryPassword } });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.post('/setup/inspect', async (req, res, next) => {
    const { token } = req.body || {};
    if (!validSetupToken(token)) {
      return respondError(res, req, 400, 'INVALID_SETUP_TOKEN', 'The setup link is invalid or expired');
    }
    let connection;
    try {
      connection = await getUtcConnection(database);
      const [rows] = await connection.execute(
        `SELECT t.totp_secret_encrypted, t.expires_at,
                u.id, u.name, u.email, u.role_code, r.display_label AS role_label
         FROM staff_account_setup_tokens t
         JOIN app_users u ON u.id = t.user_id
         JOIN roles r ON r.role_code = u.role_code
         WHERE t.token_hash = ? AND t.used_at IS NULL
           AND t.expires_at > UTC_TIMESTAMP(3) AND u.active = TRUE
         LIMIT 1`,
        [tokenHash(token)],
      );
      const setup = rows[0];
      if (!setup) {
        return respondError(res, req, 400, 'INVALID_SETUP_TOKEN', 'The setup link is invalid or expired');
      }
      const secret = decryptTotpSecret(setup.totp_secret_encrypted, process.env.AUTH_ENCRYPTION_KEY);
      return res.status(200).json({
        data: {
          id: setup.id,
          name: setup.name,
          email: setup.email,
          roleCode: setup.role_code,
          roleLabel: setup.role_label,
          expiresAt: setup.expires_at,
          totpSecret: secret,
          otpauthUri: buildTotpUri(secret, setup.name),
        },
      });
    } catch (error) {
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.post('/setup/complete', requireSameOrigin, async (req, res, next) => {
    const { token, password, totpCode } = req.body || {};
    if (
      !validSetupToken(token) ||
      typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH || password.length > 1024 ||
      typeof totpCode !== 'string' || !/^\d{6}$/.test(totpCode)
    ) {
      return respondError(res, req, 400, 'INVALID_REQUEST', 'A valid setup token, password, and authenticator code are required');
    }
    let connection;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT t.id AS setup_id, t.totp_secret_encrypted,
                u.id, u.name, u.role_code
         FROM staff_account_setup_tokens t
         JOIN app_users u ON u.id = t.user_id
         WHERE t.token_hash = ? AND t.used_at IS NULL
           AND t.expires_at > UTC_TIMESTAMP(3) AND u.active = TRUE
         LIMIT 1 FOR UPDATE`,
        [tokenHash(token)],
      );
      const setup = rows[0];
      if (!setup) {
        await connection.rollback();
        return respondError(res, req, 400, 'INVALID_SETUP_TOKEN', 'The setup link is invalid or expired');
      }
      const secret = decryptTotpSecret(setup.totp_secret_encrypted, process.env.AUTH_ENCRYPTION_KEY);
      const codeStep = getTotpStep(secret, totpCode, 0);
      if (codeStep === null) {
        await connection.rollback();
        return respondError(res, req, 400, 'INVALID_AUTHENTICATOR_CODE', 'The authenticator code is invalid');
      }
      const recoveryCodes = createRecoveryCodes();
      await connection.execute(
        `UPDATE app_users
         SET password_hash = ?, totp_secret_encrypted = ?, totp_last_used_step = ?,
             mfa_enabled = TRUE, password_change_required = FALSE,
             mfa_enrollment_secret_encrypted = NULL,
             mfa_enrollment_token_hash = NULL, mfa_enrollment_expires_at = NULL
         WHERE id = ?`,
        [
          await hashPassword(password),
          setup.totp_secret_encrypted,
          codeStep,
          setup.id,
        ],
      );
      await connection.execute(
        'UPDATE staff_account_setup_tokens SET used_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [setup.setup_id],
      );
      await connection.execute(
        `INSERT INTO user_recovery_codes (id, user_id, code_hash)
         VALUES ${recoveryCodes.map(() => '(?, ?, ?)').join(', ')}`,
        recoveryCodes.flatMap((code) => [crypto.randomUUID(), setup.id, hashSessionToken(code)]),
      );
      await writeAudit(connection, {
        actorId: setup.id,
        action: 'STAFF_ACCOUNT_SETUP_COMPLETED',
        entityName: 'app_users',
        recordId: setup.id,
        afterValue: { roleCode: setup.role_code, mfaEnabled: true },
        requestId: req.requestId,
      });
      await connection.commit();
      return res.status(200).json({ data: { message: 'Account setup completed', recoveryCodes } });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  return router;
}

module.exports = { createStaffAccountsRouter };
