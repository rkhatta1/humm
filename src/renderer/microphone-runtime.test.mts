import assert from 'node:assert/strict';
import { it } from 'node:test';

import { MicrophoneRuntime } from './microphone-runtime.ts';

it('reuses a prepared worklet context until disposal', async () => {
  let contextsCreated = 0;
  let modulesLoaded = 0;
  let contextsClosed = 0;
  const runtime = new MicrophoneRuntime({
    createContext: () => {
      contextsCreated += 1;
      return {
        audioWorklet: {
          addModule: async () => {
            modulesLoaded += 1;
          },
        },
        close: async () => {
          contextsClosed += 1;
        },
        state: 'suspended',
      };
    },
    moduleUrl: 'capture-worklet.js',
  });

  const first = await runtime.prepare();
  const second = await runtime.prepare();
  assert.equal(first, second);
  assert.equal(contextsCreated, 1);
  assert.equal(modulesLoaded, 1);

  await runtime.dispose();
  await runtime.prepare();
  assert.equal(contextsClosed, 1);
  assert.equal(contextsCreated, 2);
  assert.equal(modulesLoaded, 2);
});

it('closes a failed context and retries preparation', async () => {
  let attempts = 0;
  let contextsClosed = 0;
  const runtime = new MicrophoneRuntime({
    createContext: () => ({
      audioWorklet: {
        addModule: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error('worklet unavailable');
        },
      },
      close: async () => {
        contextsClosed += 1;
      },
      state: 'suspended',
    }),
    moduleUrl: 'capture-worklet.js',
  });

  await assert.rejects(runtime.prepare(), /worklet unavailable/);
  await runtime.prepare();
  assert.equal(attempts, 2);
  assert.equal(contextsClosed, 1);
});
