# Building Humm from source

## Supported baseline

- systemd-based Linux;
- GNOME Wayland with XWayland available;
- x86_64 tested; native arm64 builds are wired but not yet accepted;
- Node `24.9.0` (`.nvmrc`), pnpm `11.23.0`, Rust `1.85+`.

Humm uses XWayland for its Electron windows while retaining Wayland clipboard
and portal integration. The shortcut daemon reads evdev through a dedicated
system user because the installed GNOME portal does not expose the hold/release
lifecycle Humm needs.

## System dependencies

Ubuntu/Debian runtime and build dependencies:

```bash
sudo apt install build-essential fakeroot gjs gir1.2-atspi-2.0 \
  libsecret-1-0 wl-clipboard xdotool xdg-desktop-portal
```

Fedora runtime and build dependencies:

```bash
sudo dnf install @development-tools at-spi2-core gjs libsecret \
  rpm-build wl-clipboard xdotool xdg-desktop-portal
```

Install current Rust with [rustup](https://rustup.rs/) and Node 24 with your
preferred version manager. `corepack enable` supplies the pnpm version pinned
by `package.json`.

Activate `.nvmrc` before packaging. Forge currently exits successfully without
an artifact under Node 26, so Humm's package scripts reject any non-24 runtime.

## Build and verify

```bash
nvm use
corepack enable
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm lint
cargo test --locked --manifest-path native/shortcut-daemon/Cargo.toml
cargo clippy --locked --all-targets \
  --manifest-path native/shortcut-daemon/Cargo.toml -- -D warnings
pnpm package
```

`pnpm package` builds both the native daemon and Electron payload. Output is
written to `out/humm-linux-<arch>/`.

## Install the complete app

```bash
sudo ./scripts/install-linux.sh "$USER"
```

The installer:

- copies the app to `/opt/humm` and installs its launcher/desktop entry;
- installs `humm-shortcutd` and its systemd socket/service;
- creates the static `humm-shortcutd` identity and narrow `humm` client group;
- writes `/etc/humm/shortcutd.conf` for the selected desktop UID;
- enables `humm-shortcutd.socket`.

Log out and back in once after first install. Verify with:

```bash
id -nG | tr ' ' '\n' | grep '^humm$'
systemctl status humm-shortcutd.socket
humm
```

## Distro package artifacts

Electron Forge can produce app-only distro artifacts:

```bash
pnpm run make:deb
pnpm run make:rpm
```

The Debian maker needs `fakeroot`/`dpkg`; the RPM maker needs `rpm-build`.
These artifacts currently contain the desktop payload only; use the source
installer above for the complete alpha stack.

## Runtime setup

Open Humm and configure:

1. a Sarvam API subscription key;
2. the press-and-hold shortcut;
3. Automatic Paste, if desired.

The first Automatic Paste enablement asks the Wayland Remote Desktop portal for
keyboard permission. Secure API-key entry is unavailable when Electron can only
offer its insecure Linux `basic_text` storage backend; configure a Secret
Service-compatible desktop keyring instead.

## Troubleshooting

### No top-bar icon

Humm requires Electron `43.5.0+`; that release fixes a GNOME/Wayland tray
regression. Ensure an AppIndicator/StatusNotifier extension is enabled on
vanilla GNOME, then restart Humm.

### Development aborts with a `chrome-sandbox` permission error

```bash
pnpm run setup:linux-sandbox
pnpm start
```

Electron's SUID helper must be `root:root 4755` when the host cannot use the
namespace sandbox. Do not work around this with `--no-sandbox` or a system-wide
namespace-security change. A dependency reinstall can replace the helper, in
which case run the setup command again.

### Shortcut does nothing

```bash
id -nG
systemctl status humm-shortcutd.socket
journalctl -u humm-shortcutd.service -n 50 --no-pager
```

If `humm` is absent from the group list, log out and back in. Never add the
desktop account to `input`.

### Clipboard copy or Automatic Paste fails

On Wayland, confirm `/usr/bin/wl-copy`, `/usr/bin/gjs`, AT-SPI 2, and the
Remote Desktop portal are installed. Portal permission can be revoked in the
desktop Privacy settings and granted again by toggling Automatic Paste in
Humm. On X11, confirm `/usr/bin/xdotool` is installed.

### Reset local app state

Quit Humm first. On Linux, state normally lives at
`~/.config/humm/state.json`. Back it up before removing it; it contains local
Final Transcripts and encrypted settings.
