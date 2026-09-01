import assert from 'node:assert/strict';
import { it } from 'node:test';

import { resolveApiKey } from './api-key-resolution.ts';

it('migrates an environment API key into secure storage', async () => {
  const resolved = await resolveApiKey({
    encryptedKey: undefined,
    environmentKey: '  environment-key  ',
    removed: false,
    secureStorageAvailable: true,
    decrypt: async () => undefined,
    encrypt: async (key) => `encrypted:${key}`,
  });

  assert.deepEqual(resolved, {
    key: 'environment-key',
    encryptedKeyToPersist: 'encrypted:environment-key',
  });
});
