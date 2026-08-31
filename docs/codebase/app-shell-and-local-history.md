# App shell and local history

## Surfaces

Electron owns two renderer windows from the same Vite entry:

- `?surface=overlay` is the non-interactive, always-on-top Dictation pill.
- `?surface=app` is the interactive history and settings window.

Each window has an exact URL and `webContents` security policy. App IPC cannot be called by the overlay, and microphone IPC remains overlay-only.

Closing the app window hides it. The tray opens it again; only tray **Quit** or an application quit event terminates Humm.

Linux tray support is pinned to Electron `43.5.0`, which fixes the upstream
GNOME/Wayland StatusNotifierItem regression present in earlier Electron 43
releases. The tray uses `assets/logo.png`, resized to the panel's small-icon
size at runtime.

## Local state

`src/main/app-state-store.ts` writes `${app.getPath('userData')}/state.json` atomically with mode `0600`. It stores:

- the latest 100 non-empty Final Transcripts;
- the configured modifier shortcut;
- Automatic Paste preference;
- an encrypted Sarvam API key payload or an explicit removal marker.

Audio and Partial Transcripts are never stored. The renderer receives only whether a key is configured, never the key itself.

## Secure key storage

Humm uses Electron `safeStorage` asynchronous encryption. Linux `basic_text` is rejected as insecure; when secure desktop key storage is unavailable, the UI disables key entry and leaves environment-based configuration unchanged.

## Configurable shortcut protocol

Protocol v3 keeps the daemon's root-owned peer authorization while adding one validated `CONFIG <modifier-mask> <evdev-code>` command from the authorized desktop client. Device scanning begins only after configuration. The Electron client still accepts protocol v2, so the installed default chord remains usable during daemon upgrades.
