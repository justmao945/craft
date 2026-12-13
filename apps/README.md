# Craft Apps

Every App listed in Craft's Square lives in this directory of the Craft monorepo.
The Craft app does not bundle these works — it downloads the catalog and installs works from
the Craft repository over HTTPS. Host and native sources sit beside this directory for reference.

## Layout

Paths below are relative to this `apps/` directory (from the Craft root, prefix them with `apps/`):

```
catalog.json               every listed work: id, icon, tone, category, author,
                           localized name/description, releases
<id>/                      the App's sources (see CONTRACT.md)
craft-sdk.d.ts             the @craft/sdk storage API available to every App
scripts/                   bundler; projectCore.mjs mirrors the host's compile core
```

## Add a App

1. Create `<id>/` following `CONTRACT.md` (entry `main.tsx`, styles, i18n,
   `@craft/sdk` storage only, no other packages, no network).
2. Add the work to `catalog.json`: a unique `id` matching the directory, a lucide icon name,
   tone, category, author (you), localized `name`/`description`, and a first release.
3. `npm ci && npm run check` — type-checks every work and verifies each one bundles.
4. Commit sources and catalog together and open a pull request. CI runs the same check.

The Craft app clones the Craft monorepo onto the device (`Documents/Craft/apps/`): a work's
`apps/<id>/` directory IS its workspace, `apps/catalog.json` comes from fetched `upstream/master`,
and installing compiles the sources on device. Sync only fetches upstream and never merges into
local work; users can push linear local snapshots to their own backup repository. Once a PR lands
here, a sync makes the work available — no Craft app release needed.

## Update a App

Edit the sources, bump `releases` in `catalog.json` (newest first, localized note), run
`npm run check`, commit everything. Users get the update on the next sync.
