import { constants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';

type PasteCommandComplete = (error?: Error) => void;

export type X11PasteCommand = (
  commandPath: string,
  args: readonly string[],
  complete: PasteCommandComplete,
) => void;

type X11PasteOptions = {
  commandPath?: string;
  checkExecutable?: (commandPath: string) => Promise<void>;
  resolveFocusedApp?: () => Promise<string | undefined>;
  runCommand?: X11PasteCommand;
};

const DEFAULT_COMMAND_PATH = '/usr/bin/xdotool';
const PASTE_ARGS = ['key', '--clearmodifiers', 'ctrl+shift+v'] as const;
const STANDARD_PASTE_ARGS = ['key', '--clearmodifiers', 'ctrl+v'] as const;
const STANDARD_PASTE_APPS = new Set(['chatgpt', 'codex']);

const checkExecutable = (commandPath: string) =>
  access(commandPath, constants.X_OK);

const resolveFocusedApp = async (commandPath: string) => {
  try {
    const pid = await new Promise<string>((resolve, reject) => {
      execFile(
        commandPath,
        ['getactivewindow', 'getwindowpid'],
        { encoding: 'utf8' },
        (error, stdout) => {
          if (error) reject(error);
          else resolve(stdout.trim());
        },
      );
    });
    if (!/^\d+$/.test(pid)) return undefined;

    const app = (await readFile(`/proc/${pid}/comm`, 'utf8')).trim();
    return app || undefined;
  } catch {
    return undefined;
  }
};

const runCommand: X11PasteCommand = (commandPath, args, complete) => {
  const child = spawn(commandPath, [...args], { stdio: 'ignore' });
  let completed = false;
  const completeOnce: PasteCommandComplete = (error) => {
    if (completed) return;
    completed = true;
    complete(error);
  };

  child.once('error', () => {
    completeOnce(new Error('X11 paste command failed'));
  });
  child.once('close', (code) => {
    completeOnce(
      code === 0 ? undefined : new Error('X11 paste command failed'),
    );
  });
};

export class X11Paste {
  private readonly commandPath: string;
  private readonly checkExecutable: (commandPath: string) => Promise<void>;
  private readonly resolveFocusedApp: () => Promise<string | undefined>;
  private readonly runCommand: X11PasteCommand;
  private ready = false;
  private disposed = false;

  constructor({
    commandPath = DEFAULT_COMMAND_PATH,
    checkExecutable: check = checkExecutable,
    resolveFocusedApp: resolve = () => resolveFocusedApp(commandPath),
    runCommand: run = runCommand,
  }: X11PasteOptions = {}) {
    this.commandPath = commandPath;
    this.checkExecutable = check;
    this.resolveFocusedApp = resolve;
    this.runCommand = run;
  }

  async prepare(): Promise<void> {
    if (this.disposed) throw new Error('X11 paste is disposed');
    if (this.ready) return;

    await this.checkExecutable(this.commandPath);
    if (this.disposed) throw new Error('X11 paste is disposed');
    this.ready = true;
  }

  async paste(): Promise<void> {
    if (!this.ready || this.disposed) {
      throw new Error('X11 paste is not ready');
    }

    const focusedApp = await this.resolveFocusedApp().catch(() => undefined);
    if (this.disposed) throw new Error('X11 paste is disposed');
    const pasteArgs = STANDARD_PASTE_APPS.has(focusedApp?.toLowerCase() ?? '')
      ? STANDARD_PASTE_ARGS
      : PASTE_ARGS;

    return new Promise((resolve, reject) => {
      this.runCommand(this.commandPath, pasteArgs, (error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  dispose() {
    this.disposed = true;
    this.ready = false;
  }
}
