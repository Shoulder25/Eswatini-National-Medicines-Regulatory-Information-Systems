const crypto = require('node:crypto');
const express = require('express');
const { getUtcConnection } = require('../config/connection');
const { requirePermission } = require('../middleware/authorization');
const { requireSameOrigin } = require('../middleware/csrf');
const { PERMISSION_CODES, ROLE_CODES } = require('../config/roles');
const {
  createRecoveryCodes,
  createTotpEnrollment,
  decryptTotpSecret,
  encryptTotpSecret,
  buildTotpUri,
  getTotpStep,
  hashPassword,
  hashSessionToken,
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
        `SELECT role_code FROM roles WHERE role_code = ? AND active = TRUE`,
        [roleCode],
      );
      if (!roles[0]) {
        await connection.rollback();
        return respondError(res, req, 400, 'INVALID_ROLE', 'The selected staff role is unavailable');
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
