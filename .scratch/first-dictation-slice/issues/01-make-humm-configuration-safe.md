# 01 — Make Humm configuration-safe

**What to build:** Make Humm open safely with a clear readiness state, keeping provider credentials and privileged Electron capabilities outside the renderer. An unconfigured user can understand why Dictation is unavailable without the application crashing or exposing secrets.

**Blocked by:** None — can start immediately.

**Status:** CLOSED

- [x] With no Sarvam subscription key, Humm loads normally, shows a non-secret not-configured state, and disables Dictation initiation.
- [x] With a subscription key present, the renderer learns only that Dictation is available; it cannot read the credential through state, preload, IPC, logs, or bundled source.
- [x] The preload exposes a narrow typed contract with no general Electron or Node access.
- [x] IPC rejects untrusted web contents, non-top-level frames, malformed messages, and unknown Dictation identities.
- [x] Context isolation and sandboxing remain enabled, and Node integration remains disabled.
- [x] Microphone permission is limited to Humm's trusted renderer; unrelated permissions, external navigation, and new-window creation are denied.
- [x] Configuration and security behavior is covered at the highest practical public seam; typecheck and lint pass.
