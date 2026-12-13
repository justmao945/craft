# Craft Apps

Every App listed in Craft's Square lives in this directory of the Craft monorepo.
The Craft app bundles these works (catalog and sources) into its APK; installing compiles a work
on device. `apps/` contains only App runtime sources; host code is under `src/` and Android code
under `android/`.

## Layout

Paths below are relative to this `apps/` directory (from the Craft root, prefix them with `apps/`):

```
catalog.json               every listed work: id, icon, tone, category, author,
                           localized name/description, releases
<id>/ the App's sources (see CONTRACT.md)
craft-sdk.d.ts the @craft/sdk API available to every App
scripts/ bundler; projectCore.mjs mirrors the host's compile core
```
System Apps (`store/`, `settings/`, `schedules/`) also live here with an `app.json` declaring
`"system": true`. They are precompiled by the host's `scripts/build-runtime.mjs`, are not listed
in `catalog.json`, and cannot be uninstalled.

## Add a App

1. Create `<id>/` following `CONTRACT.md` (entry `main.tsx`, styles, i18n,
   `@craft/sdk` storage only, no other packages, no network).
2. Add the work to `catalog.json`: a unique `id` matching the directory, a lucide icon name,
   tone, category, author (you), localized `name`/`description`, and a first release.
3. `npm ci && npm run check` — type-checks every work and verifies each one bundles.
4. Commit sources and catalog together and open a pull request. CI runs the same check.

The Craft app bundles `apps/catalog.json` and every work's sources into the APK. Installing a work
compiles it on device and stores its workspace as plain files under `Documents/Craft/apps/<id>/`.
Once a PR lands here, the work becomes available in the next Craft build; there is no on-device
fetch, clone, sync, or backup repository.

## Update a App

Edit the sources, bump `releases` in `catalog.json` (newest first, localized note), run
`npm run check`, commit everything. Users get the update on the next Craft build.
