# Agent memory

## 2026-08-24 — Electron scaffold

- Stack: Electron Forge 7, Electron 43, Vite 8, TypeScript 7, React 19, Tailwind CSS 4, pnpm 11.
- `minimumReleaseAge: 21600` in `pnpm-workspace.yaml` enforces a 15-day maturity window for direct and transitive packages. Direct versions therefore mean "latest mature," not necessarily the registry's newest release.
- Oxlint replaces the Forge template's ESLint/typescript-eslint stack. typescript-eslint 8.x declares TypeScript support only below 6.1, so retaining it with TypeScript 7 would create an invalid peer graph.
- `@electron/fuses` remains on 1.8.0 because the latest Forge `plugin-fuses` 7.11.2 requires `@electron/fuses ^1`; v2 is not currently compatible.
- Renderer entry: `src/renderer.tsx`; Electron main entry: `src/main.ts`.
- Security baseline is explicit: sandbox enabled, context isolation enabled, Node integration disabled.
- Use Node 24.9.0 (`.nvmrc`). With local Node 26.5.0, Forge 7.11.2 exits during package finalization with code 0 but creates no `out/` artifact. Node 24 produces `out/humm-linux-x64` correctly.
- Vite 8 packaging currently emits an upstream Forge warning because Forge 7.11.2 still passes deprecated `inlineDynamicImports`; packaging succeeds.
- `.handoff/kivi-electron-first-slice.md` refers to `memory/kivi-linux.md`, but that source file was absent when the scaffold was created. Recover it before implementing Sarvam integration.

## 2026-08-24 — Dictation configuration/security seam

- Shared renderer contract: `src/dictation-contract.ts`; preload exposes only `window.humm.getReadiness()`.
- Main security policy: `src/main/security-policy.ts`; reuse its sender and Dictation identity validation when adding IPC channels.
- Development reads `.env.local` with `process.loadEnvFile`; packaged output does not contain that file. Never surface provider credentials through shared contracts or logs.
- Permission handling is deny-by-default and allows only top-level audio capture from the active trusted renderer.
- For Forge commands on this machine, put Node 24 first in `PATH`; invoking Node 24 while leaving Node 26 first for child scripts recreates the silent finalization/no-artifact failure.

## 2026-08-24 — Simulated Dictation seam

- `src/main/dictation-session.ts` owns the Dictation lifecycle, transcript authority, one-origin monotonic timeline, stale/post-terminal provider rejection, and terminal transport cleanup behind `start`, `stop`, and `dispose`.
- `src/main/simulated-provider-transport.ts` is the deterministic ticket 02 adapter. Ticket 04 should replace this adapter at the existing provider seam, not move provider protocol into IPC or renderer code.
- Start/stop are typed request-response IPC; updates are identity-bearing snapshots sent main-to-renderer. Preload wraps Electron events and never exposes their raw event objects.
- Main permits one active Dictation, validates trusted sender plus new/known UUID identity, and disposes active transport on window/application shutdown.
- Renderer pointer, Space, and Enter holds share one lifecycle. New presses replace the prior snapshot; mismatched and post-terminal updates are ignored.
- Ticket 02 verification: 7 tests, typecheck, lint, Node 24 package, packaged-content check, and live Electron pointer/Enter/Space flows all pass.

## 2026-08-24 — Ephemeral microphone PCM seam

- `src/renderer/microphone-capture.ts` owns one ephemeral `MediaStream`, Web Audio graph, and cleanup. `src/pcm-capture-worklet.ts` emits silent-output, provider-ready PCM without playing microphone audio.
- `src/audio/pcm.ts` is the pure conversion seam: channel averaging, streaming resampling to mono 16 kHz, signed little-endian linear16 encoding, and exact 640-sample/40 ms chunks.
- Preload audio is one-way and identity/sequence-bearing. `src/main/security-policy.ts` accepts only exact 1,280-byte chunks from the active top-level renderer and rejects stale, unknown, or malformed input without content logging.
- `DictationSession.acceptAudio` owns ordered delivery, a five-second/160,000-byte startup cap, in-order draining, first-audio timing, release latching, startup timeout cleanup, and non-error No Speech when release has no PCM.
- `SimulatedProviderTransport` remains only as the provider-side ticket 03 demo seam and now reacts to received PCM. Ticket 04 should replace it at `DictationProviderTransport`; capture, IPC, and PCM conversion should remain provider-agnostic.
- Ticket 03 verification: 20 tests, typecheck, lint, Node 24 package, packaged-content check, and packaged Electron fake-microphone checks for live/ended tracks, pointer drift, blur, release, first-audio, and forced capture failure all pass.

## 2026-08-31 — Wayland global hold feasibility

