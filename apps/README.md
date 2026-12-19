# Craft Apps

Every App in this directory is preinstalled with Craft. The host build precompiles each manifest
and its sources into the APK; users open Apps directly, with no catalog, download or installation
step. Host code lives under `src/` and Android code under `android/`.

## Layout

Paths below are relative to this `apps/` directory:

```
<id>/app.json           preinstalled identity, localized name and entry
<id>/main.tsx           App entry and runtime sources
craft-sdk.d.ts          the @craft/sdk API available to Apps
DEVELOPMENT.md          mini-App guide automatically injected into development runs
```

Settings, Development and Scheduled tasks use manifest-gated host capabilities through
`@craft/sdk`. Preinstalled Apps have no workspace
and cannot be uninstalled; Apps created by the coding agent still have workspaces, drafts and
release snapshots under `Documents/Craft/apps/<id>/`.

## Add a preinstalled App

1. Create `<id>/` following `CONTRACT.md` (entry `main.tsx`, styles and local modules).
2. Add `app.json` with a unique `id` matching the directory, localized `name`, `"system": true`,
   `permissions` and `entry`.
3. Run `npm ci && npm run typecheck` here, then `npm run build` at the repository root to type-check
   the host and precompile every preinstalled App.
4. Verify the App from the chat's Apps and tools panel on the Android emulator.
