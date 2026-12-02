const assert = require('node:assert/strict');
const test = require('node:test');
const { getEffectivePermissions } = require('../src/services/permissions');
const { PERMISSION_CODES } = require('../src/config/roles');

test('effective permissions are resolved from the direct account role', async () => {
  let parameters;
  const connection = {
    async execute(sql, values) {
      assert.match(sql, /role_permissions/);
      assert.match(sql, /r\.active = TRUE/);
      assert.match(sql, /app_user_permissions/);
      assert.match(sql, /permission_code NOT IN/);
      parameters = values;
      return [[
        { permission_code: 'manage_system' },
      ], []];
    },
  };

  const permissions = await getEffectivePermissions(connection, {
    userId: '36a5f4b4-034d-4c79-8cf4-8e196613eb3a',
    roleCode: 'IT_ADMINISTRATOR',
  });

  assert.deepEqual(parameters, [
    'IT_ADMINISTRATOR',
    '36a5f4b4-034d-4c79-8cf4-8e196613eb3a',
    ...Object.values(PERMISSION_CODES),
  ]);
  assert.deepEqual(permissions, ['manage_system']);
});
