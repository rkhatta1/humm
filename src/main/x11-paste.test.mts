import assert from 'node:assert/strict';
import { it } from 'node:test';

import { X11Paste, type X11PasteCommand } from './x11-paste.ts';

it('prepares xdotool and sends one X11 paste chord', async () => {
  const events: string[] = [];
  const runCommand: X11PasteCommand = (commandPath, args, complete) => {
    events.push([commandPath, ...args].join(' '));
    complete();
  };
  const paste = new X11Paste({
    commandPath: '/test/xdotool',
    checkExecutable: async (commandPath) => {
      events.push(`check ${commandPath}`);
    },
    runCommand,
  });

  await paste.prepare();
  await paste.paste();

  assert.deepEqual(events, [
    'check /test/xdotool',
    '/test/xdotool key --clearmodifiers ctrl+shift+v',
  ]);
});

it('uses the standard paste chord for ChatGPT', async () => {
  const events: string[] = [];
  const paste = new X11Paste({
    checkExecutable: async () => undefined,
    resolveFocusedApp: async () => 'ChatGPT',
    runCommand: (commandPath, args, complete) => {
      events.push([commandPath, ...args].join(' '));
      complete();
    },
  });

  await paste.prepare();
  await paste.paste();

  assert.deepEqual(events, [
    '/usr/bin/xdotool key --clearmodifiers ctrl+v',
  ]);
});
