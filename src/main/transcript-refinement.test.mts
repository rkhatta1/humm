import assert from 'node:assert/strict';
import { it } from 'node:test';

import { refineTranscript } from './transcript-refinement.ts';

it('asks the configured OpenRouter model to refine the transcript', async () => {
  let request: RequestInit | undefined;
  const logs: string[] = [];
  const fetchMock = async (
    _input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    request = init;
    return new Response(
      JSON.stringify({
        id: 'generation-test',
        model: 'nvidia/nemotron-3.5-lightning:free',
        provider: 'Test Provider',
        usage: {
          prompt_tokens: 12,
          completion_tokens: 6,
          total_tokens: 18,
        },
        choices: [
          {
            finish_reason: 'stop',
            message: { content: 'Send the report by Friday.' },
          },
        ],
      }),
    );
  };

  const refined = await refineTranscript(
    'um send the report by friday',
    'test-key',
    {
      fetch: fetchMock,
      logger: {
        info: (message) => logs.push(`info ${message}`),
        warn: (message) => logs.push(`warn ${message}`),
      },
      now: (() => {
        const values = [100, 142];
        return () => values.shift() ?? 142;
      })(),
    },
  );

  assert.equal(refined, 'Send the report by Friday.');
  assert.ok(request);
  assert.equal(
    (request.headers as Record<string, string>).Authorization,
    'Bearer test-key',
  );
  const body = JSON.parse(String(request.body));
  assert.equal(body.model, 'nvidia/nemotron-3.5-lightning:free');
  assert.deepEqual(body.reasoning, { enabled: false });
  assert.equal(body.messages.at(-1).role, 'user');
  assert.equal(
    body.messages.at(-1).content,
    'Input:\num send the report by friday\nOutput:',
  );
  assert.deepEqual(logs, [
    'info [Humm][refinement] started model=nvidia/nemotron-3.5-lightning:free',
    'info [Humm][refinement] completed model=nvidia/nemotron-3.5-lightning:free provider="Test Provider" promptTokens=12 completionTokens=6 totalTokens=18 durationMs=42',
  ]);
  assert.doesNotMatch(logs.join('\n'), /test-key|um send the report/i);
});

it('preserves the raw transcript when refinement fails', async () => {
  const logs: string[] = [];
  const refined = await refineTranscript('  Keep this exact text  ', 'test-key', {
    fetch: async () => new Response('Unavailable', { status: 503 }),
    logger: {
      info: (message) => logs.push(`info ${message}`),
      warn: (message) => logs.push(`warn ${message}`),
    },
    now: (() => {
      const values = [200, 213];
      return () => values.shift() ?? 213;
    })(),
  });

  assert.equal(refined, 'Keep this exact text');
  assert.deepEqual(logs, [
    'info [Humm][refinement] started model=nvidia/nemotron-3.5-lightning:free',
    'warn [Humm][refinement] fallback reason=http status=503 durationMs=13',
  ]);
});

it('skips OpenRouter when transcript refinement is disabled', async () => {
  let fetchCalled = false;
  const logs: string[] = [];
  const transcript = await refineTranscript('Keep this fast', 'test-key', {
    enabled: false,
    fetch: async () => {
      fetchCalled = true;
      return new Response();
    },
    logger: {
      info: (message) => logs.push(message),
      warn: (message) => logs.push(message),
    },
  });

  assert.equal(transcript, 'Keep this fast');
  assert.equal(fetchCalled, false);
  assert.deepEqual(logs, ['[Humm][refinement] skipped reason=disabled']);
});
