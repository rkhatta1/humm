import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  nativeImage,
  safeStorage,
  screen,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

import {
  APP_IPC_CHANNELS,
  DEFAULT_APP_SETTINGS,
  isOpenRouterModelId,
  type AppSnapshot,
  type SaveSettingsCommand,
  type SaveSettingsResult,
} from './app-contract';
import { HUMM_IPC_CHANNELS } from './dictation-contract';
import { AppStateStore } from './main/app-state-store';
import { SnapshotDelivery } from './main/app-snapshot-delivery';
import { resolveApiKey } from './main/api-key-resolution';
import { ClipboardDelivery } from './main/clipboard-delivery';
import {
  DictationSession,
  type DictationUpdate,
} from './main/dictation-session';
import { getOverlayBounds } from './main/overlay-window';
import { listOpenRouterModels } from './main/openrouter-models';
import {
  createSecurityPolicy,
  getDictationReadiness,
  type RendererContext,
} from './main/security-policy';
import { SarvamRealtimeTransport } from './main/sarvam-realtime-transport';
import { ShortcutClearGate } from './main/shortcut-clear-gate';
import { ShortcutDaemonClient } from './main/shortcut-daemon-client';
import { createSystemClipboardWriter } from './main/system-clipboard-writer';
import { refineTranscript } from './main/transcript-refinement';
import { WaylandPortalPaste } from './main/wayland-portal-paste';
import { X11Paste } from './main/x11-paste';
import { parseShortcut } from './shortcut';

type SecurityPolicy = ReturnType<typeof createSecurityPolicy>;
type AutomaticPaste = {
  prepare(): Promise<void>;
  paste(): Promise<void>;
  dispose(): void;
};

const SHORTCUT_SOCKET_PATH = '/run/humm-shortcutd.sock';
const APP_STATE_FILE = 'state.json';

let overlaySecurityPolicy: SecurityPolicy | undefined;
let appSecurityPolicy: SecurityPolicy | undefined;
let overlayWindow: BrowserWindow | undefined;
let appWindow: BrowserWindow | undefined;
let tray: Tray | undefined;
let stateStore: AppStateStore | undefined;
let activeDictation:
  | { session: DictationSession; sender: WebContents }
  | undefined;
let activeShortcutClient: ShortcutDaemonClient | undefined;
let activeSubscriptionKey: string | undefined;
let activeOpenRouterApiKey: string | undefined;
let secureStorageAvailable = false;
let autoPasteEnabled = false;
let transcriptRefinementEnabled: boolean =
  DEFAULT_APP_SETTINGS.transcriptRefinementEnabled;
let transcriptRefinementModel: string =
  DEFAULT_APP_SETTINGS.transcriptRefinementModel;
let automaticPaste: AutomaticPaste | undefined;
let isQuitting = false;

const shortcutClearGate = new ShortcutClearGate();
const clipboardDelivery = new ClipboardDelivery(
  createSystemClipboardWriter({
    waylandDisplay: process.env.WAYLAND_DISPLAY,
    electronWriteText: (text) => clipboard.writeText(text),
  }),
  async () => {
    await shortcutClearGate.wait();
    if (!automaticPaste) throw new Error('Automatic paste is unavailable');
    return automaticPaste.paste();
  },
);

const loadLocalEnvironment = () => {
  if (app.isPackaged) return;
  try {
    process.loadEnvFile(path.join(app.getAppPath(), '.env.local'));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return;
    }
    throw error;
  }
};

const createAutomaticPaste = (): AutomaticPaste | undefined => {
  if (process.env.WAYLAND_DISPLAY) {
    return new WaylandPortalPaste({
      helperPath: app.isPackaged
        ? path.join(process.resourcesPath, 'wayland-portal-paste-helper.js')
        : path.join(app.getAppPath(), 'src/main/wayland-portal-paste-helper.js'),
    });
  }
  if (process.env.DISPLAY) return new X11Paste();
  return undefined;
};

const disableAutoPaste = () => {
  autoPasteEnabled = false;
  automaticPaste?.dispose();
  automaticPaste = undefined;
};

