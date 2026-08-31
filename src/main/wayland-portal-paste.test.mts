import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';

import {
  WaylandPortalPaste,
  type PortalHelperProcess,
} from './wayland-portal-paste.ts';

const createHelper = () => {
  const process = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: () => true,
  });
  const commands: string[] = [];
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    input += chunk;
    let newline = input.indexOf('\n');
    while (newline !== -1) {
      const request = JSON.parse(input.slice(0, newline)) as {
        id: number;
        command: string;
      };
      input = input.slice(newline + 1);
      commands.push(request.command);
      process.stdout.write(
        `${JSON.stringify({ id: request.id, status: request.command === 'prepare' ? 'ready' : 'pasted' })}\n`,
      );
      newline = input.indexOf('\n');
    }
  });
  return { process, commands };
};

describe('Wayland portal paste', () => {
  it('prepares one helper session before issuing paste commands', async () => {
    const helper = createHelper();
    const paste = new WaylandPortalPaste({
      helperPath: '/test/helper.js',
      spawnHelper: () => helper.process as PortalHelperProcess,
    });

    await Promise.all([paste.prepare(), paste.prepare()]);
    await paste.paste();

    assert.deepEqual(helper.commands, ['prepare', 'paste']);
  });

  it('rejects paste after the helper session exits', async () => {
    const helper = createHelper();
    const paste = new WaylandPortalPaste({
      helperPath: '/test/helper.js',
      spawnHelper: () => helper.process as PortalHelperProcess,
    });
    await paste.prepare();

    helper.process.emit('exit', 1);

    await assert.rejects(paste.paste(), /not ready/);
  });
});
