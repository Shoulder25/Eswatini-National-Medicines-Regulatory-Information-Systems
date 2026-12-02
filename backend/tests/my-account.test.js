const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { once } = require('node:events');
const test = require('node:test');
const OTPAuth = require('otpauth');
const { createMyAccountRouter } = require('../src/routes/my-account');
const {
  decryptTotpSecret,
  encryptTotpSecret,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} = require('../src/services/auth');

const user = {
  id: '2c1f37f4-0933-4f4e-b3ba-b1eb187c54f6',
  name: 'Test Admin',
  email: 'admin@example.test',
  roleCode: 'IT_ADMINISTRATOR',
  roleLabel: 'IT Administrator',
  permissions: ['manage_system'],
};

async function startServer(connection) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/account', createMyAccountRouter({
    database: { async getConnection() { return connection; } },
    authenticate(req, res, next) {
      req.user = user;
      req.sessionTokenHash = hashSessionToken('active-session');
      next();
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}/api/v1/account`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

async function sendJson(url, path, body, method = 'POST') {
  return fetch(`${url}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      origin: new URL(url).origin,
    },
    body: JSON.stringify(body),
  });
}

function createConnection(execute) {
  return {
    async query() {},
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    execute,
  };
}

test('profile updates allow contact details but cannot change sign-in or role fields', async () => {
  const statements = [];
  let savedProfileFields;
  const connection = createConnection(async (sql, values = []) => {
    statements.push({ sql, values });
    if (sql.includes('SELECT name, phone_number AS phoneNumber')) {
      return [[{ name: 'Test Admin', phoneNumber: null, jobTitle: null, department: null }], []];
    }
    if (sql.includes('UPDATE app_users SET name = ?')) {
      savedProfileFields = values;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('SELECT u.id, u.name, u.email, u.phone_number AS phoneNumber')) {
      return [[{
        id: user.id,
        name: savedProfileFields[0],
        email: user.email,
        phoneNumber: savedProfileFields[1],
        jobTitle: savedProfileFields[2],
        department: savedProfileFields[3],
        roleCode: user.roleCode,
        roleLabel: user.roleLabel,
        mfaEnabled: 1,
      }], []];
    }
    if (sql.includes('SELECT rp.permission_code')) return [[{ permission_code: 'manage_system' }], []];
    if (sql.includes('SELECT account_role.role_code AS role_code')) {
      return [[{ role_code: user.roleCode, display_label: user.roleLabel }], []];
    }
    if (sql.includes('INSERT INTO audit_log')) return [{ affectedRows: 1 }, []];
    assert.fail(`Unexpected SQL: ${sql}`);
  });
  const server = await startServer(connection);

  try {
    const response = await sendJson(server.url, '/profile', {
      name: 'Updated Admin',
      phoneNumber: '+268 2400 0000',
      jobTitle: 'Systems Administrator',
      department: 'Information Technology',
    }, 'PUT');
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.name, 'Updated Admin');
    assert.equal(body.data.email, user.email);
    assert.equal(body.data.mfaEnabled, true);
    assert.deepEqual(body.data.permissions, ['manage_system']);
    const update = statements.find(({ sql }) => sql.includes('UPDATE app_users SET name = ?'));
    assert.deepEqual(update.values, [
      'Updated Admin',
      '+268 2400 0000',
      'Systems Administrator',
      'Information Technology',
      user.id,
    ]);

    const rejected = await sendJson(server.url, '/profile', {
      name: 'Updated Admin',
      phoneNumber: '',
      jobTitle: '',
      department: '',
      roleCode: 'SENIOR_REGISTRAR',
    }, 'PUT');
    assert.equal(rejected.status, 400);
  } finally {
    await server.close();
  }
});