const applyAutoPaste = async (enabled: boolean) => {
  if (!enabled) {
    disableAutoPaste();
    return false;
  }
  const paste = automaticPaste ?? createAutomaticPaste();
  if (!paste) return false;
  automaticPaste = paste;
  try {
    await paste.prepare();
    autoPasteEnabled = true;
    return true;
  } catch {
    disableAutoPaste();
    return false;
  }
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

const assertAppRenderer = (event: IpcMainInvokeEvent | IpcMainEvent) => {
  if (!appSecurityPolicy) throw new Error('Humm app renderer is unavailable');
  appSecurityPolicy.assertTrustedRenderer(rendererContextFromIpc(event));
};

const assertOverlayRenderer = (event: IpcMainInvokeEvent | IpcMainEvent) => {
  if (!overlaySecurityPolicy) throw new Error('Humm overlay is unavailable');
  overlaySecurityPolicy.assertTrustedRenderer(rendererContextFromIpc(event));
};

const buildAppSnapshot = (): AppSnapshot => {
  if (!stateStore) throw new Error('Humm state is unavailable');
  const stored = stateStore.snapshot();
  return {
    history: stored.history,
    settings: {
      shortcut: stored.settings.shortcut,
      autoPaste: stored.settings.autoPaste,
      transcriptRefinementEnabled:
        stored.settings.transcriptRefinementEnabled,
      transcriptRefinementModel: stored.settings.transcriptRefinementModel,
      sarvamApiKeyConfigured: Boolean(activeSubscriptionKey),
      sarvamApiKeyStoredSecurely: Boolean(
        stored.settings.encryptedSarvamApiKey,
      ),
      openRouterApiKeyConfigured: Boolean(activeOpenRouterApiKey),
      openRouterApiKeyStoredSecurely: Boolean(
        stored.settings.encryptedOpenRouterApiKey,
      ),
      secureStorageAvailable,
    },
  };
};

const snapshotDelivery = new SnapshotDelivery<AppSnapshot>({
  getSnapshot: buildAppSnapshot,
  getTarget: () => {
    const window = appWindow;
    if (!window) return undefined;
    return {
      isAvailable: () => !window.webContents.isDestroyed(),
      send: (snapshot) =>
        window.webContents.send(APP_IPC_CHANNELS.snapshotChanged, snapshot),
    };
  },
});

const broadcastSnapshot = () => {
  snapshotDelivery.broadcast();
};

const restartShortcutClient = (shortcut: string) => {
  if (!overlayWindow || overlayWindow.webContents.isDestroyed()) return;
  const window = overlayWindow;
  const getCurrentOverlayBounds = () =>
    getOverlayBounds(
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
    );
  const client = new ShortcutDaemonClient({
    socketPath: SHORTCUT_SOCKET_PATH,
    shortcut,
    onTransition: (transition) => {
      if (transition === 'pressed') {
        shortcutClearGate.block();
        window.setBounds(getCurrentOverlayBounds(), false);
      }
      if (transition === 'cleared') {
        shortcutClearGate.clear();
        return;
      }
      if (!window.webContents.isDestroyed()) {
        window.webContents.send(HUMM_IPC_CHANNELS.globalShortcut, transition);
      }
    },
  });
  activeShortcutClient?.dispose();
  activeShortcutClient = client;
  client.start();
};

const parseSettingsCommand = (value: unknown): SaveSettingsCommand => {
  if (!isPlainObject(value)) throw new Error('Malformed settings message');
  if (
    Object.keys(value).some(
      (key) =>
        ![
          'shortcut',
          'autoPaste',
          'transcriptRefinementEnabled',
          'transcriptRefinementModel',
          'sarvamApiKey',
          'removeSarvamApiKey',
          'openRouterApiKey',
          'removeOpenRouterApiKey',
        ].includes(key),
    ) ||
    typeof value.shortcut !== 'string' ||
    typeof value.autoPaste !== 'boolean' ||
    typeof value.transcriptRefinementEnabled !== 'boolean' ||
    typeof value.transcriptRefinementModel !== 'string' ||
    ('sarvamApiKey' in value && typeof value.sarvamApiKey !== 'string') ||
    ('removeSarvamApiKey' in value &&
      typeof value.removeSarvamApiKey !== 'boolean') ||
    ('openRouterApiKey' in value &&
      typeof value.openRouterApiKey !== 'string') ||
    ('removeOpenRouterApiKey' in value &&
      typeof value.removeOpenRouterApiKey !== 'boolean')
  ) {
    throw new Error('Malformed settings message');
  }
  const shortcut = parseShortcut(value.shortcut);
  if (!shortcut) throw new Error('Use a modifier and one supported key');
  const transcriptRefinementModel = value.transcriptRefinementModel.trim();
  if (!isOpenRouterModelId(transcriptRefinementModel)) {
    throw new Error('Choose a valid OpenRouter model');
  }
  const sarvamApiKey =
    typeof value.sarvamApiKey === 'string'
      ? value.sarvamApiKey.trim()
      : undefined;
  if (sarvamApiKey && sarvamApiKey.length > 512) {
    throw new Error('Sarvam API key is too long');
  }
  const openRouterApiKey =
    typeof value.openRouterApiKey === 'string'
      ? value.openRouterApiKey.trim()
      : undefined;
  if (openRouterApiKey && openRouterApiKey.length > 512) {
    throw new Error('OpenRouter API key is too long');
  }
  return {
    shortcut: shortcut.canonical,
    autoPaste: value.autoPaste,
    transcriptRefinementEnabled: value.transcriptRefinementEnabled,
    transcriptRefinementModel,
    ...(sarvamApiKey ? { sarvamApiKey } : {}),
    ...(value.removeSarvamApiKey ? { removeSarvamApiKey: true } : {}),
    ...(openRouterApiKey ? { openRouterApiKey } : {}),
    ...(value.removeOpenRouterApiKey
      ? { removeOpenRouterApiKey: true }
      : {}),
  };
};

const saveSettings = async (
  command: SaveSettingsCommand,
): Promise<SaveSettingsResult> => {
  if (!stateStore) throw new Error('Humm state is unavailable');
  const previous = stateStore.snapshot().settings;
  const autoPasteReady = await applyAutoPaste(command.autoPaste);
  let status: SaveSettingsResult['status'] =
    command.autoPaste && !autoPasteReady ? 'auto-paste-unavailable' : 'saved';
  const storedSettings: Parameters<typeof stateStore.updateSettings>[0] = {
    shortcut: command.shortcut,
    autoPaste: autoPasteReady,
    transcriptRefinementEnabled: command.transcriptRefinementEnabled,
    transcriptRefinementModel: command.transcriptRefinementModel,
  };

  if (command.removeSarvamApiKey) {
    activeSubscriptionKey = undefined;
    storedSettings.sarvamApiKeyRemoved = true;
  } else if (command.sarvamApiKey) {
    if (!secureStorageAvailable) {
      status = 'secure-storage-unavailable';
    } else {
      const encrypted = await safeStorage.encryptStringAsync(command.sarvamApiKey);
      storedSettings.encryptedSarvamApiKey = encrypted.toString('base64');
      activeSubscriptionKey = command.sarvamApiKey;
    }
  }

  if (command.removeOpenRouterApiKey) {
    activeOpenRouterApiKey = undefined;
    storedSettings.openRouterApiKeyRemoved = true;
  } else if (command.openRouterApiKey) {
    if (!secureStorageAvailable) {
      status = 'secure-storage-unavailable';
    } else {
      const encrypted = await safeStorage.encryptStringAsync(
        command.openRouterApiKey,
      );
      storedSettings.encryptedOpenRouterApiKey = encrypted.toString('base64');
      activeOpenRouterApiKey = command.openRouterApiKey;
    }
  }

  await stateStore.updateSettings(storedSettings);
  transcriptRefinementEnabled = command.transcriptRefinementEnabled;
  transcriptRefinementModel = command.transcriptRefinementModel;
  if (previous.shortcut !== command.shortcut) {
    restartShortcutClient(command.shortcut);
  }
  const snapshot = buildAppSnapshot();
  return { snapshot, status };
};

const registerAppIpc = () => {
  ipcMain.handle(APP_IPC_CHANNELS.getSnapshot, (event, ...args) => {
    assertAppRenderer(event);
    if (args.length !== 0) throw new Error('Malformed snapshot message');
    return buildAppSnapshot();
  });

  ipcMain.handle(APP_IPC_CHANNELS.listOpenRouterModels, (event, ...args) => {
    assertAppRenderer(event);
    if (args.length !== 0) throw new Error('Malformed model catalog message');
    return listOpenRouterModels();
  });

  ipcMain.handle(APP_IPC_CHANNELS.saveSettings, async (event, ...args) => {
    assertAppRenderer(event);
    if (args.length !== 1) throw new Error('Malformed settings message');
    return saveSettings(parseSettingsCommand(args[0]));
  });

  ipcMain.handle(APP_IPC_CHANNELS.deleteTranscript, async (event, ...args) => {
    assertAppRenderer(event);
    if (args.length !== 1 || typeof args[0] !== 'string' || !stateStore) {
      throw new Error('Malformed transcript message');
    }
    await stateStore.deleteTranscript(args[0]);
    const snapshot = buildAppSnapshot();
    return snapshot;
  });

  ipcMain.handle(APP_IPC_CHANNELS.clearHistory, async (event, ...args) => {
    assertAppRenderer(event);
    if (args.length !== 0 || !stateStore) {
      throw new Error('Malformed history message');
    }
    await stateStore.clearHistory();
    const snapshot = buildAppSnapshot();
    return snapshot;
  });

  ipcMain.handle(APP_IPC_CHANNELS.copyTranscript, (event, ...args) => {
    assertAppRenderer(event);
    if (args.length !== 1 || typeof args[0] !== 'string' || !stateStore) {
      throw new Error('Malformed transcript message');
    }
    const transcript = stateStore.transcript(args[0]);
    if (!transcript) throw new Error('Transcript was not found');
    clipboard.writeText(transcript.text);
  });
};

const handleSessionUpdate = (
  update: DictationUpdate,
  session: DictationSession,
  sender: WebContents,
) => {
  if (
    activeDictation?.session !== session ||
    activeDictation.sender !== sender
  ) {
    return;
  }
  if (update.state === 'completed' && update.finalTranscript?.trim()) {
    void deliverCompletedDictation(update, session, sender);
    return;
  }
  if (!sender.isDestroyed()) {
    sender.send(HUMM_IPC_CHANNELS.dictationUpdate, update);
  }
  void clipboardDelivery.accept(update, { autoPaste: autoPasteEnabled });
  if (isTerminalUpdate(update)) activeDictation = undefined;
};

const getReadinessFromIpc = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => {
  assertOverlayRenderer(event);
  if (args.length !== 0) throw new Error('Malformed readiness message');
  return getDictationReadiness(activeSubscriptionKey);
};

const startDictationFromIpc = async (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => {
  assertOverlayRenderer(event);
  if (!overlaySecurityPolicy || args.length !== 1) {
    throw new Error('Malformed Dictation message');
  }
  const { dictationId } = overlaySecurityPolicy.parseDictationMessage(args[0]);
  if (activeDictation) throw new Error('A Dictation is already active');
  if (!activeSubscriptionKey) throw new Error('Dictation is unavailable');

  const sender = event.sender;
  const session = new DictationSession({
    dictationId,
    transport: new SarvamRealtimeTransport(activeSubscriptionKey),
    now: () => performance.now(),
    onUpdate: (update) => handleSessionUpdate(update, session, sender),
  });
  activeDictation = { session, sender };
  await session.start();
};

const stopDictationFromIpc = async (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => {
  assertOverlayRenderer(event);
  if (!overlaySecurityPolicy || args.length !== 1) {
    throw new Error('Malformed Dictation message');
  }
  const current = activeDictation;
  overlaySecurityPolicy.parseKnownDictationMessage(
    args[0],
    current?.session.dictationId,
  );
  await current?.session.stop();
};

const failDictationFromIpc = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => {
  assertOverlayRenderer(event);
  if (!overlaySecurityPolicy || args.length !== 1) {
    throw new Error('Malformed Dictation failure');
  }
  const current = activeDictation;
  overlaySecurityPolicy.parseKnownFailureMessage(
    args[0],
    current?.session.dictationId,
  );
  current?.session.failCapture();
};

const acceptAudioFromIpc = (event: IpcMainEvent, ...args: unknown[]) => {
  try {
    if (!overlaySecurityPolicy || args.length !== 1) return;
    assertOverlayRenderer(event);
    const current = activeDictation;
    const audio = overlaySecurityPolicy.parseKnownAudioMessage(
      args[0],
      current?.session.dictationId,
    );
    current?.session.acceptAudio(audio.sequence, new Uint8Array(audio.pcm));
  } catch {
    // Reject one-way audio without logging speech data or disrupting IPC.
  }
};

const registerDictationIpc = () => {
  ipcMain.handle(HUMM_IPC_CHANNELS.getReadiness, getReadinessFromIpc);
  ipcMain.handle(HUMM_IPC_CHANNELS.startDictation, startDictationFromIpc);
  ipcMain.handle(HUMM_IPC_CHANNELS.stopDictation, stopDictationFromIpc);
  ipcMain.handle(HUMM_IPC_CHANNELS.failDictation, failDictationFromIpc);
  ipcMain.on(HUMM_IPC_CHANNELS.dictationAudio, acceptAudioFromIpc);
};

const registerIpc = () => {
  registerAppIpc();
  registerDictationIpc();
};

const deliverCompletedDictation = async (
  update: DictationUpdate,
  session: DictationSession,
  sender: WebContents,
) => {
  const rawTranscript = update.finalTranscript?.trim();
  if (!rawTranscript) return;
  const finalTranscript = await refineTranscript(
    rawTranscript,
    activeOpenRouterApiKey,
    {
      enabled: transcriptRefinementEnabled,
      model: transcriptRefinementModel,
    },
  );
  if (
    isQuitting ||
    activeDictation?.session !== session ||
    activeDictation.sender !== sender
  ) {
    return;
  }

  const completedUpdate = { ...update, finalTranscript };
  activeDictation = undefined;
  if (!sender.isDestroyed()) {
    sender.send(HUMM_IPC_CHANNELS.dictationUpdate, completedUpdate);
  }
  void clipboardDelivery.accept(completedUpdate, {
    autoPaste: autoPasteEnabled,
  });
  void stateStore
    ?.addTranscript({
      id: update.dictationId,
      text: finalTranscript,
      createdAt: new Date().toISOString(),
    })
    .then(broadcastSnapshot);
};

const isTerminalUpdate = ({ state }: DictationUpdate) =>
  state === 'completed' || state === 'failed';

const disposeActiveDictation = (sender?: WebContents) => {
  if (!activeDictation || (sender && activeDictation.sender !== sender)) return;
  const { session } = activeDictation;
  activeDictation = undefined;
  session.dispose();
};

const getRendererUrl = (surface: 'overlay' | 'app') => {
  const url = MAIN_WINDOW_VITE_DEV_SERVER_URL
    ? new URL(MAIN_WINDOW_VITE_DEV_SERVER_URL)
    : pathToFileURL(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
      );
  url.searchParams.set('surface', surface);
  return url.href;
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

const guardRenderer = (window: BrowserWindow) => {
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-frame-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
};

const rendererPreferences = () => ({
  preload: path.join(__dirname, 'preload.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
});

const createOverlayWindow = async () => {
  const trustedRendererUrl = getRendererUrl('overlay');
  const getCurrentBounds = () =>
    getOverlayBounds(
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
    );
  const window = new BrowserWindow({
    ...getCurrentBounds(),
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
    webPreferences: { ...rendererPreferences(), backgroundThrottling: false },
  });
  overlayWindow = window;
  window.setIgnoreMouseEvents(true);
  const securityPolicy = createSecurityPolicy({
    trustedWebContentsId: window.webContents.id,
    trustedRendererUrl,
  });
  overlaySecurityPolicy = securityPolicy;

  const rendererSession = window.webContents.session;
  rendererSession.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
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
  guardRenderer(window);
  window.webContents.on('render-process-gone', () =>
    disposeActiveDictation(window.webContents),
  );
  window.on('closed', () => {
    disposeActiveDictation();
    if (overlayWindow === window) overlayWindow = undefined;
    if (overlaySecurityPolicy === securityPolicy) overlaySecurityPolicy = undefined;
  });

  await window.loadURL(trustedRendererUrl);
  window.showInactive();
  restartShortcutClient(buildAppSnapshot().settings.shortcut);
};

const showAppWindow = () => {
  if (!appWindow) return;
  if (appWindow.isMinimized()) appWindow.restore();
  appWindow.show();
  snapshotDelivery.refresh();
  appWindow.focus();
};

const createAppWindow = async () => {
  const trustedRendererUrl = getRendererUrl('app');
  const window = new BrowserWindow({
    width: 1120,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#111315',
    show: false,
    title: 'Humm',
    webPreferences: rendererPreferences(),
  });
  appWindow = window;
  const securityPolicy = createSecurityPolicy({
    trustedWebContentsId: window.webContents.id,
    trustedRendererUrl,
  });
  appSecurityPolicy = securityPolicy;
  guardRenderer(window);
  window.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    window.hide();
  });
  window.on('closed', () => {
    if (appWindow === window) appWindow = undefined;
    if (appSecurityPolicy === securityPolicy) appSecurityPolicy = undefined;
  });
  await window.loadURL(trustedRendererUrl);
};

const createTray = () => {
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'logo.png')
    : path.join(app.getAppPath(), 'assets/logo.png');
  const image = nativeImage.createFromPath(iconPath);
  tray = new Tray(image.resize({ width: 18, height: 18, quality: 'best' }));
  tray.setToolTip('Humm');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Humm', click: showAppWindow },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
  tray.on('click', showAppWindow);
};

const decryptStoredKey = async (encryptedKey: string | undefined) => {
  if (!encryptedKey || !secureStorageAvailable) return undefined;
  try {
    const decrypted = await safeStorage.decryptStringAsync(
      Buffer.from(encryptedKey, 'base64'),
    );
    const key = decrypted.result.trim();
    return key ? { key, shouldReEncrypt: decrypted.shouldReEncrypt } : undefined;
  } catch {
    return undefined;
  }
};

const encryptStoredKey = async (key: string) => {
  const encrypted = await safeStorage.encryptStringAsync(key);
  return encrypted.toString('base64');
};

const initializeSecureStorage = async () => {
  secureStorageAvailable = await safeStorage.isAsyncEncryptionAvailable();
  if (
    process.platform === 'linux' &&
    safeStorage.getSelectedStorageBackend() === 'basic_text'
  ) {
    secureStorageAvailable = false;
  }
  if (!stateStore) return;
  const settings = stateStore.snapshot().settings;
  const sarvamKey = await resolveApiKey({
    encryptedKey: settings.encryptedSarvamApiKey,
    environmentKey: process.env.SARVAM_API_SUBSCRIPTION_KEY,
    removed: settings.sarvamApiKeyRemoved ?? false,
    secureStorageAvailable,
    decrypt: decryptStoredKey,
    encrypt: encryptStoredKey,
  });
  const openRouterKey = await resolveApiKey({
    encryptedKey: settings.encryptedOpenRouterApiKey,
    environmentKey: process.env.OPENROUTER_API_KEY,
    removed: settings.openRouterApiKeyRemoved ?? false,
    secureStorageAvailable,
    decrypt: decryptStoredKey,
    encrypt: encryptStoredKey,
  });
  activeSubscriptionKey = sarvamKey.key;
  activeOpenRouterApiKey = openRouterKey.key;

  const encryptedSettings: Parameters<
    typeof stateStore.updateSettings
  >[0] = {};
  if (sarvamKey.encryptedKeyToPersist) {
    encryptedSettings.encryptedSarvamApiKey = sarvamKey.encryptedKeyToPersist;
  }
  if (openRouterKey.encryptedKeyToPersist) {
    encryptedSettings.encryptedOpenRouterApiKey =
      openRouterKey.encryptedKeyToPersist;
  }
  if (Object.keys(encryptedSettings).length > 0) {
    await stateStore.updateSettings(encryptedSettings);
  }
};

const bootstrap = async () => {
  loadLocalEnvironment();
  stateStore = await AppStateStore.open(
    path.join(app.getPath('userData'), APP_STATE_FILE),
  );
  transcriptRefinementEnabled =
    stateStore.snapshot().settings.transcriptRefinementEnabled;
  transcriptRefinementModel =
    stateStore.snapshot().settings.transcriptRefinementModel;
  await initializeSecureStorage();
  await applyAutoPaste(stateStore.snapshot().settings.autoPaste);
  if (stateStore.snapshot().settings.autoPaste !== autoPasteEnabled) {
    await stateStore.updateSettings({ autoPaste: autoPasteEnabled });
  }
  registerIpc();
  await createOverlayWindow();
  await createAppWindow();
  createTray();
  showAppWindow();
};

app
  .whenReady()
  .then(() => bootstrap())
  .catch((error) => {
    console.error('Humm failed to start:', error);
    app.quit();
  });

app.on('window-all-closed', () => undefined);

app.on('before-quit', () => {
  isQuitting = true;
  disableAutoPaste();
  activeShortcutClient?.dispose();
  activeShortcutClient = undefined;
  disposeActiveDictation();
  tray?.destroy();
  tray = undefined;
});

app.on('activate', showAppWindow);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;