- GNOME 46's installed portal backend does not expose `org.freedesktop.portal.GlobalShortcuts`; Electron cannot supply Humm's global hold/release lifecycle here.
- A dependency-free Rust evdev observer in `.scratch/wayland-global-shortcut-prototype/` was verified on Wayland: Left Ctrl (`KEY_LEFTCTRL`, code 29) produced reliable ordered press/release pairs from `/dev/input/event3`.
- Direct evdev access currently requires root because keyboard devices are `root:input` mode `0660` and the user is not in the `input` group. Production work must explicitly minimize and document this privileged keyboard-access surface.

## 2026-08-31 — Wayland shortcut daemon slice

- `native/shortcut-daemon/` is a dependency-free Rust, systemd socket-activated evdev daemon. It runs as static `humm-shortcutd`; only that identity joins `input`.
- `/run/humm-shortcutd.sock` is `root:humm` mode `0660`; `SO_PEERCRED` also checks the root-configured desktop UID. The protocol is read-only version/epoch/sequence/state snapshots with one-second heartbeats.
- `src/main/shortcut-daemon-client.ts` validates the stream and synthesizes release on EOF, malformed/gapped data, or a three-second heartbeat timeout. Main → preload → renderer carries only `pressed | released` and reuses the existing Dictation hold lifecycle.
- The daemon checks processed udev keyboard classification plus evdev capabilities, polls hotplug once per second, ignores repeats, reconciles `SYN_DROPPED` with `EVIOCGKEY`, and releases state on device loss.
- Packaging inputs are under `packaging/linux/`. Canonical implementation note: `docs/codebase/wayland-shortcut-daemon.md`.
- Live acceptance later passed on GNOME 46 Wayland: unfocused physical Left Ctrl controlled a complete mixed English/Hinglish Dictation. First audio was 44.4 ms and Final Transcript arrived 419.5 ms after release. Forced idle daemon kill/restart/reconnect and clean daemon exit after Electron disconnect also passed.
- The reviewed daemon binary, static identities, root-owned config, and systemd units were installed locally; `humm-shortcutd.socket` remains enabled. The desktop user joined only `humm`, never `input`. Pressed device-loss/daemon-loss resilience remains a separate acceptance check.

## 2026-08-31 — Clipboard Delivery and shortcut chord

- `src/main/clipboard-delivery.ts` accepts authoritative Dictation updates and copies each non-empty successful Final Transcript at most once. Partial Transcripts, No Speech, and failures never replace clipboard content; write failures do not disrupt Dictation state.
- GNOME Wayland rejects Electron's normal clipboard ownership while Humm is unfocused: Electron reads its own write back, but independent `wl-paste` sees the prior clipboard. `src/main/system-clipboard-writer.ts` therefore sends transcript text only through stdin to `/usr/bin/wl-copy` on Wayland and retains Electron elsewhere.
- The evdev daemon trigger is now Ctrl+Shift+Space. Either Ctrl and either Shift are accepted, but the full chord must occur on one keyboard. The socket protocol and privilege boundary remain unchanged.
- Live acceptance passed with Humm unfocused: the chord completed Dictation and its Final Transcript pasted into another application. The installed daemon/config were updated; the socket remains enabled.
- Follow-up observation: speech begun immediately on chord press can lose roughly the first 0.5–1 second. Measure press → capture/provider readiness before choosing between a readiness indicator, pre-roll, or a capture-start root fix.

## 2026-08-31 — Automatic Paste

- Automatic Paste is an opt-in follow-up to Clipboard Delivery. `src/main/wayland-portal-paste.ts` owns a GJS `org.freedesktop.portal.RemoteDesktop` helper; only content-free commands cross its pipe, and paste failure preserves the copied transcript.
- The helper uses paced physical Linux keycodes and AT-SPI target detection: exact app name `Codex` gets Shift+Insert (42/110); every other app or lookup failure gets Ctrl+Shift+V (29/42/47). App names are used only for routing and are not retained or logged.
- Ghostty's failure was target semantics, not synthetic key identity: its Shift+Insert binding pastes primary selection, while Humm writes the normal clipboard. Routing Ghostty through Ctrl+Shift+V fixed it. Keep the chord pacing; it improves reliability elsewhere.
- The desktop user must start a fresh login session after joining `humm`. Launching Electron through `sg humm` makes descendants non-dumpable, causing the portal to reject them with `Unable to open /proc/<pid>/root`. A normal launch after group refresh supports both shortcut-daemon access and portal input.
- Automated verification covers copy-before-paste ordering, fallback behavior, helper lifecycle, target-aware keycode order/release/pacing, lint, type-check, 39 tests, and Node 24 packaging. Live Automatic Paste acceptance passed in Codex, Ghostty, and every other tested input.
- Failed live insertion was traced to paste firing after Space broke the Dictation chord but before physical Ctrl/Shift were released. Protocol v2 adds `cleared`; Dictation still ends on `released`, while `ShortcutClearGate` delays only portal paste until every participating chord key is up. Device/client loss reconciles through clear.
