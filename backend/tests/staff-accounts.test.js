const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const test = require('node:test');
const nodemailer = require('nodemailer');
const { createStaffAccountsRouter } = require('../src/routes/staff-accounts');
const { verifyPassword } = require('../src/services/auth');

test('staff account listing is restricted to callers with system-management permission', async () => {
  const app = express();
  const database = {
    async getConnection() {
      assert.fail('A forbidden request must not query staff records');
    },
  };
  const authenticate = (req, res, next) => {
    req.user = { id: 'staff-user', permissions: ['manage_registration'] };
    next();
  };
  app.use('/api/v1/staff-accounts', createStaffAccountsRouter({ database, authenticate }));
  const server = app.listen(0, '127.0.0.1');

  try {
    await once(server, 'listening');
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/staff-accounts`);
    const body = await response.json();
    assert.equal(response.status, 403);
    assert.equal(body.error.code, 'FORBIDDEN');
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test('IT Administrator can create a direct-role staff account and email a one-time setup link', async () => {
  const statements = [];
  let deliveredMessage;
  const connection = {
    async query() {},
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('SELECT role_code FROM roles')) {
        return [[{ role_code: 'SENIOR_REGISTRAR' }], []];
      }
      if (sql.includes('SELECT account_role.role_code AS role_code')) {
        return [[{ role_code: 'IT_ADMINISTRATOR', display_label: 'IT Administrator' }], []];
      }
      return [{ affectedRows: 1 }, []];
    },
  };
  const database = {
    async getConnection() {
      return connection;
    },
  };
  const originalCreateTransport = nodemailer.createTransport;
  const envNames = [
    'AUTH_ENCRYPTION_KEY',
    'ALLOWED_EMAIL_DOMAINS',
    'DEV_TEST_EMAIL_DOMAINS',
    'DEV_TEST_INBOX',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASS',
    'MAIL_FROM',
    'APP_BASE_URL',
    'NODE_ENV',
  ];
  const previousEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
  Object.assign(process.env, {
    AUTH_ENCRYPTION_KEY: require('node:crypto').randomBytes(32).toString('base64'),
    ALLOWED_EMAIL_DOMAINS: 'example.test',
    DEV_TEST_EMAIL_DOMAINS: '',
    DEV_TEST_INBOX: 'qa@example.test',
    SMTP_HOST: 'smtp.example.test',
    SMTP_PORT: '587',
    SMTP_USER: 'test-user',
    SMTP_PASS: 'test-password',
    MAIL_FROM: 'noreply@example.test',
    APP_BASE_URL: 'http://localhost:5173',
    NODE_ENV: 'development',
  });
  nodemailer.createTransport = () => ({
    async sendMail(message) {
      deliveredMessage = message;
    },
  });

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.requestId = 'test-request-id';
    next();
  });
  const authenticate = (req, res, next) => {
    req.user = {
      id: '36a5f4b4-034d-4c79-8cf4-8e196613eb3a',
      roleCode: 'IT_ADMINISTRATOR',
      permissions: ['manage_system'],
    };
    next();
  };
  app.use('/api/v1/staff-accounts', createStaffAccountsRouter({ database, authenticate }));
  const server = app.listen(0, '127.0.0.1');

  try {
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${origin}/api/v1/staff-accounts`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'New Registrar',
        email: 'registrar@example.test',
        roleCode: 'SENIOR_REGISTRAR',
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.match(body.data.id, /^[0-9a-f-]{36}$/i);
    assert.equal(body.data.deliveryStatus, 'SENT');
    const userInsert = statements.find(({ sql }) => sql.includes('INSERT INTO app_users'));
    assert.ok(userInsert);
    assert.equal(userInsert.values[4], 'SENIOR_REGISTRAR');
    assert.doesNotMatch(userInsert.sql, /officer_position|functional_role_code/);
    const tokenInsert = statements.find(({ sql }) => sql.includes('INSERT INTO staff_account_setup_tokens'));
    assert.ok(tokenInsert);
    assert.equal(Buffer.isBuffer(tokenInsert.values[2]), true);
    assert.equal(deliveredMessage.to, 'qa@example.test');
    assert.match(deliveredMessage.text, /\/setup-staff\?token=/);
    assert.equal(JSON.stringify(body).includes('token'), false);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    nodemailer.createTransport = originalCreateTransport;
    envNames.forEach((name) => {
      if (previousEnv[name] === undefined) delete process.env[name];
      else process.env[name] = previousEnv[name];
    });
  }
});

