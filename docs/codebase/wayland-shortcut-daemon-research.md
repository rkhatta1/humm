# Wayland shortcut daemon: privilege and install model

Date: 2026-08-31

Status: research decision for the next implementation slice. This resolves the install/security questions; it does not approve overlay or text-insertion work.

## Decision

Use a socket-activated **system service running as a dedicated static, non-login user** such as `humm-shortcutd`. Put only that service identity—not the interactive user—in the distribution's existing `input` group. Keep the interactive user in a separate `humm` client group that grants access only to the daemon's event socket.

The daemon opens keyboard evdev nodes read-only, observes only one root-configured `KEY_*` code, and publishes aggregate `pressed`/`released` state over a pathname Unix stream socket. It must never receive microphone audio, transcript text, provider credentials, commands, or arbitrary key/device configuration from clients.

This is privilege separation, not elimination: membership in `input` lets the daemon process read more input data than it should semantically consume. The security boundary is therefore the small daemon process plus its systemd sandbox. Do not add the desktop user to `input`, use `0666`, or tag keyboards with `uaccess`.

## 1. Device discovery and hotplug

At startup, enumerate udev's `input` subsystem and retain event nodes that both:

1. have `ID_INPUT_KEYBOARD=1`; and
2. report `EV_KEY` plus the configured key through evdev capability queries.

The second check is authoritative for what the node can emit. The kernel exposes supported reports through sysfs and `EVIOCG*`, while udev's own `input_id` implementation derives `ID_INPUT_KEYBOARD` from key capability bits. [Linux input event codes](https://docs.kernel.org/input/event-codes.html), [systemd `input_id` source](https://github.com/systemd/systemd/blob/main/src/udev/udev-builtin-input_id.c)

Never call `EVIOCGRAB`. It makes the grabbing client the exclusive event recipient and would interfere with the desktop's normal keyboard path. [libevdev API — device grabbing](https://github.com/whot/libevdev/blob/master/libevdev/libevdev.h#L953-L975)

