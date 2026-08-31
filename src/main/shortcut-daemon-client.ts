import { createConnection, type Socket } from 'node:net';

import { DEFAULT_SHORTCUT, parseShortcut } from '../shortcut.ts';

export type ShortcutTransition = 'pressed' | 'released' | 'cleared';

type ShortcutDaemonClientOptions = {
  socketPath: string;
  shortcut?: string;
  onTransition: (transition: ShortcutTransition) => void;
  heartbeatTimeoutMs?: number;
  reconnectDelayMs?: number;
};

const DEFAULT_HEARTBEAT_TIMEOUT_MS = 3_000;
const DEFAULT_RECONNECT_DELAY_MS = 500;
const MAX_FRAME_BYTES = 128;
const FRAME_PATTERN =
  /^(2|3) ([0-9a-f]+-[0-9a-f]+) (0|[1-9][0-9]*) (pressed|released|cleared)$/;

export class ShortcutDaemonClient {
  private readonly options: ShortcutDaemonClientOptions;
  private socket: Socket | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private buffer = '';
  private epoch: string | undefined;
  private expectedSequence = 0n;
  private configuredEpoch: string | undefined;
  private state: ShortcutTransition = 'cleared';
  private started = false;
  private disposed = false;

  constructor(options: ShortcutDaemonClientOptions) {
    this.options = options;
  }

  start() {
    if (this.started || this.disposed) return;

    this.started = true;
    this.connect();
  }

  dispose() {
    if (this.disposed) return;

    this.disposed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.socket?.destroy();
    this.socket = undefined;
    this.reconcileCleared();
  }

  private connect() {
    if (this.disposed) return;

    this.buffer = '';
    this.epoch = undefined;
    this.configuredEpoch = undefined;
    this.expectedSequence = 0n;
    const socket = createConnection(this.options.socketPath);
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.setTimeout(
      this.options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS,
    );

    socket.on('data', (chunk: string) => {
      if (this.socket !== socket) return;
      this.acceptData(socket, chunk);
    });
    socket.on('timeout', () => socket.destroy());
    socket.on('error', () => undefined);
    socket.on('close', () => {
      if (this.socket !== socket) return;

      this.socket = undefined;
      this.reconcileCleared();
      this.scheduleReconnect();
    });
  }

  private acceptData(socket: Socket, chunk: string) {
    this.buffer += chunk;

    let newline = this.buffer.indexOf('\n');
    while (newline !== -1) {
      const frame = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (
        Buffer.byteLength(frame) > MAX_FRAME_BYTES ||
        !this.acceptFrame(socket, frame)
      ) {
        socket.destroy();
        return;
      }
      newline = this.buffer.indexOf('\n');
    }

    if (Buffer.byteLength(this.buffer) > MAX_FRAME_BYTES) socket.destroy();
  }

  private acceptFrame(socket: Socket, frame: string) {
    const match = FRAME_PATTERN.exec(frame);
    if (!match) return false;

    const version = match[1];
    const epoch = match[2];
    const rawSequence = match[3];
    const state = match[4];
    if (state !== 'pressed' && state !== 'released' && state !== 'cleared') {
      return false;
    }
    const sequence = BigInt(rawSequence);
    if (
      (this.epoch !== undefined && epoch !== this.epoch) ||
      sequence !== this.expectedSequence
    ) {
      return false;
    }

    this.epoch = epoch;
    this.expectedSequence += 1n;
    if (version === '3' && this.configuredEpoch !== epoch) {
      const shortcut = parseShortcut(
        this.options.shortcut ?? DEFAULT_SHORTCUT,
      );
      if (!shortcut) return false;
      socket.write(
        `CONFIG ${shortcut.modifierMask} ${shortcut.evdevCode}\n`,
      );
      this.configuredEpoch = epoch;
    }
    if (state !== this.state) {
      this.state = state;
      this.options.onTransition(state);
    }
    return true;
  }

  private reconcileCleared() {
    if (this.state === 'pressed') {
      this.options.onTransition('released');
    }
    if (this.state !== 'cleared') {
      this.state = 'cleared';
      this.options.onTransition('cleared');
    }
  }

  private scheduleReconnect() {
    if (this.disposed || this.retryTimer) return;

    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.connect();
    }, this.options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS);
    this.retryTimer.unref();
  }
}
