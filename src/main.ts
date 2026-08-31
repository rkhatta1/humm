import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  screen,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';
import started from 'electron-squirrel-startup';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

import { HUMM_IPC_CHANNELS } from './dictation-contract';
import { ClipboardDelivery } from './main/clipboard-delivery';
import {
  DictationSession,
  type DictationUpdate,
} from './main/dictation-session';
import {
  createSecurityPolicy,
  getDictationReadiness,
  type RendererContext,
} from './main/security-policy';
import { SarvamRealtimeTransport } from './main/sarvam-realtime-transport';
import { ShortcutDaemonClient } from './main/shortcut-daemon-client';
import { ShortcutClearGate } from './main/shortcut-clear-gate';
import { createSystemClipboardWriter } from './main/system-clipboard-writer';
import { WaylandPortalPaste } from './main/wayland-portal-paste';
import { getOverlayBounds } from './main/overlay-window';

type SecurityPolicy = ReturnType<typeof createSecurityPolicy>;

let activeSecurityPolicy: SecurityPolicy | undefined;
let activeDictation:
  | { session: DictationSession; sender: WebContents }
  | undefined;
let activeShortcutClient: ShortcutDaemonClient | undefined;
let autoPasteEnabled = false;
let portalPaste: WaylandPortalPaste | undefined;
const shortcutClearGate = new ShortcutClearGate();

const SHORTCUT_SOCKET_PATH = '/run/humm-shortcutd.sock';
const clipboardDelivery = new ClipboardDelivery(
  createSystemClipboardWriter({
    waylandDisplay: process.env.WAYLAND_DISPLAY,
    electronWriteText: (text) => clipboard.writeText(text),
  }),
  async () => {
    await shortcutClearGate.wait();
    if (!portalPaste) {
      throw new Error('Automatic paste is unavailable');
    }
    return portalPaste.paste();
  },
);

if (started) {
  app.quit();
}

const loadLocalEnvironment = () => {
  if (app.isPackaged) return;

  try {
    process.loadEnvFile(path.join(app.getAppPath(), '.env.local'));
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT'
    ) {
      return;
    }

    throw error;
  }
};

const createPortalPaste = () => {
  if (!process.env.WAYLAND_DISPLAY) return undefined;

  return new WaylandPortalPaste({
    helperPath: app.isPackaged
      ? path.join(process.resourcesPath, 'wayland-portal-paste-helper.js')
      : path.join(
          app.getAppPath(),
          'src/main/wayland-portal-paste-helper.js',
        ),
  });
};

const disableAutoPaste = () => {
  autoPasteEnabled = false;
  portalPaste?.dispose();
  portalPaste = undefined;
};

const rendererContextFromIpc = (
  event: IpcMainInvokeEvent | IpcMainEvent,
): RendererContext => {
  const frame = event.senderFrame;

  return {
    webContentsId: event.sender.id,
    frameUrl: frame?.url ?? '',
    isTopLevel: frame !== null && frame === event.sender.mainFrame,
  };
};

const registerIpc = () => {
  ipcMain.handle(HUMM_IPC_CHANNELS.getReadiness, (event, ...args) => {
    if (!activeSecurityPolicy) {
      throw new Error('Humm renderer is unavailable');
    }

    activeSecurityPolicy.assertTrustedRenderer(rendererContextFromIpc(event));

    if (args.length !== 0) {
      throw new Error('Malformed readiness message');
    }

    return getDictationReadiness(
      process.env.SARVAM_API_SUBSCRIPTION_KEY,
    );
  });

  ipcMain.handle(HUMM_IPC_CHANNELS.setAutoPaste, async (event, ...args) => {
    if (!activeSecurityPolicy) {
      throw new Error('Humm renderer is unavailable');
    }

    activeSecurityPolicy.assertTrustedRenderer(rendererContextFromIpc(event));
    if (args.length !== 1 || typeof args[0] !== 'boolean') {
      throw new Error('Malformed automatic paste message');
    }
    if (!args[0]) {
      disableAutoPaste();
      return 'disabled';
    }

    const paste = portalPaste ?? createPortalPaste();
    if (!paste) return 'unavailable';
    portalPaste = paste;
    try {
      await paste.prepare();
      autoPasteEnabled = true;
      return 'ready';
    } catch {
      disableAutoPaste();
      return 'unavailable';
    }
  });

  ipcMain.handle(HUMM_IPC_CHANNELS.startDictation, async (event, ...args) => {
    if (!activeSecurityPolicy) {
      throw new Error('Humm renderer is unavailable');
    }

    activeSecurityPolicy.assertTrustedRenderer(rendererContextFromIpc(event));

    if (args.length !== 1) {
      throw new Error('Malformed Dictation message');
    }

    const { dictationId } =
      activeSecurityPolicy.parseDictationMessage(args[0]);

    if (activeDictation) {
      throw new Error('A Dictation is already active');
    }

    const subscriptionKey =
      process.env.SARVAM_API_SUBSCRIPTION_KEY?.trim();
    if (!subscriptionKey) {
      throw new Error('Dictation is unavailable');
    }

    const sender = event.sender;
    const session = new DictationSession({
      dictationId,
      transport: new SarvamRealtimeTransport(subscriptionKey),
      now: () => performance.now(),
      onUpdate: (update) => {
        if (
          activeDictation?.session !== session ||
          activeDictation.sender !== sender
        ) {
          return;
        }

        if (!sender.isDestroyed()) {
          sender.send(HUMM_IPC_CHANNELS.dictationUpdate, update);
        }

        void clipboardDelivery.accept(update, {
          autoPaste: autoPasteEnabled,
        });

        if (isTerminalUpdate(update)) activeDictation = undefined;
      },
    });

    activeDictation = { session, sender };
    await session.start();
  });

  ipcMain.handle(HUMM_IPC_CHANNELS.stopDictation, async (event, ...args) => {
    if (!activeSecurityPolicy) {
      throw new Error('Humm renderer is unavailable');
    }

    activeSecurityPolicy.assertTrustedRenderer(rendererContextFromIpc(event));

    if (args.length !== 1) {
      throw new Error('Malformed Dictation message');
    }

    const current = activeDictation;
    activeSecurityPolicy.parseKnownDictationMessage(
      args[0],
      current?.session.dictationId,
    );

    await current?.session.stop();
  });

  ipcMain.handle(HUMM_IPC_CHANNELS.failDictation, (event, ...args) => {
    if (!activeSecurityPolicy) {
      throw new Error('Humm renderer is unavailable');
    }

    activeSecurityPolicy.assertTrustedRenderer(rendererContextFromIpc(event));

    if (args.length !== 1) {
      throw new Error('Malformed Dictation failure');
    }

    const current = activeDictation;
    activeSecurityPolicy.parseKnownFailureMessage(
      args[0],
      current?.session.dictationId,
    );
    current?.session.failCapture();
  });

  ipcMain.on(HUMM_IPC_CHANNELS.dictationAudio, (event, ...args) => {
    try {
      if (!activeSecurityPolicy || args.length !== 1) return;

      activeSecurityPolicy.assertTrustedRenderer(rendererContextFromIpc(event));
      const current = activeDictation;
      const audio = activeSecurityPolicy.parseKnownAudioMessage(
        args[0],
        current?.session.dictationId,
      );
      current?.session.acceptAudio(
        audio.sequence,
        new Uint8Array(audio.pcm),
      );
    } catch {
      // One-way audio is rejected without logging speech data or disrupting IPC.
    }
  });
};

