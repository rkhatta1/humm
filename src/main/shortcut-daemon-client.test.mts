import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import {
  ShortcutDaemonClient,
  type ShortcutTransition,
} from './shortcut-daemon-client.ts';

const resources: Array<{
  client?: ShortcutDaemonClient;
  directory: string;
  server: Server;
}> = [];

afterEach(async () => {
  for (const resource of resources.splice(0)) {
    resource.client?.dispose();
    await new Promise<void>((resolve) => resource.server.close(() => resolve()));
    await rm(resource.directory, { recursive: true });
  }
});

const listen = async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'humm-shortcut-client-'));
  const socketPath = path.join(directory, 'shortcut.sock');
  let peer: Socket | undefined;
  const server = createServer((socket) => {
    peer = socket;
  });
  resources.push({ directory, server });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });

  return {
    socketPath,
    getPeer: async () => {
      while (!peer) await new Promise((resolve) => setImmediate(resolve));
      return peer;
    },
  };
};

describe('ShortcutDaemonClient', () => {
  it('emits only ordered aggregate edges from authoritative daemon frames', async () => {
    const { socketPath, getPeer } = await listen();
    const transitions: ShortcutTransition[] = [];
    const client = new ShortcutDaemonClient({
      socketPath,
      onTransition: (transition) => transitions.push(transition),
    });
    resources.at(-1)!.client = client;

    client.start();
    const peer = await getPeer();
    peer.write(
      '2 abc-123 0 cleared\n' +
        '2 abc-123 1 pressed\n' +
        '2 abc-123 2 pressed\n' +
        '2 abc-123 3 released\n' +
        '2 abc-123 4 cleared\n',
    );
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(transitions, ['pressed', 'released', 'cleared']);
  });

  it('releases a pressed shortcut when the daemon heartbeat stops', async () => {
    const { socketPath, getPeer } = await listen();
    const transitions: ShortcutTransition[] = [];
    const client = new ShortcutDaemonClient({
      socketPath,
      heartbeatTimeoutMs: 20,
      reconnectDelayMs: 1_000,
      onTransition: (transition) => transitions.push(transition),
    });
    resources.at(-1)!.client = client;

    client.start();
    const peer = await getPeer();
    peer.write('2 abc-123 0 pressed\n');
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.deepEqual(transitions, ['pressed', 'released', 'cleared']);
  });

  it('configures a version three daemon with the selected shortcut', async () => {
    const { socketPath, getPeer } = await listen();
    const client = new ShortcutDaemonClient({
      socketPath,
      shortcut: 'Ctrl+Alt+H',
      onTransition: () => undefined,
    });
    resources.at(-1)!.client = client;

    client.start();
    const peer = await getPeer();
    const command = new Promise<string>((resolve) => {
      peer.once('data', (chunk) => resolve(chunk.toString('utf8')));
    });
    peer.write('3 abc-123 0 cleared\n');

    assert.equal(await command, 'CONFIG 3 35\n');
  });
});
