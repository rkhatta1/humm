# Humm shortcut daemon

Linux-only, socket-activated evdev observer for Humm's global hold lifecycle.
It emits only Ctrl+Shift+Space's aggregate boolean state; it never grabs a
device or accepts client commands.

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

Only `CTRL+SHIFT+SPACE` is accepted. Either Ctrl and either Shift are valid,
but all three keys must be held on one keyboard. `ALLOWED_UID` is the desktop
user allowed to connect after the socket's `humm` group permission check.

Install the files under `packaging/linux/` using the distribution package
manager, add the intended desktop user to the narrow `humm` client group, then
enable `humm-shortcutd.socket`. Never add the desktop user to `input`; only the
static `humm-shortcutd` identity receives that supplementary group.

## Protocol

Each newline-delimited frame is an authoritative snapshot:

```text
2 <daemon-epoch> <monotonic-sequence> <pressed|released|cleared>
```

The daemon sends at least one frame per second. `released` ends Dictation as
soon as the chord breaks; `cleared` follows only after every participating Ctrl,
Shift, and Space key is up. It aggregates eligible udev-classified keyboards,
ignores repeats, reconciles `SYN_DROPPED`, and emits both states when a pressed
device disappears. It exits after its authenticated client disconnects,
closing every evdev descriptor.

The client must synthesize release on EOF, malformed data, epoch/sequence
discontinuity, or a three-second heartbeat timeout. Failure reconciliation
emits both `released` and `cleared` so downstream actions cannot remain blocked.
