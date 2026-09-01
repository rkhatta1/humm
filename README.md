<div align="center">
  <img src="assets/logo.png" width="112" alt="Humm logo">
</div>

# humm

Minimal desktop dictation for Linux. Humm stays out of the way until a global
press-and-hold shortcut starts Dictation, then shows a small bottom-center
overlay and places the Final Transcript on the clipboard. Automatic Paste is
optional.

> Alpha software. GNOME 46 on Wayland is the currently tested desktop.

## Features

- global configurable press-and-hold shortcut;
- live Dictation overlay with Listening, Processing, Success, and Failure states;
- clipboard delivery and opt-in Automatic Paste;
- toggleable OpenRouter-powered Transcript Refinement with a searchable model picker and raw-text fallback;
- local transcript history with copy/delete controls;
- encrypted Sarvam and OpenRouter API key storage when the desktop keyring is available;
- background operation with a top-bar tray menu for **Open Humm** and **Quit**.

Audio and Partial Transcripts are never stored. Final Transcripts and settings
stay in Electron's local user-data directory. When Transcript Refinement is
enabled and configured, Final Transcript text is sent to OpenRouter before
delivery and local storage. Disabling it keeps Final Transcript delivery local
and removes the cleanup delay.

## Build and install from source

Humm currently targets systemd Linux desktops with Wayland, XWayland, and the
Remote Desktop portal. Install Node 24, pnpm 11, Rust 1.85 or newer, a C/C++
toolchain, `wl-copy`, GJS, AT-SPI 2, and the desktop portal first. Exact distro
packages and troubleshooting are in [docs/BUILDING.md](docs/BUILDING.md).

```bash
git clone https://github.com/rkhatta1/humm.git
cd humm
nvm use
corepack enable
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm lint
pnpm package
sudo ./scripts/install-linux.sh "$USER"
```

Log out and back in once after the first install so the narrow `humm` socket
group takes effect. Then launch `humm` from the application menu or terminal.

The installer does not add the desktop user to `input`. Keyboard device access
belongs only to the sandboxed `humm-shortcutd` system identity; the app connects
through a UID-authenticated Unix socket.

## Development

After installing the native daemon once:

```bash
nvm use
pnpm run setup:linux-sandbox
pnpm start
```

The setup command gives Electron's own Linux sandbox helper its required
`root:root 4755` ownership/mode. Re-run it if reinstalling Electron replaces
that helper. Humm never starts development with Chromium's sandbox disabled.

Store API keys from Humm's Settings pane in development and installed builds.
For compatibility, development can import `SARVAM_API_SUBSCRIPTION_KEY` and
`OPENROUTER_API_KEY` from an ignored `.env.local`; when secure storage is
available, Humm migrates them into the desktop keyring on startup.

Closing the window hides Humm. Use its top-bar icon to reopen it or quit it
fully. On vanilla GNOME, an AppIndicator/StatusNotifier extension is required;
Ubuntu enables one by default.

## Uninstall

```bash
sudo ./scripts/uninstall-linux.sh
```

The uninstaller preserves `/etc/humm` and local transcript/settings data.

## License

[MIT](LICENSE)