test('IT Administrator can create a staff account with a one-time temporary password instead of email', async () => {
  const statements = [];
  let insertedPasswordHash;
  const connection = {
    async query() {},
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('SELECT role_code FROM roles')) {
        return [[{ role_code: 'SENIOR_REGISTRAR' }], []];
      }
      if (sql.includes('INSERT INTO app_users')) {
        insertedPasswordHash = values[3];
      }
      if (sql.includes('SELECT account_role.role_code AS role_code')) {
        return [[{ role_code: 'IT_ADMINISTRATOR', display_label: 'IT Administrator' }], []];
      }
      return [{ affectedRows: 1 }, []];
    },
  };
  const database = {
    async getConnection() {
      return connection;
    },
  };
  const env = {
    APP_ORIGIN: process.env.APP_ORIGIN,
    ALLOWED_EMAIL_DOMAINS: process.env.ALLOWED_EMAIL_DOMAINS,
  };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.requestId = 'temporary-password-create-test';
    next();
  });
  const authenticate = (req, res, next) => {
    req.user = {
      id: 'admin-user',
      roleCode: 'IT_ADMINISTRATOR',
      permissions: ['manage_system'],
    };
    next();
  };
  app.use('/api/v1/staff-accounts', createStaffAccountsRouter({ database, authenticate }));
  const server = app.listen(0, '127.0.0.1');

  try {
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    process.env.APP_ORIGIN = origin;
    process.env.ALLOWED_EMAIL_DOMAINS = 'example.test';
    const invalidResponse = await fetch(`${origin}/api/v1/staff-accounts`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'New Registrar',
        email: 'registrar@example.test',
        roleCode: 'SENIOR_REGISTRAR',
        onboardingMethod: 'TEMPORARY_PASSWORD',
      }),
    });
    assert.equal(invalidResponse.status, 400);

    const suppliedPassword = 'admin-selected-temporary-password';
    const response = await fetch(`${origin}/api/v1/staff-accounts`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'New Registrar',
        email: 'registrar@example.test',
        roleCode: 'SENIOR_REGISTRAR',
        onboardingMethod: 'TEMPORARY_PASSWORD',
        temporaryPassword: suppliedPassword,
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.equal(body.data.onboardingMethod, 'TEMPORARY_PASSWORD');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(body.data.temporaryPassword, undefined);
    assert.equal(await verifyPassword(suppliedPassword, insertedPasswordHash), true);
    assert.equal(JSON.stringify(statements).includes(suppliedPassword), false);
    assert.equal(statements.some(({ sql }) => sql.includes('INSERT INTO staff_account_setup_tokens')), false);
    assert.ok(statements.some(({ sql, values }) =>
      sql.includes('password_change_required') && values[5] === true));
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    Object.entries(env).forEach(([name, value]) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  }
});

test('IT Administrator can issue a one-time temporary password without logging the secret', async () => {
  const statements = [];
  let temporaryPasswordHash;
  const connection = {
    async query() {},
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('SELECT id, name, role_code, mfa_enabled FROM app_users')) {
        return [[{
          id: 'target-user',
          name: 'Senior Registrar',
          role_code: 'SENIOR_REGISTRAR',
          mfa_enabled: 1,
        }], []];
      }
      if (sql.includes('SET password_hash = ?, password_change_required = TRUE')) {
        temporaryPasswordHash = values[0];
      }
      if (sql.includes('SELECT account_role.role_code AS role_code')) {
        return [[{ role_code: 'IT_ADMINISTRATOR', display_label: 'IT Administrator' }], []];
      }
      return [{ affectedRows: 1 }, []];
    },
  };
  const database = {
    async getConnection() {
      return connection;
    },
  };
  const previousAppOrigin = process.env.APP_ORIGIN;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.requestId = 'temporary-password-test';
    next();
  });
  const authenticate = (req, res, next) => {
    req.user = {
      id: 'admin-user',
      roleCode: 'IT_ADMINISTRATOR',
      permissions: ['manage_system'],
    };
    next();
  };
  app.use('/api/v1/staff-accounts', createStaffAccountsRouter({ database, authenticate }));
  const server = app.listen(0, '127.0.0.1');

  try {
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    process.env.APP_ORIGIN = origin;
    const response = await fetch(`${origin}/api/v1/staff-accounts/target-user/temporary-password`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(body.data.temporaryPassword, /^[A-Za-z0-9_-]{32}$/);
    assert.equal(await verifyPassword(body.data.temporaryPassword, temporaryPasswordHash), true);
    assert.equal(JSON.stringify(statements).includes(body.data.temporaryPassword), false);
    assert.ok(statements.some(({ sql }) => sql.includes('password_change_required = TRUE')));
    assert.ok(statements.some(({ sql }) => sql.includes('UPDATE app_sessions SET revoked_at')));
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO audit_log')));
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (previousAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousAppOrigin;
  }
});

