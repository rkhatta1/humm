import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createSarvamRealtimeUrl } from './sarvam-realtime-config.ts';

describe('Sarvam Realtime configuration', () => {
  it('requests automatic, Romanized, balanced Dictation', () => {
    const url = new URL(createSarvamRealtimeUrl());

    assert.equal(url.protocol, 'wss:');
    assert.equal(url.hostname, 'api.sarvam.ai');
    assert.equal(url.pathname, '/speech-to-text-realtime/ws');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      language_code: 'auto',
      model: 'saaras:v3-realtime',
      stream_type: 'balanced',
      mode: 'translit',
      endpointing: 'manual',
      encoding: 'linear16',
      sample_rate: '16000',
    });
  });
});
