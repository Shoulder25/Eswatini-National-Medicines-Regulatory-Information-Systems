const crypto = require('node:crypto');
const express = require('express');
const { getUtcConnection } = require('../config/connection');
const { originIsAllowed } = require('../middleware/csrf');
const { writeAudit } = require('../services/audit');
const { getEffectivePermissions } = require('../services/permissions');
const {
  createLoginBucket,
  createRecoveryCodes,
  createTotpEnrollment,
  decodeKey,
  decryptTotpSecret,
  encryptTotpSecret,
  getTotpStep,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} = require('../services/auth');

const PASSWORD_MIN_LENGTH = 12;
const LOGIN_WINDOW_MINUTES = 15;
const MAX_LOGIN_FAILURES = 5;
const MFA_ENROLLMENT_TIMEOUT_MINUTES = 10;

function errorResponse(res, req, status, code, message, retryAfter) {
  if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
  return res.status(status).json({
    error: { code, message },
    requestId: req.requestId,
  });
}

function isValidText(value, maxLength, { required = false } = {}) {
  return typeof value === 'string' &&
    value.length <= maxLength &&
    (!required || Boolean(value.trim())) &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function normalizeProfile(body) {
  const allowedFields = new Set(['name', 'phoneNumber', 'jobTitle', 'department']);
  if (
    !body || typeof body !== 'object' || Array.isArray(body) ||
    Object.keys(body).some((key) => !allowedFields.has(key)) ||
    !isValidText(body.name, 160, { required: true }) ||
    !isValidText(body.phoneNumber, 32) ||
    !isValidText(body.jobTitle, 120) ||
    !isValidText(body.department, 120) ||
    (body.phoneNumber && !/^[+0-9().\-\s]+$/.test(body.phoneNumber))
  ) {
    return null;
  }

  return {
    name: body.name.trim(),
    phoneNumber: body.phoneNumber.trim(),
    jobTitle: body.jobTitle.trim(),
    department: body.department.trim(),
  };
}

async function loadProfile(connection, userId) {
  const [rows] = await connection.execute(
    `SELECT u.id, u.name, u.email, u.phone_number AS phoneNumber,
            u.job_title AS jobTitle, u.department,
            u.role_code AS roleCode, r.display_label AS roleLabel,
            u.mfa_enabled AS mfaEnabled
     FROM app_users u
     JOIN roles r ON r.role_code = u.role_code AND r.active = TRUE
     WHERE u.id = ? AND u.active = TRUE`,
    [userId],
  );
  const account = rows[0];
  if (!account) return null;
  const permissions = await getEffectivePermissions(connection, {
    userId: account.id,
    roleCode: account.roleCode,
  });

  return {
    ...account,
    mfaEnabled: Boolean(account.mfaEnabled),
    permissions,
  };
}

async function loadAttemptState(connection, req) {
  const bucketHash = createLoginBucket(
    req.user.email,
    req.ip || 'unknown',
    process.env.AUTH_RATE_LIMIT_KEY,
  );
  await connection.execute(
    `INSERT IGNORE INTO auth_login_attempts
       (bucket_hash, window_started_at, failure_count, locked_until)
     VALUES (?, UTC_TIMESTAMP(3), 0, NULL)`,
    [bucketHash],
  );
  const [rows] = await connection.execute(
    `SELECT failure_count, locked_until,
            window_started_at > DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? MINUTE) AS window_active
     FROM auth_login_attempts WHERE bucket_hash = ? FOR UPDATE`,
    [LOGIN_WINDOW_MINUTES, bucketHash],
  );
  const attempt = rows[0] || { failure_count: 0, locked_until: null, window_active: 1 };
  if (!Number(attempt.window_active)) {
    await connection.execute(
      `UPDATE auth_login_attempts
       SET window_started_at = UTC_TIMESTAMP(3), failure_count = 0, locked_until = NULL
       WHERE bucket_hash = ?`,
      [bucketHash],
    );
    return { bucketHash, failureCount: 0, lockedUntil: null };
  }
  return {
    bucketHash,
    failureCount: Number(attempt.failure_count) || 0,
    lockedUntil: attempt.locked_until,
  };
}

function getRetryAfter(attempt) {
  if (!attempt.lockedUntil) return 0;
  return Math.max(1, Math.ceil((new Date(attempt.lockedUntil).getTime() - Date.now()) / 1000));
}

async function recordAttemptFailure(connection, attempt) {
  const failureCount = attempt.failureCount + 1;
  const locked = failureCount >= MAX_LOGIN_FAILURES;
  await connection.execute(
    `UPDATE auth_login_attempts
     SET failure_count = ?,
         locked_until = ${locked ? 'DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 15 MINUTE)' : 'NULL'}
     WHERE bucket_hash = ?`,
    [failureCount, attempt.bucketHash],
  );
  return {
    bucketHash: attempt.bucketHash,
    failureCount,
    lockedUntil: locked ? new Date(Date.now() + LOGIN_WINDOW_MINUTES * 60_000) : null,
  };
}

async function clearAttemptFailures(connection, attempt) {
  await connection.execute(
    'UPDATE auth_login_attempts SET failure_count = 0, locked_until = NULL WHERE bucket_hash = ?',
    [attempt.bucketHash],
  );
}

function hasLockedAttempt(attempt) {
  return attempt.lockedUntil && new Date(attempt.lockedUntil).getTime() > Date.now();
}

function rateLimitConfigurationError(res, req, error) {
  console.error('Account security configuration error:', error.message);
  return errorResponse(res, req, 503, 'AUTH_UNAVAILABLE', 'Authentication is not configured');
}

function createMyAccountRouter({ database, authenticate }) {
  const router = express.Router();

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/profile', authenticate, async (req, res, next) => {
    let connection;
    try {
      connection = await getUtcConnection(database);
      const profile = await loadProfile(connection, req.user.id);
      if (!profile) return errorResponse(res, req, 404, 'ACCOUNT_NOT_FOUND', 'Account is unavailable');
      return res.status(200).json({ data: profile });
    } catch (error) {
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.put('/profile', authenticate, async (req, res, next) => {
    if (!originIsAllowed(req)) {
      return errorResponse(res, req, 403, 'CSRF_REJECTED', 'Request origin is not allowed');
    }
    const profile = normalizeProfile(req.body);
    if (!profile) {
      return errorResponse(res, req, 400, 'INVALID_REQUEST', 'Enter a valid name, phone number, job title, and department');
    }

    let connection;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT name, phone_number AS phoneNumber, job_title AS jobTitle, department
         FROM app_users WHERE id = ? AND active = TRUE LIMIT 1 FOR UPDATE`,
        [req.user.id],
      );
      const before = rows[0];
      if (!before) {
        await connection.rollback();
        return errorResponse(res, req, 404, 'ACCOUNT_NOT_FOUND', 'Account is unavailable');
      }

      await connection.execute(
        `UPDATE app_users SET name = ?, phone_number = ?, job_title = ?, department = ?
         WHERE id = ? AND active = TRUE`,
        [profile.name, profile.phoneNumber || null, profile.jobTitle || null, profile.department || null, req.user.id],
      );
      await writeAudit(connection, {
        actorId: req.user.id,
        action: 'PROFILE_UPDATED',
        entityName: 'app_users',
        recordId: req.user.id,
        beforeValue: {
          name: before.name,
          phoneNumber: before.phoneNumber,
          jobTitle: before.jobTitle,
          department: before.department,
        },
        afterValue: profile,
        requestId: req.requestId,
      });
      await connection.commit();
      const updatedProfile = await loadProfile(connection, req.user.id);
      return res.status(200).json({ data: updatedProfile });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.post('/password', authenticate, async (req, res, next) => {
    if (!originIsAllowed(req)) {
      return errorResponse(res, req, 403, 'CSRF_REJECTED', 'Request origin is not allowed');
    }
    const { currentPassword, newPassword, totpCode } = req.body || {};
    if (
      typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 1024 ||
      typeof newPassword !== 'string' || newPassword.length < PASSWORD_MIN_LENGTH || newPassword.length > 1024 ||
      typeof totpCode !== 'string' || !/^\d{6}$/.test(totpCode)
    ) {
      return errorResponse(res, req, 400, 'INVALID_REQUEST', `Current password, authenticator code, and a new password of at least ${PASSWORD_MIN_LENGTH} characters are required`);
    }
    try {
      decodeKey(process.env.AUTH_ENCRYPTION_KEY, 'AUTH_ENCRYPTION_KEY');
      decodeKey(process.env.AUTH_RATE_LIMIT_KEY, 'AUTH_RATE_LIMIT_KEY');
    } catch (error) {
      return rateLimitConfigurationError(res, req, error);
    }

    let connection;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      const attempt = await loadAttemptState(connection, req);
      if (hasLockedAttempt(attempt)) {
        await connection.commit();
        return errorResponse(res, req, 429, 'RATE_LIMITED', 'Too many verification attempts; try again later', getRetryAfter(attempt));
      }

      const [rows] = await connection.execute(
        `SELECT password_hash, mfa_enabled, totp_secret_encrypted, totp_last_used_step
         FROM app_users WHERE id = ? AND active = TRUE LIMIT 1 FOR UPDATE`,
        [req.user.id],
      );
      const account = rows[0];
      const passwordMatches = account && await verifyPassword(currentPassword, account.password_hash);
      if (!passwordMatches) {
        const failedAttempt = await recordAttemptFailure(connection, attempt);
        await writeAudit(connection, {
          actorId: req.user.id,
          action: 'PASSWORD_CHANGE_FAILED',
          entityName: 'app_users',
          recordId: req.user.id,
          requestId: req.requestId,
        });
        await connection.commit();
        return errorResponse(
          res,
          req,
          failedAttempt.lockedUntil ? 429 : 401,
          failedAttempt.lockedUntil ? 'RATE_LIMITED' : 'INVALID_CURRENT_PASSWORD',
          failedAttempt.lockedUntil ? 'Too many verification attempts; try again later' : 'Current password is incorrect',
          failedAttempt.lockedUntil ? LOGIN_WINDOW_MINUTES * 60 : undefined,
        );
      }

      if (Number(account.mfa_enabled) !== 1 || !account.totp_secret_encrypted) {
        await connection.commit();
        return errorResponse(
          res,
          req,
          403,
          'MFA_ENROLLMENT_REQUIRED',
          'Complete authenticator setup during sign-in before changing your password',
        );
      }

      if (await verifyPassword(newPassword, account.password_hash)) {
        await connection.commit();
        return errorResponse(res, req, 400, 'PASSWORD_UNCHANGED', 'Choose a new password different from your current password');
      }

      const currentSecret = decryptTotpSecret(
        account.totp_secret_encrypted,
        process.env.AUTH_ENCRYPTION_KEY,
      );
      const codeStep = getTotpStep(currentSecret, totpCode, 1);
      const codeIsFresh = codeStep !== null &&
        (account.totp_last_used_step === null || codeStep > Number(account.totp_last_used_step));
      if (!codeIsFresh) {
        const failedAttempt = await recordAttemptFailure(connection, attempt);
        await writeAudit(connection, {
          actorId: req.user.id,
          action: 'PASSWORD_CHANGE_FAILED',
          entityName: 'app_users',
          recordId: req.user.id,
          afterValue: { reason: 'INVALID_AUTHENTICATOR_CODE' },
          requestId: req.requestId,
        });
        await connection.commit();
        return errorResponse(
          res,
          req,
          failedAttempt.lockedUntil ? 429 : 401,
          failedAttempt.lockedUntil ? 'RATE_LIMITED' : 'INVALID_AUTHENTICATOR_CODE',
          failedAttempt.lockedUntil ? 'Too many verification attempts; try again later' : 'The authenticator code is invalid or expired',
          failedAttempt.lockedUntil ? LOGIN_WINDOW_MINUTES * 60 : undefined,
        );
      }

      const [consumedCode] = await connection.execute(
        `UPDATE app_users SET totp_last_used_step = ?
         WHERE id = ? AND (totp_last_used_step IS NULL OR totp_last_used_step < ?)`,
        [codeStep, req.user.id, codeStep],
      );
      if (!consumedCode.affectedRows) {
        await connection.rollback();
        return errorResponse(res, req, 401, 'INVALID_AUTHENTICATOR_CODE', 'The authenticator code is invalid or expired');
      }

      await connection.execute(
        'UPDATE app_users SET password_hash = ? WHERE id = ? AND active = TRUE',
        [await hashPassword(newPassword), req.user.id],
      );
      const [revoked] = await connection.execute(
        `UPDATE app_sessions SET revoked_at = UTC_TIMESTAMP(3)
         WHERE user_id = ? AND session_token_hash <> ? AND revoked_at IS NULL`,
        [req.user.id, req.sessionTokenHash],
      );
      await clearAttemptFailures(connection, attempt);
      await writeAudit(connection, {
        actorId: req.user.id,
        action: 'PASSWORD_CHANGED',
        entityName: 'app_users',
        recordId: req.user.id,
        afterValue: { otherSessionsRevoked: revoked.affectedRows },
        requestId: req.requestId,
      });
      await connection.commit();
      return res.status(200).json({ data: { message: 'Password updated', otherSessionsRevoked: revoked.affectedRows } });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.post('/mfa/setup', authenticate, async (req, res, next) => {
    if (!originIsAllowed(req)) {
      return errorResponse(res, req, 403, 'CSRF_REJECTED', 'Request origin is not allowed');
    }
    const { currentPassword, totpCode } = req.body || {};
    const recoveryCode = typeof req.body?.recoveryCode === 'string'
      ? req.body.recoveryCode.trim().toUpperCase()
      : '';
    if (
      typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 1024 ||
      (totpCode !== undefined && typeof totpCode !== 'string') ||
      (totpCode && !/^\d{6}$/.test(totpCode)) ||
      (req.body?.recoveryCode !== undefined && typeof req.body.recoveryCode !== 'string') ||
      (recoveryCode && !/^[A-F0-9]{10}$/.test(recoveryCode)) ||
      (totpCode && recoveryCode)
    ) {
      return errorResponse(res, req, 400, 'INVALID_REQUEST', 'Valid current credentials are required');
    }
    try {
      decodeKey(process.env.AUTH_ENCRYPTION_KEY, 'AUTH_ENCRYPTION_KEY');
      decodeKey(process.env.AUTH_RATE_LIMIT_KEY, 'AUTH_RATE_LIMIT_KEY');
    } catch (error) {
      return rateLimitConfigurationError(res, req, error);
    }

    let connection;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      const attempt = await loadAttemptState(connection, req);
      if (hasLockedAttempt(attempt)) {
        await connection.commit();
        return errorResponse(res, req, 429, 'RATE_LIMITED', 'Too many verification attempts; try again later', getRetryAfter(attempt));
      }

      const [users] = await connection.execute(
        `SELECT id, name, email, password_hash, role_code, mfa_enabled,
                totp_secret_encrypted, totp_last_used_step
         FROM app_users WHERE id = ? AND active = TRUE LIMIT 1 FOR UPDATE`,
        [req.user.id],
      );
      const user = users[0];
      const passwordMatches = user && await verifyPassword(currentPassword, user.password_hash);
      let factorMatches = user && !user.mfa_enabled && !totpCode && !recoveryCode;
      let codeStep = null;
      let recoveryCodeId = null;

      if (user?.mfa_enabled && passwordMatches && totpCode && user.totp_secret_encrypted) {
        const currentSecret = decryptTotpSecret(user.totp_secret_encrypted, process.env.AUTH_ENCRYPTION_KEY);
        codeStep = getTotpStep(currentSecret, totpCode, 1);
        factorMatches = codeStep !== null &&
          (user.totp_last_used_step === null || codeStep > Number(user.totp_last_used_step));
      } else if (user?.mfa_enabled && passwordMatches && recoveryCode) {
        const [codes] = await connection.execute(
          `SELECT id FROM user_recovery_codes
           WHERE user_id = ? AND code_hash = ? AND used_at IS NULL
           LIMIT 1 FOR UPDATE`,
          [user.id, hashSessionToken(recoveryCode)],
        );
        recoveryCodeId = codes[0]?.id || null;
        factorMatches = Boolean(recoveryCodeId);
      }

      if (!user || !passwordMatches || !factorMatches) {
        const failedAttempt = await recordAttemptFailure(connection, attempt);
        if (user) {
          await writeAudit(connection, {
            actorId: req.user.id,
            action: 'MFA_SETUP_AUTH_FAILED',
            entityName: 'app_users',
            recordId: req.user.id,
            requestId: req.requestId,
          });
        }
        await connection.commit();
        return errorResponse(
          res,
          req,
          failedAttempt.lockedUntil ? 429 : 401,
          failedAttempt.lockedUntil ? 'RATE_LIMITED' : 'INVALID_CURRENT_CREDENTIALS',
          failedAttempt.lockedUntil ? 'Too many verification attempts; try again later' : 'Current password or authenticator code is incorrect',
          failedAttempt.lockedUntil ? LOGIN_WINDOW_MINUTES * 60 : undefined,
        );
      }

      if (codeStep !== null) {
        const [updated] = await connection.execute(
          `UPDATE app_users SET totp_last_used_step = ?
           WHERE id = ? AND (totp_last_used_step IS NULL OR totp_last_used_step < ?)`,
          [codeStep, user.id, codeStep],
        );
        if (!updated.affectedRows) {
          await connection.rollback();
          return errorResponse(res, req, 401, 'INVALID_CURRENT_CREDENTIALS', 'Current password or authenticator code is incorrect');
        }
      }
      if (recoveryCodeId) {
        await connection.execute(
          'UPDATE user_recovery_codes SET used_at = UTC_TIMESTAMP(3) WHERE id = ? AND used_at IS NULL',
          [recoveryCodeId],
        );
      }

      const enrollmentToken = crypto.randomBytes(32).toString('base64url');
      const enrollment = createTotpEnrollment(user.name);
      await connection.execute(
        `UPDATE app_users
         SET mfa_enrollment_token_hash = ?, mfa_enrollment_secret_encrypted = ?,
             mfa_enrollment_expires_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MINUTE)
         WHERE id = ? AND active = TRUE`,
        [
          hashSessionToken(enrollmentToken),
          encryptTotpSecret(enrollment.secret, process.env.AUTH_ENCRYPTION_KEY),
          MFA_ENROLLMENT_TIMEOUT_MINUTES,
          user.id,
        ],
      );
      await clearAttemptFailures(connection, attempt);
      await writeAudit(connection, {
        actorId: req.user.id,
        action: user.mfa_enabled ? 'MFA_RESET_STARTED' : 'MFA_SETUP_STARTED',
        entityName: 'app_users',
        recordId: req.user.id,
        afterValue: { expiresInMinutes: MFA_ENROLLMENT_TIMEOUT_MINUTES },
        requestId: req.requestId,
      });
      await connection.commit();
      return res.status(200).json({
        data: {
          enrollmentToken,
          expiresInMinutes: MFA_ENROLLMENT_TIMEOUT_MINUTES,
          totpSecret: enrollment.secret,
          otpauthUri: enrollment.uri,
          replacingExistingMfa: Boolean(user.mfa_enabled),
        },
      });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.post('/mfa/complete', authenticate, async (req, res, next) => {
    if (!originIsAllowed(req)) {
      return errorResponse(res, req, 403, 'CSRF_REJECTED', 'Request origin is not allowed');
    }
    const { enrollmentToken, totpCode } = req.body || {};
    if (
      typeof enrollmentToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(enrollmentToken) ||
      typeof totpCode !== 'string' || !/^\d{6}$/.test(totpCode)
    ) {
      return errorResponse(res, req, 400, 'INVALID_REQUEST', 'A valid enrollment token and authenticator code are required');
    }
    try {
      decodeKey(process.env.AUTH_ENCRYPTION_KEY, 'AUTH_ENCRYPTION_KEY');
      decodeKey(process.env.AUTH_RATE_LIMIT_KEY, 'AUTH_RATE_LIMIT_KEY');
    } catch (error) {
      return rateLimitConfigurationError(res, req, error);
    }

    let connection;
    try {
      connection = await getUtcConnection(database);
      await connection.beginTransaction();
      const attempt = await loadAttemptState(connection, req);
      if (hasLockedAttempt(attempt)) {
        await connection.commit();
        return errorResponse(res, req, 429, 'RATE_LIMITED', 'Too many verification attempts; try again later', getRetryAfter(attempt));
      }
      const [users] = await connection.execute(
        `SELECT id, role_code, mfa_enabled, mfa_enrollment_secret_encrypted
         FROM app_users
         WHERE id = ? AND active = TRUE
           AND mfa_enrollment_token_hash = ?
           AND mfa_enrollment_expires_at > UTC_TIMESTAMP(3)
         LIMIT 1 FOR UPDATE`,
        [req.user.id, hashSessionToken(enrollmentToken)],
      );
      const user = users[0];
      if (!user || !user.mfa_enrollment_secret_encrypted) {
        await connection.rollback();
        return errorResponse(res, req, 400, 'INVALID_MFA_ENROLLMENT', 'The authenticator setup expired or is invalid');
      }

      const secret = decryptTotpSecret(user.mfa_enrollment_secret_encrypted, process.env.AUTH_ENCRYPTION_KEY);
      const codeStep = getTotpStep(secret, totpCode, 0);
      if (codeStep === null) {
        const failedAttempt = await recordAttemptFailure(connection, attempt);
        await writeAudit(connection, {
          actorId: req.user.id,
          action: 'MFA_SETUP_FAILED',
          entityName: 'app_users',
          recordId: req.user.id,
          afterValue: { reason: 'INVALID_AUTHENTICATOR_CODE' },
          requestId: req.requestId,
        });
        await connection.commit();
        return errorResponse(
          res,
          req,
          failedAttempt.lockedUntil ? 429 : 401,
          failedAttempt.lockedUntil ? 'RATE_LIMITED' : 'INVALID_AUTHENTICATOR_CODE',
          failedAttempt.lockedUntil ? 'Too many verification attempts; try again later' : 'The authenticator code is invalid',
          failedAttempt.lockedUntil ? LOGIN_WINDOW_MINUTES * 60 : undefined,
        );
      }

      const recoveryCodes = createRecoveryCodes();
      await connection.execute(
        `UPDATE app_users
         SET totp_secret_encrypted = ?,
             totp_last_used_step = ?, mfa_enabled = TRUE,
             mfa_enrollment_token_hash = NULL, mfa_enrollment_expires_at = NULL,
             mfa_enrollment_secret_encrypted = NULL
         WHERE id = ? AND active = TRUE`,
        [user.mfa_enrollment_secret_encrypted, codeStep, user.id],
      );
      await connection.execute(
        'DELETE FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL',
        [user.id],
      );
      await connection.execute(
        `INSERT INTO user_recovery_codes (id, user_id, code_hash)
         VALUES ${recoveryCodes.map(() => '(?, ?, ?)').join(', ')}`,
        recoveryCodes.flatMap((code) => [crypto.randomUUID(), user.id, hashSessionToken(code)]),
      );
      const [revoked] = await connection.execute(
        `UPDATE app_sessions SET revoked_at = UTC_TIMESTAMP(3)
         WHERE user_id = ? AND session_token_hash <> ? AND revoked_at IS NULL`,
        [user.id, req.sessionTokenHash],
      );
      await clearAttemptFailures(connection, attempt);
      await writeAudit(connection, {
        actorId: req.user.id,
        action: user.mfa_enabled ? 'MFA_RESET_COMPLETED' : 'MFA_SETUP_COMPLETED',
        entityName: 'app_users',
        recordId: user.id,
        afterValue: { otherSessionsRevoked: revoked.affectedRows, recoveryCodesReplaced: true },
        requestId: req.requestId,
      });
      await connection.commit();
      return res.status(200).json({
        data: {
          message: 'Authenticator updated',
          mfaEnabled: true,
          otherSessionsRevoked: revoked.affectedRows,
          recoveryCodes,
        },
      });
    } catch (error) {
      if (connection) await connection.rollback().catch(() => {});
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  router.get('/activity', authenticate, async (req, res, next) => {
    let connection;
    try {
      connection = await getUtcConnection(database);
      const [rows] = await connection.execute(
        `SELECT action, entity_name AS entityName, record_id AS recordId,
                created_at AS createdAt
         FROM audit_log
         WHERE actor_type = 'USER' AND actor_id = ?
         ORDER BY created_at DESC
         LIMIT 50`,
        [req.user.id],
      );
      return res.status(200).json({ data: rows });
    } catch (error) {
      return next(error);
    } finally {
      if (connection) connection.release();
    }
  });

  return router;
}

module.exports = { createMyAccountRouter };
