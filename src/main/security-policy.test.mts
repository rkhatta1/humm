import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  createSecurityPolicy,
  getDictationReadiness,
  IpcSecurityError,
} from './security-policy.ts';

const trustedRenderer = {
  webContentsId: 7,
  frameUrl: 'file:///opt/humm/renderer/index.html',
  isTopLevel: true,
} as const;

describe('configuration-safe readiness', () => {
  it('reports a non-secret not-configured state when the subscription key is absent', () => {
    assert.deepEqual(getDictationReadiness(undefined), {
      dictation: { available: false, reason: 'not-configured' },
    });
  });

  it('reports availability without exposing the subscription key', () => {
    const subscriptionKey = 'private-test-subscription-key';
    const readiness = getDictationReadiness(subscriptionKey);

    assert.deepEqual(readiness, { dictation: { available: true } });
    assert.equal(JSON.stringify(readiness).includes(subscriptionKey), false);
  });
});

describe('trusted renderer policy', () => {
  const policy = createSecurityPolicy({
    trustedWebContentsId: trustedRenderer.webContentsId,
    trustedRendererUrl: trustedRenderer.frameUrl,
  });

  it('accepts IPC only from Humm\'s top-level trusted renderer', () => {
    assert.doesNotThrow(() => policy.assertTrustedRenderer(trustedRenderer));

    for (const context of [
      { ...trustedRenderer, webContentsId: 8 },
      { ...trustedRenderer, isTopLevel: false },
      { ...trustedRenderer, frameUrl: 'https://untrusted.example/' },
    ]) {
      assert.throws(
        () => policy.assertTrustedRenderer(context),
        IpcSecurityError,
      );
    }
  });

  it('rejects malformed messages and unknown Dictation identities', () => {
    const currentDictationId = '7c70db92-e033-4c54-9ac1-2fd586580d84';

    assert.deepEqual(
      policy.parseDictationMessage({ dictationId: currentDictationId }),
      { dictationId: currentDictationId },
    );
    assert.deepEqual(
      policy.parseKnownDictationMessage(
        { dictationId: currentDictationId },
        currentDictationId,
      ),
      { dictationId: currentDictationId },
    );

    for (const message of [
      null,
      {},
      { dictationId: 42 },
      { dictationId: 'not-a-uuid' },
      { dictationId: currentDictationId, extra: true },
    ]) {
      assert.throws(
        () => policy.parseDictationMessage(message),
        IpcSecurityError,
      );
    }

    assert.throws(
      () =>
        policy.parseKnownDictationMessage(
          { dictationId: '1f2a8fc3-44ce-4d89-a9f7-e05dd5189a47' },
          currentDictationId,
        ),
      IpcSecurityError,
    );
  });

  it('accepts only ordered-shape PCM for the active Dictation', () => {
    const currentDictationId = '7c70db92-e033-4c54-9ac1-2fd586580d84';
    const pcm = new ArrayBuffer(1_280);

    assert.deepEqual(
      policy.parseKnownAudioMessage(
        { dictationId: currentDictationId, sequence: 0, pcm },
        currentDictationId,
      ),
      { dictationId: currentDictationId, sequence: 0, pcm },
    );

    for (const message of [
      { dictationId: currentDictationId, sequence: -1, pcm },
      { dictationId: currentDictationId, sequence: 0.5, pcm },
      { dictationId: currentDictationId, sequence: 0, pcm: new ArrayBuffer(2) },
      { dictationId: currentDictationId, sequence: 0, pcm, extra: true },
      {
        dictationId: '1f2a8fc3-44ce-4d89-a9f7-e05dd5189a47',
        sequence: 0,
        pcm,
      },
    ]) {
      assert.throws(
        () => policy.parseKnownAudioMessage(message, currentDictationId),
        IpcSecurityError,
      );
    }
  });

  it('accepts only a microphone failure for the active Dictation', () => {
    const currentDictationId = '7c70db92-e033-4c54-9ac1-2fd586580d84';

    assert.deepEqual(
      policy.parseKnownFailureMessage(
        { dictationId: currentDictationId, error: 'microphone' },
        currentDictationId,
      ),
      { dictationId: currentDictationId, error: 'microphone' },
    );
    assert.throws(
      () =>
        policy.parseKnownFailureMessage(
          { dictationId: currentDictationId, error: 'provider' },
          currentDictationId,
        ),
      IpcSecurityError,
    );
  });

  it('allows only top-level audio permission from Humm\'s trusted renderer', () => {
    assert.equal(
      policy.allowsMicrophone({
        ...trustedRenderer,
        permission: 'media',
        mediaTypes: ['audio'],
      }),
      true,
    );

    for (const request of [
      { ...trustedRenderer, permission: 'geolocation', mediaTypes: ['audio'] },
      { ...trustedRenderer, permission: 'media', mediaTypes: ['video'] },
      {
        ...trustedRenderer,
        permission: 'media',
        mediaTypes: ['audio', 'video'],
      },
      {
        ...trustedRenderer,
        isTopLevel: false,
        permission: 'media',
        mediaTypes: ['audio'],
      },
      {
        ...trustedRenderer,
        webContentsId: 8,
        permission: 'media',
        mediaTypes: ['audio'],
      },
    ]) {
      assert.equal(policy.allowsMicrophone(request), false);
    }
  });
});