test('temporary password reissue is unavailable while staff setup is pending', async () => {
  const statements = [];
  const connection = {
    async query() {},
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql) {
      statements.push(sql);
      if (sql.includes('SELECT id, name, role_code, mfa_enabled FROM app_users')) {
        return [[{
          id: 'pending-user',
          name: 'New Registrar',
          role_code: 'SENIOR_REGISTRAR',
          mfa_enabled: 0,
        }], []];
      }
      return [{ affectedRows: 1 }, []];
    },
  };
  const database = {
    async getConnection() {
      return connection;
    },
  };
  const previousAppOrigin = process.env.APP_ORIGIN;
  const app = express();
  app.use(express.json());
  const authenticate = (req, res, next) => {
    req.user = {
      id: 'admin-user',
      roleCode: 'IT_ADMINISTRATOR',
      permissions: ['manage_system'],
    };
    next();
  };
  app.use('/api/v1/staff-accounts', createStaffAccountsRouter({ database, authenticate }));
  const server = app.listen(0, '127.0.0.1');

  try {
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    process.env.APP_ORIGIN = origin;
    const response = await fetch(`${origin}/api/v1/staff-accounts/pending-user/temporary-password`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    const body = await response.json();

    assert.equal(response.status, 409);
    assert.equal(body.error.code, 'STAFF_SETUP_PENDING');
    assert.equal(statements.some((sql) => sql.includes('SET password_hash =')), false);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (previousAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousAppOrigin;
  }
});

test('IT Administrator can change a staff email and invalidate existing sessions and setup links', async () => {
  const statements = [];
  const connection = {
    async query() {},
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('SELECT id, email, role_code, active FROM app_users')) {
        return [[{
          id: 'target-user',
          email: 'old@example.test',
          role_code: 'SENIOR_REGISTRAR',
          active: 1,
        }], []];
      }
      if (sql.includes('SELECT account_role.role_code AS role_code')) {
        return [[{ role_code: 'IT_ADMINISTRATOR', display_label: 'IT Administrator' }], []];
      }
      return [{ affectedRows: 1 }, []];
    },
  };
  const database = {
    async getConnection() {
      return connection;
    },
  };
  const env = {
    APP_ORIGIN: process.env.APP_ORIGIN,
    ALLOWED_EMAIL_DOMAINS: process.env.ALLOWED_EMAIL_DOMAINS,
  };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.requestId = 'email-change-test';
    next();
  });
  const authenticate = (req, res, next) => {
    req.user = {
      id: 'admin-user',
      roleCode: 'IT_ADMINISTRATOR',
      permissions: ['manage_system'],
    };
    next();
  };
  app.use('/api/v1/staff-accounts', createStaffAccountsRouter({ database, authenticate }));
  const server = app.listen(0, '127.0.0.1');

  try {
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    process.env.APP_ORIGIN = origin;
    process.env.ALLOWED_EMAIL_DOMAINS = 'example.test';
    const response = await fetch(`${origin}/api/v1/staff-accounts/target-user`, {
      method: 'PATCH',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'new@example.test' }),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.email, 'new@example.test');
    const userUpdate = statements.find(({ sql }) => sql.includes('UPDATE app_users SET email ='));
    assert.deepEqual(userUpdate.values, ['new@example.test', 'SENIOR_REGISTRAR', true, 'target-user']);
    assert.ok(statements.some(({ sql }) => sql.includes('UPDATE app_sessions SET revoked_at')));
    assert.ok(statements.some(({ sql }) => sql.includes('UPDATE staff_account_setup_tokens')));
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    Object.entries(env).forEach(([name, value]) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  }
});
