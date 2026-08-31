# Humm shortcut daemon

Linux-only, socket-activated evdev observer for Humm's global hold lifecycle.
It emits only one configured modifier chord's aggregate state and never grabs
a device. The authenticated desktop client supplies that chord once per
connection.

## Build and test

```bash
cargo test
cargo clippy --all-targets -- -D warnings
cargo build --release
```

The production binary is `/usr/lib/humm/humm-shortcutd`. It requires one
systemd-provided listening socket on file descriptor 3 and a root-owned
`/etc/humm/shortcutd.conf` with mode `0640`:

```ini
SHORTCUT=CTRL+SHIFT+SPACE
ALLOWED_UID=1000
```

The root-owned `SHORTCUT` value defines the installation default. The
authenticated desktop client can select a supported modifier-plus-trigger
chord for its session; every key in that chord must be held on one keyboard.
`ALLOWED_UID` is the desktop user allowed to connect after the socket's `humm`
group permission check.

The repository's canonical source installation is:

```bash
pnpm package
sudo ./scripts/install-linux.sh "$USER"
```

It installs the files under `packaging/linux/`, adds the intended desktop user
to the narrow `humm` client group, and enables `humm-shortcutd.socket`. Never
add the desktop user to `input`; only the static `humm-shortcutd` identity
receives that supplementary group.

## Protocol

Each newline-delimited frame is an authoritative snapshot:

```text
3 <daemon-epoch> <monotonic-sequence> <pressed|released|cleared>
```

After the initial frame, the client sends exactly one configuration command:

```text
CONFIG <modifier-mask> <evdev-trigger-code>
```

The daemon validates the modifier mask and trigger whitelist before opening
keyboard devices. Invalid or repeated configuration disconnects the client.

The daemon sends at least one frame per second. `released` ends Dictation as
soon as the chord breaks; `cleared` follows only after every participating
chord key is up. It aggregates eligible udev-classified keyboards, ignores
repeats, reconciles `SYN_DROPPED`, and emits both states when a pressed device
disappears. It exits after its authenticated client disconnects, closing every
evdev descriptor.

The client must synthesize release on EOF, malformed data, epoch/sequence
discontinuity, or a three-second heartbeat timeout. Failure reconciliation
emits both `released` and `cleared` so downstream actions cannot remain blocked.
