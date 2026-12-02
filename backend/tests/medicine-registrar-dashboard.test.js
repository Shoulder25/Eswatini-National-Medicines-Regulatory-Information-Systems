const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const test = require('node:test');
const { PERMISSION_CODES } = require('../src/config/roles');
const { createMedicineRegistrationRouter } = require('../src/routes/medicine-registrations');

async function requestApplicationList(execute) {
  const database = {
    async getConnection() {
      return {
        async query() {},
        async execute(sql, values) {
          return execute(sql, values);
        },
        release() {},
      };
    },
  };
  const app = express();
  app.use('/api/v1/medicine-registrations', createMedicineRegistrationRouter({
    database,
    authenticate(req, res, next) {
      req.user = {
        id: 'senior-registrar-id',
        permissions: [PERMISSION_CODES.APPROVE_REGULATORY_DECISIONS],
      };
      next();
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/medicine-registrations/`);
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test('Senior Registrar can load approval details and separation-of-duty identifiers', async () => {
  let sql;
  const result = await requestApplicationList(async (statement) => {
    sql = statement;
    return [[{
      id: 'application-id',
      status: 'EVALUATED',
      evaluated_by_id: 'evaluator-id',
      evaluation_findings: 'Evaluation findings',
    }], []];
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.data[0].evaluated_by_id, 'evaluator-id');
  assert.equal(result.body.data[0].evaluation_findings, 'Evaluation findings');
  assert.match(sql, /e\.evaluated_by AS evaluated_by_id/);
  assert.match(sql, /e\.findings AS evaluation_findings/);
});
