const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const test = require('node:test');
const { createBatchesRecallsRouter } = require('../src/routes/batches-recalls');

test('batches and recalls listing includes medicine details and related batch ids', async () => {
  const statements = [];
  const connection = {
    async query() {},
    async execute(sql) {
      statements.push(sql);
      if (sql.includes('FROM batches b')) {
        return [[{
          id: 'batch-1',
          batch_code: 'AX204',
          product_code: 'MED-001',
          product_name: 'Paracetamol 500 mg tablets',
        }], []];
      }
      if (sql.includes('FROM recalls r')) {
        return [[{
          id: 'recall-1',
          recall_class: 'I',
          status: 'ACTIVE',
          batch_codes: 'AX204',
          batch_ids: 'batch-1',
          batch_details: 'Paracetamol 500 mg tablets · Batch AX204',
        }], []];
      }
      assert.fail(`Unexpected query: ${sql}`);
    },
    release() {},
  };
  const database = {
    async getConnection() {
      return connection;
    },
  };
  const app = express();
  app.use('/api/v1/batches-recalls', createBatchesRecallsRouter({
    database,
    authenticate(req, res, next) {
      req.user = { permissions: ['manage_recalls'] };
      next();
    },
  }));
  const server = app.listen(0, '127.0.0.1');

  try {
    await once(server, 'listening');
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/batches-recalls`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.recalls[0].batch_ids, 'batch-1');
    assert.equal(body.data.recalls[0].batch_details, 'Paracetamol 500 mg tablets · Batch AX204');
    assert.match(statements[1], /AS batch_ids/);
    assert.match(statements[1], /AS batch_details/);
    assert.match(statements[1], /LEFT JOIN products p ON p\.id = b\.product_id/);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});
