const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const test = require('node:test');
const { PERMISSION_CODES } = require('../src/config/roles');
const { createDashboardRouter } = require('../src/routes/dashboard');

test('dashboard summary counts registration statuses and medicines expiring within 90 days', async () => {
  let sql;
  const database = {
    async getConnection() {
      return {
        async query() {},
        async execute(statement) {
          sql = statement;
          return [[{
            registered: 356,
            pending: 9,
            expired: 37,
            suspended: 6,
            revoked: 4,
            expiring_soon: 2,
          }], []];
        },
        release() {},
      };
    },
  };
  const app = express();
  app.use('/api/v1/dashboard', createDashboardRouter({
    database,
    authenticate(req, res, next) {
      req.user = { id: 'senior-registrar-id' };
      next();
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/dashboard/summary`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.registered, 356);
    assert.equal(body.data.pending, 9);
    assert.equal(body.data.expired, 37);
    assert.equal(body.data.suspended, 6);
    assert.equal(body.data.revoked, 4);
    assert.equal(body.data.expiring_soon, 2);
    assert.equal('active_sessions' in body.data, false);
    assert.match(sql, /expiry_date BETWEEN UTC_DATE\(\) AND DATE_ADD\(UTC_DATE\(\), INTERVAL 90 DAY\)/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test('dashboard summary exposes active sessions only to system managers', async () => {
  const statements = [];
  const database = {
    async getConnection() {
      return {
        async query() {},
        async execute(statement) {
          statements.push(statement);
          return statement.includes('FROM app_sessions')
            ? [[{ active_sessions: 3 }], []]
            : [[{}], []];
        },
        release() {},
      };
    },
  };
  const app = express();
  app.use('/api/v1/dashboard', createDashboardRouter({
    database,
    authenticate(req, res, next) {
      req.user = {
        id: 'it-admin-id',
        permissions: [PERMISSION_CODES.MANAGE_SYSTEM],
      };
      next();
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/dashboard/summary`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.active_sessions, 3);
    assert.match(statements[1], /revoked_at IS NULL AND expires_at > UTC_TIMESTAMP\(3\)/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