const isTerminalUpdate = ({ state }: DictationUpdate) =>
  state === 'completed' || state === 'failed';

const disposeActiveDictation = (sender?: WebContents) => {
  if (!activeDictation || (sender && activeDictation.sender !== sender)) {
    return;
  }

  const { session } = activeDictation;
  activeDictation = undefined;
  session.dispose();
};

const getRendererUrl = () => {
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    return new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL).href;
  }

  return pathToFileURL(
    path.join(
      __dirname,
      `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`,
    ),
  ).href;
};

const createPermissionContext = (
  webContents: WebContents | null,
  frameUrl: string,
  isTopLevel: boolean,
): RendererContext => ({
  webContentsId: webContents?.id ?? -1,
  frameUrl,
  isTopLevel,
});

const createWindow = async () => {
  const trustedRendererUrl = getRendererUrl();
  const getCurrentOverlayBounds = () =>
    getOverlayBounds(
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
    );
  const mainWindow = new BrowserWindow({
    ...getCurrentOverlayBounds(),
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    frame: false,
    fullscreenable: false,
    hasShadow: false,
    maximizable: false,
    minimizable: false,
    movable: false,
    resizable: false,
    show: false,
    skipTaskbar: true,
    transparent: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.setIgnoreMouseEvents(true);

  const securityPolicy = createSecurityPolicy({
    trustedWebContentsId: mainWindow.webContents.id,
    trustedRendererUrl,
  });
  activeSecurityPolicy = securityPolicy;

  const rendererSession = mainWindow.webContents.session;

  rendererSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const mediaTypes =
        'mediaTypes' in details ? (details.mediaTypes ?? []) : [];

      callback(
        securityPolicy.allowsMicrophone({
          ...createPermissionContext(
            webContents,
            details.requestingUrl,
            details.isMainFrame,
          ),
          permission,
          mediaTypes,
        }),
      );
    },
  );

  rendererSession.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin, details) =>
      securityPolicy.allowsMicrophone({
        ...createPermissionContext(
          webContents,
          details.requestingUrl ?? requestingOrigin,
          details.isMainFrame,
        ),
        permission,
        mediaTypes: details.mediaType ? [details.mediaType] : [],
      }),
  );

  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.on('will-frame-navigate', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('render-process-gone', () => {
    disposeActiveDictation(mainWindow.webContents);
  });

  mainWindow.on('closed', () => {
    disposeActiveDictation();
    disableAutoPaste();
    activeShortcutClient?.dispose();
    activeShortcutClient = undefined;
    if (activeSecurityPolicy === securityPolicy) {
      activeSecurityPolicy = undefined;
    }
  });

  await mainWindow.loadURL(trustedRendererUrl);
  mainWindow.showInactive();

  const shortcutClient = new ShortcutDaemonClient({
    socketPath: SHORTCUT_SOCKET_PATH,
    onTransition: (transition) => {
      if (transition === 'pressed') {
        shortcutClearGate.block();
        mainWindow.setBounds(getCurrentOverlayBounds(), false);
      }
      if (transition === 'cleared') {
        shortcutClearGate.clear();
        return;
      }
      if (!mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send(
          HUMM_IPC_CHANNELS.globalShortcut,
          transition,
        );
      }
    },
  });
  activeShortcutClient?.dispose();
  activeShortcutClient = shortcutClient;
  shortcutClient.start();
};

app.whenReady().then(() => {
  loadLocalEnvironment();
  registerIpc();
  return createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  disableAutoPaste();
  activeShortcutClient?.dispose();
  activeShortcutClient = undefined;
  disposeActiveDictation();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow();
  }
});
