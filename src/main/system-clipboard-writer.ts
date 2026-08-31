import { spawn } from 'node:child_process';

type ClipboardWriter = (text: string) => Promise<void>;
type ClipboardCommandComplete = (error?: Error) => void;
type WaylandClipboardCommand = (
  text: string,
  complete: ClipboardCommandComplete,
) => void;

type SystemClipboardWriterOptions = {
  waylandDisplay?: string;
  electronWriteText: (text: string) => void | Promise<void>;
  runWaylandClipboardCommand?: WaylandClipboardCommand;
};

const runWaylandClipboardCommand: WaylandClipboardCommand = (
  text,
  complete,
) => {
  const child = spawn('/usr/bin/wl-copy', [], {
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  let completed = false;
  const completeOnce: ClipboardCommandComplete = (error) => {
    if (completed) return;
    completed = true;
    complete(error);
  };

  child.once('error', () => {
    completeOnce(new Error('Wayland clipboard command failed'));
  });
  child.once('close', (code) => {
    completeOnce(
      code === 0
        ? undefined
        : new Error('Wayland clipboard command failed'),
    );
  });
  child.stdin.once('error', () => {
    completeOnce(new Error('Wayland clipboard command failed'));
  });
  child.stdin.end(text);
};

export const createSystemClipboardWriter = ({
  waylandDisplay,
  electronWriteText,
  runWaylandClipboardCommand: runWayland =
    runWaylandClipboardCommand,
}: SystemClipboardWriterOptions): ClipboardWriter => {
  if (!waylandDisplay) {
    return async (text) => {
      await electronWriteText(text);
    };
  }

  return (text) =>
    new Promise((resolve, reject) => {
      runWayland(text, (error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });
};
