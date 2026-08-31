import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createSystemClipboardWriter } from './system-clipboard-writer.ts';

describe('system clipboard writer', () => {
  it('uses the native Wayland command when unfocused clipboard ownership is required', async () => {
    const waylandWrites: string[] = [];
    const electronWrites: string[] = [];
    const writer = createSystemClipboardWriter({
      waylandDisplay: 'wayland-0',
      electronWriteText: (text) => {
        electronWrites.push(text);
      },
      runWaylandClipboardCommand: (text, complete) => {
        waylandWrites.push(text);
        complete();
      },
    });

    await writer('Exact Final Transcript');

    assert.deepEqual(waylandWrites, ['Exact Final Transcript']);
    assert.deepEqual(electronWrites, []);
  });

  it('uses Electron outside Wayland and reports Wayland command failure', async () => {
    const electronWrites: string[] = [];
    const electronWriter = createSystemClipboardWriter({
      electronWriteText: (text) => {
        electronWrites.push(text);
      },
      runWaylandClipboardCommand: () => {
        throw new Error('unexpected Wayland command');
      },
    });

    await electronWriter('Electron Final Transcript');
    assert.deepEqual(electronWrites, ['Electron Final Transcript']);

    const failingWriter = createSystemClipboardWriter({
      waylandDisplay: 'wayland-0',
      electronWriteText: () => undefined,
      runWaylandClipboardCommand: (_text, complete) => {
        complete(new Error('Wayland clipboard unavailable'));
      },
    });

    await assert.rejects(
      failingWriter('Failed Final Transcript'),
      /Wayland clipboard unavailable/,
    );
  });
});