test('password changes require a fresh MFA code and revoke other sessions', async () => {
  const encryptionKey = crypto.randomBytes(32).toString('base64');
  const oldPasswordHash = await hashPassword('a-long-current-password');
  const oldSecret = new OTPAuth.Secret({ size: 20 });
  const oldTotp = new OTPAuth.TOTP({
    issuer: 'eNMRIS',
    label: user.name,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: oldSecret,
  });
  const statements = [];
  let mfaEnabled = 1;
  let failureCount = 0;
  let lastUsedStep = null;
  let passwordUpdateCount = 0;
  const connection = createConnection(async (sql, values = []) => {
    statements.push({ sql, values });
    if (sql.includes('INSERT IGNORE INTO auth_login_attempts')) return [{ affectedRows: 1 }, []];
    if (sql.includes('SELECT failure_count')) {
      return [[{ failure_count: failureCount, locked_until: null, window_active: 1 }], []];
    }
    if (sql.includes('SELECT password_hash, mfa_enabled, totp_secret_encrypted')) {
      return [[{
        password_hash: oldPasswordHash,
        mfa_enabled: mfaEnabled,
        totp_secret_encrypted: encryptTotpSecret(oldSecret.base32, encryptionKey),
        totp_last_used_step: lastUsedStep,
      }], []];
    }
    if (sql.includes('UPDATE auth_login_attempts') && sql.includes('SET failure_count = ?')) {
      failureCount = values[0];
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('UPDATE app_users SET totp_last_used_step')) {
      const step = values[0];
      if (lastUsedStep !== null && step <= lastUsedStep) return [{ affectedRows: 0 }, []];
      lastUsedStep = step;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('UPDATE app_users SET password_hash')) {
      passwordUpdateCount += 1;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('UPDATE app_sessions SET revoked_at')) return [{ affectedRows: 2 }, []];
    if (sql.includes('UPDATE auth_login_attempts SET failure_count = 0')) {
      failureCount = 0;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('SELECT account_role.role_code AS role_code')) {
      return [[{ role_code: user.roleCode, display_label: user.roleLabel }], []];
    }
    if (sql.includes('INSERT INTO audit_log')) return [{ affectedRows: 1 }, []];
    assert.fail(`Unexpected SQL: ${sql}`);
  });
  const previousEncryptionKey = process.env.AUTH_ENCRYPTION_KEY;
  const previousRateLimitKey = process.env.AUTH_RATE_LIMIT_KEY;
  process.env.AUTH_ENCRYPTION_KEY = encryptionKey;
  process.env.AUTH_RATE_LIMIT_KEY = crypto.randomBytes(32).toString('base64');
  const server = await startServer(connection);

  try {
    const validCode = oldTotp.generate();
    const invalidCode = `${validCode[0] === '0' ? '1' : '0'}${validCode.slice(1)}`;
    const invalidResponse = await sendJson(server.url, '/password', {
      currentPassword: 'a-long-current-password',
      newPassword: 'a-different-long-password',
      totpCode: invalidCode,
    });
    assert.equal(invalidResponse.status, 401);
    assert.equal(passwordUpdateCount, 0);

    const response = await sendJson(server.url, '/password', {
      currentPassword: 'a-long-current-password',
      newPassword: 'a-different-long-password',
      totpCode: validCode,
    });
    const body = await response.json();
    const newHash = statements.find(({ sql }) => sql.includes('UPDATE app_users SET password_hash')).values[0];
    const sessionUpdate = statements.find(({ sql }) => sql.includes('UPDATE app_sessions SET revoked_at'));

    assert.equal(response.status, 200);
    assert.equal(body.data.otherSessionsRevoked, 2);
    assert.equal(await verifyPassword('a-different-long-password', newHash), true);
    assert.equal(await verifyPassword('a-long-current-password', newHash), false);
    assert.equal(sessionUpdate.values[0], user.id);
    assert.deepEqual(sessionUpdate.values[1], hashSessionToken('active-session'));
    assert.equal(passwordUpdateCount, 1);

    const replayResponse = await sendJson(server.url, '/password', {
      currentPassword: 'a-long-current-password',
      newPassword: 'another-different-long-password',
      totpCode: validCode,
    });
    assert.equal(replayResponse.status, 401);
    assert.equal(passwordUpdateCount, 1);

    mfaEnabled = 0;
    const unenrolledResponse = await sendJson(server.url, '/password', {
      currentPassword: 'a-long-current-password',
      newPassword: 'another-different-long-password',
      totpCode: validCode,
    });
    const unenrolledBody = await unenrolledResponse.json();
    assert.equal(unenrolledResponse.status, 403);
    assert.equal(unenrolledBody.error.code, 'MFA_ENROLLMENT_REQUIRED');
    assert.equal(passwordUpdateCount, 1);
  } finally {
    await server.close();
    if (previousEncryptionKey === undefined) delete process.env.AUTH_ENCRYPTION_KEY;
    else process.env.AUTH_ENCRYPTION_KEY = previousEncryptionKey;
    if (previousRateLimitKey === undefined) delete process.env.AUTH_RATE_LIMIT_KEY;
    else process.env.AUTH_RATE_LIMIT_KEY = previousRateLimitKey;
  }
});

