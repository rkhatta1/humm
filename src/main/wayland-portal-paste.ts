import { spawn } from 'node:child_process';

type PortalCommand = 'prepare' | 'paste';
type PortalStatus = 'ready' | 'pasted';

export type PortalHelperProcess = {
  stdin: NodeJS.WritableStream;
  stdout: NodeJS.ReadableStream & {
    setEncoding(encoding: BufferEncoding): void;
  };
  once(event: 'error', listener: (error: Error) => void): unknown;
  once(event: 'exit', listener: (code: number | null) => void): unknown;
  kill(): boolean;
};

type WaylandPortalPasteOptions = {
  helperPath: string;
  spawnHelper?: (helperPath: string) => PortalHelperProcess;
};

type PendingCommand = {
  expectedStatus: PortalStatus;
  resolve: () => void;
  reject: (error: Error) => void;
};

const MAX_RESPONSE_BUFFER_BYTES = 4_096;

const spawnHelper = (helperPath: string): PortalHelperProcess =>
  spawn('/usr/bin/gjs', ['-m', helperPath], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });

export class WaylandPortalPaste {
  private readonly helperPath: string;
  private readonly spawnHelper: (helperPath: string) => PortalHelperProcess;
  private helper: PortalHelperProcess | undefined;
  private preparation: Promise<void> | undefined;
  private pending = new Map<number, PendingCommand>();
  private responseBuffer = '';
  private nextCommandId = 1;
  private ready = false;
  private disposed = false;

  constructor({
    helperPath,
    spawnHelper: startHelper = spawnHelper,
  }: WaylandPortalPasteOptions) {
    this.helperPath = helperPath;
    this.spawnHelper = startHelper;
  }

  prepare(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('Wayland portal paste is disposed'));
    }
    if (this.ready) return Promise.resolve();
    if (this.preparation) return this.preparation;

    this.preparation = this.request('prepare', 'ready')
      .then(() => {
        this.ready = true;
      })
      .catch((error: unknown) => {
        this.preparation = undefined;
        throw error;
      });
    return this.preparation;
  }

  paste(): Promise<void> {
    if (!this.ready || this.disposed) {
      return Promise.reject(new Error('Wayland portal paste is not ready'));
    }

    return this.request('paste', 'pasted');
  }

  dispose() {
    if (this.disposed) return;

    this.disposed = true;
    const helper = this.helper;
    this.reset(helper, new Error('Wayland portal paste is disposed'));
    helper?.kill();
  }

  private request(
    command: PortalCommand,
    expectedStatus: PortalStatus,
  ): Promise<void> {
    const helper = this.ensureHelper();
    const id = this.nextCommandId++;

    return new Promise((resolve, reject) => {
      this.pending.set(id, { expectedStatus, resolve, reject });
      helper.stdin.write(`${JSON.stringify({ id, command })}\n`, (error) => {
        if (!error) return;

        this.pending.delete(id);
        reject(new Error('Wayland portal helper is unavailable'));
      });
    });
  }

  private ensureHelper() {
    if (this.helper) return this.helper;

    const helper = this.spawnHelper(this.helperPath);
    this.helper = helper;
    this.responseBuffer = '';
    helper.stdout.setEncoding('utf8');
    helper.stdout.on('data', (chunk: string) => {
      if (this.helper === helper) this.acceptResponses(helper, chunk);
    });
    helper.once('error', () => {
      this.reset(helper, new Error('Wayland portal helper is unavailable'));
    });
    helper.once('exit', () => {
      this.reset(helper, new Error('Wayland portal helper exited'));
    });
    return helper;
  }

  private acceptResponses(helper: PortalHelperProcess, chunk: string) {
    this.responseBuffer += chunk;
    if (
      Buffer.byteLength(this.responseBuffer) > MAX_RESPONSE_BUFFER_BYTES
    ) {
      this.reset(helper, new Error('Malformed Wayland portal response'));
      helper.kill();
      return;
    }

    let newline = this.responseBuffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.responseBuffer.slice(0, newline);
      this.responseBuffer = this.responseBuffer.slice(newline + 1);
      if (!this.acceptResponse(line)) {
        this.reset(helper, new Error('Malformed Wayland portal response'));
        helper.kill();
        return;
      }
      newline = this.responseBuffer.indexOf('\n');
    }
  }

  private acceptResponse(line: string) {
    let response: unknown;
    try {
      response = JSON.parse(line);
    } catch {
      return false;
    }
    if (
      typeof response !== 'object' ||
      response === null ||
      !('id' in response) ||
      !('status' in response) ||
      !Number.isSafeInteger(response.id) ||
      typeof response.status !== 'string'
    ) {
      return false;
    }

    const pending = this.pending.get(response.id as number);
    if (!pending) return false;
    this.pending.delete(response.id as number);
    if (response.status !== pending.expectedStatus) {
      pending.reject(new Error('Wayland portal command failed'));
      return response.status === 'error';
    }

    pending.resolve();
    return true;
  }

  private reset(helper: PortalHelperProcess | undefined, error: Error) {
    if (helper && this.helper !== helper) return;

    this.helper = undefined;
    this.preparation = undefined;
    this.ready = false;
    this.responseBuffer = '';
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}
