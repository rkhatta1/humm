# App shell and local history

## Surfaces

Electron owns two renderer windows from the same lightweight Vite entry. The
entry dynamically imports a surface-specific module:

- `?surface=overlay` loads the non-interactive, always-on-top Dictation pill.
- `?surface=app` loads the interactive history and settings window.

Each window has an exact URL and `webContents` security policy. App IPC cannot be called by the overlay, and microphone IPC remains overlay-only.

Closing the app window hides it. The tray opens it again; only tray **Quit** or an application quit event terminates Humm.
The hidden renderer remains available and receives Transcript Ledger snapshot
broadcasts, so completed Dictations cannot leave its history stale. Tray reopen
also sends a fresh snapshot defensively, and an incoming snapshot never
replaces an unsaved Settings draft.

Linux tray support is pinned to Electron `43.5.0`, which fixes the upstream
GNOME/Wayland StatusNotifierItem regression present in earlier Electron 43
releases. The tray uses `assets/logo.png`, resized to the panel's small-icon
size at runtime.

## Local state

`src/main/app-state-store.ts` writes `${app.getPath('userData')}/state.json` atomically with mode `0600`. It stores:

- the latest 100 non-empty Final Transcripts;
- the configured modifier shortcut;
- Automatic Paste preference;
- Transcript Refinement preference;
- the selected OpenRouter refinement model;
- encrypted Sarvam and OpenRouter API key payloads or explicit removal markers.

Audio and Partial Transcripts are never stored. The renderer receives only whether a key is configured, never the key itself.

## Secure key storage

Humm uses Electron `safeStorage` asynchronous encryption. Linux `basic_text` is rejected as insecure; when secure desktop key storage is unavailable, the UI disables key entry and leaves environment-based configuration unchanged. When secure storage is available, legacy environment keys are encrypted into local state on startup so later launches do not depend on `.env.local`.

## Transcript Refinement

When Transcript Refinement is enabled and an OpenRouter key is configured, main sends only non-empty Final Transcript text to the user's selected OpenRouter model through the Chat Completions endpoint. `nvidia/nemotron-3.5-lightning:free` is the default. The conditional typeahead loads OpenRouter's current text-capable catalog through validated main-process IPC, caches it for the process lifetime, and keeps manual model-ID entry available if the catalog is unreachable. Reasoning is disabled and the request has an eight-second deadline. Disabling Refinement bypasses OpenRouter and immediately returns the raw Final Transcript. Empty, failed, timed-out, malformed, or suspiciously expanded responses also fall back to raw text. Main-process terminal logs report refinement start, completion metadata, skips, and fallback reasons without logging speech content or credentials.

Refinement completes before the successful update reaches the overlay, Clipboard Delivery, Automatic Paste, or Transcript Ledger. This keeps every successful consumer on one authoritative text value. Audio and Partial Transcripts never cross the OpenRouter boundary.

## Configurable shortcut protocol

Protocol v3 keeps the daemon's root-owned peer authorization while adding one validated `CONFIG <modifier-mask> <evdev-code>` command from the authorized desktop client. Device scanning begins only after configuration. The Electron client still accepts protocol v2, so the installed default chord remains usable during daemon upgrades.