test('MFA reset requires current credentials and returns replacement recovery codes once', async () => {
  const encryptionKey = crypto.randomBytes(32).toString('base64');
  const rateLimitKey = crypto.randomBytes(32).toString('base64');
  const oldPasswordHash = await hashPassword('a-long-current-password');
  const oldSecret = new OTPAuth.Secret({ size: 20 });
  const oldTotp = new OTPAuth.TOTP({
    issuer: 'eNMRIS',
    label: user.name,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: oldSecret,
  });
  let pendingEncryptedSecret;
  let pendingEnrollmentTokenHash;
  let recoveryCodeHashes;
  const auditActions = [];
  const connection = createConnection(async (sql, values = []) => {
    if (sql.includes('INSERT IGNORE INTO auth_login_attempts')) return [{ affectedRows: 1 }, []];
    if (sql.includes('SELECT failure_count')) {
      return [[{ failure_count: 0, locked_until: null, window_active: 1 }], []];
    }
    if (sql.includes('SELECT id, name, email, password_hash, role_code, mfa_enabled')) {
      return [[{
        ...user,
        password_hash: oldPasswordHash,
        role_code: user.roleCode,
        mfa_enabled: 1,
        totp_secret_encrypted: encryptTotpSecret(oldSecret.base32, encryptionKey),
        totp_last_used_step: null,
      }], []];
    }
    if (sql.includes('UPDATE app_users SET totp_last_used_step')) return [{ affectedRows: 1 }, []];
    if (sql.includes('UPDATE app_users') && sql.includes('mfa_enrollment_token_hash')) {
      [pendingEnrollmentTokenHash, pendingEncryptedSecret] = values;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('UPDATE auth_login_attempts SET failure_count = 0')) return [{ affectedRows: 1 }, []];
    if (sql.includes('SELECT id, role_code, mfa_enabled, mfa_enrollment_secret_encrypted')) {
      assert.deepEqual(values, [user.id, pendingEnrollmentTokenHash]);
      return [[{
        id: user.id,
        role_code: user.roleCode,
        mfa_enabled: 1,
        mfa_enrollment_secret_encrypted: pendingEncryptedSecret,
      }], []];
    }
    if (sql.includes('UPDATE app_users') && sql.includes('SET totp_secret_encrypted = ?')) {
      assert.deepEqual(values[0], pendingEncryptedSecret);
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('DELETE FROM user_recovery_codes')) return [{ affectedRows: 2 }, []];
    if (sql.includes('INSERT INTO user_recovery_codes')) {
      recoveryCodeHashes = values.filter((value) => Buffer.isBuffer(value));
      return [{ affectedRows: 10 }, []];
    }
    if (sql.includes('UPDATE app_sessions SET revoked_at')) return [{ affectedRows: 1 }, []];
    if (sql.includes('SELECT account_role.role_code AS role_code')) {
      return [[{ role_code: user.roleCode, display_label: user.roleLabel }], []];
    }
    if (sql.includes('INSERT INTO audit_log')) {
      auditActions.push(values[5]);
      return [{ affectedRows: 1 }, []];
    }
    assert.fail(`Unexpected SQL: ${sql}`);
  });
  const previousEncryptionKey = process.env.AUTH_ENCRYPTION_KEY;
  const previousRateLimitKey = process.env.AUTH_RATE_LIMIT_KEY;
  process.env.AUTH_ENCRYPTION_KEY = encryptionKey;
  process.env.AUTH_RATE_LIMIT_KEY = rateLimitKey;
  const server = await startServer(connection);

  try {
    const setupResponse = await sendJson(server.url, '/mfa/setup', {
      currentPassword: 'a-long-current-password',
      totpCode: oldTotp.generate(),
    });
    const setupBody = await setupResponse.json();
    assert.equal(setupResponse.status, 200);
    assert.equal(setupBody.data.replacingExistingMfa, true);
    assert.equal(setupBody.data.expiresInMinutes, 10);
    assert.equal(new URL(setupBody.data.otpauthUri).protocol, 'otpauth:');
    assert.equal(pendingEnrollmentTokenHash.length, 32);

    const newSecret = decryptTotpSecret(pendingEncryptedSecret, encryptionKey);
    const newTotp = new OTPAuth.TOTP({
      issuer: 'eNMRIS',
      label: user.name,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(newSecret),
    });
    const completeResponse = await sendJson(server.url, '/mfa/complete', {
      enrollmentToken: setupBody.data.enrollmentToken,
      totpCode: newTotp.generate(),
    });
    const completeBody = await completeResponse.json();

    assert.equal(completeResponse.status, 200);
    assert.equal(completeBody.data.mfaEnabled, true);
    assert.equal(completeBody.data.recoveryCodes.length, 10);
    assert.equal(recoveryCodeHashes.length, 10);
    assert.deepEqual(auditActions, ['MFA_RESET_STARTED', 'MFA_RESET_COMPLETED']);
  } finally {
    await server.close();
    if (previousEncryptionKey === undefined) delete process.env.AUTH_ENCRYPTION_KEY;
    else process.env.AUTH_ENCRYPTION_KEY = previousEncryptionKey;
    if (previousRateLimitKey === undefined) delete process.env.AUTH_RATE_LIMIT_KEY;
    else process.env.AUTH_RATE_LIMIT_KEY = previousRateLimitKey;
  }
});

test('activity endpoint returns only the authenticated user’s audit events', async () => {
  let queryValues;
  let queryText;
  const rows = [{
    action: 'LOGIN_SUCCEEDED',
    entityName: 'app_sessions',
    recordId: 'session-id',
    createdAt: '2026-01-01T10:00:00.000Z',
  }];
  const connection = createConnection(async (sql, values = []) => {
    queryText = sql;
    queryValues = values;
    return [rows, []];
  });
  const server = await startServer(connection);

  try {
    const response = await fetch(`${server.url}/activity`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.match(queryText, /actor_type = 'USER' AND actor_id = \?/);
    assert.deepEqual(queryValues, [user.id]);
    assert.deepEqual(body.data, rows);
  } finally {
    await server.close();
  }
});