Subscribe to processed udev events for `input` before taking the initial inventory, then reconcile queued `add`, `change`, and `remove` events against that inventory. This ordering is a design recommendation to close the enumeration/monitor race; udev documents that it receives kernel add/remove/change events and publishes processed device data to subscribers, and its enumerator supports filtering by subsystem, properties, and attributes. [udev](https://www.freedesktop.org/software/systemd/man/latest/udev.html), [`sd_device_enumerator_new`](https://www.freedesktop.org/software/systemd/man/latest/sd_device_enumerator_new.html), [`udevadm monitor`](https://www.freedesktop.org/software/systemd/man/latest/udevadm.html#udevadm%20monitor%20%5Boptions%E2%80%A6%5D)

Do not persist `/dev/input/eventN` names: udev explicitly notes that kernel-assigned device names depend on discovery order. Re-evaluate eligibility on every add/change and close the old file descriptor on remove. [udev](https://www.freedesktop.org/software/systemd/man/latest/udev.html)

## 2. Service identity and device access

Install a static system user/group via `sysusers.d`, for example `humm-shortcutd:humm-shortcutd`, with no shell or home. systemd documents that `User=`/`Group=` select a system-service identity and recommends `sysusers.d` for creating static identities before service start. A static identity is preferable here because its device-group membership and audit identity are installation state, not transient state. [systemd.exec — User/Group Identity](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#User/Group%20Identity)

Recommended service controls:

- `User=humm-shortcutd`, `Group=humm-shortcutd`, `SupplementaryGroups=input`.
- No Linux capabilities: empty `CapabilityBoundingSet=` and `AmbientCapabilities=`, plus `NoNewPrivileges=yes`.
- `DevicePolicy=closed` and `DeviceAllow=char-input r`. The rule is defense in depth: `DeviceAllow=` constrains device access in the unit cgroup but does **not** grant filesystem DAC access, so the service still needs its `input` supplementary group. `char-input` covers current and future character devices in the kernel's `input` device group; unlike major/minor paths, device-group matching is intended for this case. It necessarily covers more than keyboards, so the daemon must still open only eligible event nodes. [systemd.resource-control — Device Access](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html#Device%20Access)
- Do not set `PrivateDevices=yes`; it removes physical devices. Use `ProtectSystem=strict`, `ProtectHome=yes`, private temporary/runtime state, and a minimal syscall policy after the evdev/udev calls are known. [systemd.exec — `PrivateDevices=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#PrivateDevices=), [systemd.exec — `ProtectSystem=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#ProtectSystem=)
- Do not set `PrivateNetwork=yes` while consuming udev netlink events: systemd documents that this disconnects host `AF_NETLINK` device-configuration events. Instead allow only `AF_UNIX` and `AF_NETLINK` with `RestrictAddressFamilies=`. [systemd.exec — `PrivateNetwork=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#PrivateNetwork=), [systemd.exec — `RestrictAddressFamilies=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#RestrictAddressFamilies=)

Validate `char-input` resolution during package installation on each supported distribution. If it does not resolve, fail installation rather than falling back to an unstable `/dev/input/eventN` allow-list or a permissive device policy.

A custom udev `GROUP=` rule could narrow the daemon's DAC access to nodes classified as keyboards, but a device node has one owning group and udev's `GROUP` assignment overrides the default. That may displace the distribution's `input` group and break existing raw-input consumers. This first slice therefore uses the dedicated daemon's `input` membership and semantic open filter; revisit a keyboard-only udev group only with an explicit compatibility decision. [udev — `OWNER`, `GROUP`, `MODE`](https://www.freedesktop.org/software/systemd/man/latest/udev.html#OWNER,%20GROUP,%20MODE)

## 3. Why not udev `uaccess` or logind `TakeDevice`

Do not add `TAG+="uaccess"` to keyboard nodes. systemd's shipped `70-uaccess.rules` intentionally grants that tag to selected user-facing devices but not keyboards, and its later seat rule applies the `uaccess` ACL helper to tagged devices. Adding keyboards would grant the active desktop user direct evdev access, defeating the daemon boundary. [systemd `70-uaccess.rules`](https://github.com/systemd/systemd/blob/main/rules.d/70-uaccess.rules.in), [systemd `73-seat-late.rules`](https://github.com/systemd/systemd/blob/main/rules.d/73-seat-late.rules.in)

Do not use logind `TakeDevice()` for this system daemon. It is available to the active session controller after `TakeControl()`, only one controller may own a session, and logind may asynchronously pause the device or report it `gone`. A desktop compositor already owns the session-controller role; a shortcut helper must not compete for or forcibly replace it. [org.freedesktop.login1 — Session methods and signals](https://www.freedesktop.org/software/systemd/man/latest/org.freedesktop.login1.html#Methods3)

## 4. Socket ownership and peer authentication

Use systemd socket activation with a filesystem pathname such as `/run/humm-shortcutd.sock`:

```ini
[Socket]
ListenStream=/run/humm-shortcutd.sock
SocketUser=root
SocketGroup=humm
SocketMode=0660
Accept=no
```

`SocketMode` defaults to `0666`, so it must be explicit. Keep `humm` separate from `input`: client authorization must never imply raw device access. systemd defines socket node ownership/mode directly, including automatic parent-directory creation. [systemd.socket — `SocketUser=`, `SocketGroup=`, `SocketMode=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.socket.html#SocketUser=)

Use a pathname socket, not Linux's abstract namespace. Linux enforces directory and socket permissions for pathname sockets, while abstract sockets have no meaningful ownership or mode. [unix(7) — Pathname socket ownership and permissions](https://man7.org/linux/man-pages/man7/unix.7.html)

After every `accept`, call `getsockopt(SOL_SOCKET, SO_PEERCRED)` and bind the connection to the returned UID/PID/GID. Linux returns the credentials in effect when the peer connected. Treat filesystem group access as the authorization decision; use the peer UID for per-user connection policy and auditing. Do not compare only the returned GID with `humm`, because a supplementary group can authorize the filesystem connection while another group remains the process's effective GID. [unix(7) — `SO_PEERCRED`](https://man7.org/linux/man-pages/man7/unix.7.html)

This cannot authenticate “the Humm executable” against another process running as the same UID. `/proc/PID/exe` checks would not repair that boundary reliably. Therefore the protocol must remain read-only and disclose only the configured key's boolean transitions. A same-UID process may observe those transitions, but must gain no control over devices, configuration, daemon lifecycle, or other key data.

## 5. Safe key configuration

Store one root-owned startup configuration at `/etc/humm/shortcutd.conf`, mode `0640`, group-readable only by `humm-shortcutd`. `ConfigurationDirectory=` maps system-unit configuration below `/etc`; the daemon should not own or write it. [systemd.exec — `ConfigurationDirectory=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#RuntimeDirectory=)

For this slice, accept exactly one symbolic kernel key name from a compiled allow-list, initially `KEY_LEFTCTRL`. Reject unknown fields, duplicate assignments, raw device paths, glob patterns, commands, socket paths, and out-of-range numeric codes. Load only at process start; a root-controlled edit plus service restart is the complete mutation path. The Linux UAPI defines `KEY_LEFTCTRL` as code 29 and bounds key codes with `KEY_MAX`; symbolic validation avoids silently accepting an unintended numeric event. [Linux `input-event-codes.h`](https://github.com/torvalds/linux/blob/master/include/uapi/linux/input-event-codes.h)

Never accept key configuration over the client socket. A future settings UI requires a separate authenticated administrative design and is outside this slice.

## 6. State, failure, and release behavior

Model state per open device, then emit only aggregate edges:

- EV_KEY value `1`: mark that device pressed.
- value `0`: mark that device released.
- value `2`: autorepeat; ignore it.
- Aggregate `pressed` is true while at least one eligible device reports the configured key down. Emit only `false -> true` and `true -> false` transitions.

These values and the stateful nature of evdev are kernel protocol guarantees. [Linux input event codes — EV_KEY](https://docs.kernel.org/input/event-codes.html#ev-key)

On open and after any uncertain state, query the current key bitmap rather than assuming released. On `SYN_DROPPED`, ignore events through the next `SYN_REPORT`, then use `EVIOCG*` to reconcile exactly as the kernel requires. On device removal, EOF, or permanent read error, delete that device's pressed contribution and emit `released` if the aggregate becomes false. [Linux input event codes — SYN_DROPPED](https://docs.kernel.org/input/event-codes.html#ev-syn)

Do not wait for a final key-up from a disappearing device. The kernel evdev implementation marks a removed client dead, wakes pollers with `EPOLLHUP|EPOLLERR`, and returns `-ENODEV`; the daemon's own per-device reconciliation is therefore mandatory. [Linux `evdev.c`](https://github.com/torvalds/linux/blob/master/drivers/input/evdev.c)

The wire protocol should contain a version, daemon epoch, monotonic sequence, current boolean state, and a periodic heartbeat. Immediately after connection, send an authoritative state snapshot. The Electron main-process adapter must synchronously reconcile to released before retrying on any EOF, protocol error, sequence gap, epoch change, or heartbeat timeout. A best-effort final `released` frame is useful during orderly shutdown, but socket closure—not that frame—is the dependable crash signal.

Add `WatchdogSec=` with daemon keep-alives and `Restart=on-failure`. The systemd watchdog terminates a service that misses its keep-alive deadline and can restart it, but restart is recovery only; the client's timeout/EOF rule is what prevents Dictation remaining active. [systemd.service — `WatchdogSec=` and `Restart=`](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#WatchdogSec=)

Slow or blocked clients must never stall evdev reads or heartbeats. Use bounded nonblocking output per connection and disconnect a client that cannot keep up; that client's mandatory EOF handling releases its local Dictation state.

Socket activation should keep the daemon stopped until an authorized client connects. Open evdev only after peer authentication, and close all input descriptors and exit after the last client disconnects. This minimizes the time during which any process can observe raw input.

## Implementation gate

Proceed only if the slice preserves these invariants:

- interactive users never receive `input` membership or direct keyboard-node ACLs;
- the daemon has no root UID, ambient capabilities, home access, network access, or writable configuration;
- only the configured key's aggregate boolean state crosses the socket;
- every loss of certainty converges to client-side `released` within a bounded timeout;
- no input events or peer credentials are persisted or logged beyond minimal diagnostics.
