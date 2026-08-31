# Wayland global shortcut daemon

Status: IMPLEMENTED; Ctrl+Shift+Space live acceptance passed

## Live acceptance

The current Ctrl+Shift+Space chord was accepted on Ubuntu GNOME 46 Wayland on
2026-08-31. With Humm unfocused, the chord started and stopped one Dictation,
produced a Final Transcript, and allowed that transcript to be pasted into the
focused application. Ctrl alone no longer drives Humm.

Observed timeline for the accepted 16-second Dictation:

- first audio: 44.4 ms after press;
- first Partial Transcript: 2,073.9 ms after press;
- Final Transcript: 419.5 ms after release.

The installed system service socket-activated correctly. A forced daemon
`SIGKILL` while idle closed the client connection, systemd restarted the daemon,
and Electron reconnected. Closing Electron cleanly disconnected the client,
after which the daemon exited successfully and released all evdev descriptors.

## Scope

This slice adds one Linux global hold input to the existing Dictation lifecycle.
It stops before overlay or text insertion. Microphone capture remains in the
sandboxed renderer; provider credentials and Realtime Sessions remain in the
Electron main process.

## Modules and seams

- `native/shortcut-daemon/` is the privileged-input module. Its interface is a
  read-only Unix stream of authoritative shortcut-state frames. It never
  accepts commands and never emits device paths or non-shortcut events.
- `src/main/shortcut-daemon-client.ts` is the Electron adapter. Its interface is
  one `pressed | released | cleared` callback. It owns framing, validation,
  heartbeats, retries, and fail-safe release/clear reconciliation. Only press
  and release cross preload into the renderer; clear gates Automatic Paste.
- `src/preload.ts` exposes only the transition callback, without raw Electron
  event objects. Renderer sandboxing, context isolation, and disabled Node
  integration remain unchanged.
- `src/renderer.tsx` treats the global shortcut as another source for the
  existing `beginHold`/`endHold` lifecycle. It does not duplicate microphone or
  Dictation state machinery.

## Daemon behavior

The socket-activated daemon runs as static non-login user `humm-shortcutd`.
Only that identity joins `input`; desktop users join the separate `humm` socket
client group. The service has no root UID, capabilities, home access, or network
access. `DevicePolicy=closed` plus `DeviceAllow=char-input r` limits its cgroup;
normal device DAC still requires the daemon-only `input` membership.

The daemon opens `/dev/input/eventN` only while an authenticated client exists.
Eligibility requires processed udev `ID_INPUT_KEYBOARD=1`, configured-key
capability, and normal alphabet-key capabilities. It never calls `EVIOCGRAB`.

Hotplug is reconciled by polling processed udev state once per second. This
keeps the first production slice dependency-free and bounds add/remove latency
without persisting unstable event-node names. A libudev monitor remains a valid
later replacement if the one-second bound proves inadequate.

Chord state is tracked per open device and completed chords are aggregated
across keyboards. Either Ctrl and either Shift are valid, but Ctrl, Shift, and
Space must be held on one keyboard. Repeats are ignored. Removal, EOF, and read
failure remove that device's contribution. `SYN_DROPPED` discards events
through the next `SYN_REPORT`, then uses `EVIOCGKEY` to rebuild chord state.

## Socket contract

systemd owns `/run/humm-shortcutd.sock` as `root:humm` mode `0660`. The daemon
also checks `SO_PEERCRED` against the root-configured desktop UID and accepts one
read-only client.

Every newline-delimited frame is an authoritative snapshot:

```text
2 <daemon-epoch> <monotonic-sequence> <pressed|released|cleared>
```

A frame is sent at least once per second. `released` ends Dictation immediately
when the chord breaks. `cleared` follows only after every participating Ctrl,
Shift, and Space key is up, preventing synthetic input from inheriting physical
modifiers. The Electron adapter accepts only the exact version/epoch/sequence/
state grammar and suppresses duplicate heartbeats. EOF, input sent by a client,
malformed or oversized frames, sequence/epoch discontinuity, or three seconds
without data closes the stream and synchronously reconciles local state through
`released` to `cleared` before retrying.

## Configuration and installation

`/etc/humm/shortcutd.conf` must be root-owned mode `0640`. The parser rejects
unknown or duplicate fields. This slice accepts only:

```ini
SHORTCUT=CTRL+SHIFT+SPACE
ALLOWED_UID=<desktop numeric UID>
```

Packaging inputs live in `packaging/linux/`. They are not installed or enabled
automatically by the Electron development workflow. Installation must validate
that systemd resolves `char-input`, create the static identities, substitute the
intended desktop UID, install the release binary, and explicitly add that user
to `humm`—never `input`.

The security rationale and primary sources are in
`docs/codebase/wayland-shortcut-daemon-research.md`.

## Verification boundary

Automated tests prove aggregate edge suppression, device-loss release/clear,
private socket delivery/reconnection, ordered protocol parsing, heartbeat
reconciliation, and the Automatic Paste clear gate. Typecheck, lint, Rust
warnings, and Electron packaging verify the static integration.

Completed live:

1. Installed the daemon/systemd assets on Ubuntu GNOME 46.
2. Confirmed Ctrl+Shift+Space starts/stops Dictation while Humm is unfocused.
3. Confirmed daemon kill/restart/reconnect while idle and clean exit after the
   Electron client disconnects.

Remaining resilience acceptance:

1. Unplug a pressed external keyboard and kill the daemon while pressed; both
   must converge to release within three seconds.
2. Exercise repeated holds across both eligible keyboards.
