# Kaiwu Craft mini-App development guide

This document and the bundled `@craft/sdk` declarations are the authoritative development contract.
They are injected automatically into every App development run. Do not ask for Kaiwu Craft host source and
do not try to read host implementation files.

## Workspace and entry

- One App owns one flat workspace. Its manifest is `app.json`; its entry is `main.tsx` and its styles
  are `styles.css`. Add small local `.ts` or `.tsx` modules only when they improve clarity.
- The entry mounts exactly one React root with
  `createRoot(document.getElementById('root')!).render(<App />)` and imports `./styles.css`.
- Available package imports: `react`, `react-dom/client`, `react/jsx-runtime`, `@craft/sdk`, and
  relative local modules. No other dependencies, network calls, external fonts or remote assets.
- Use the `file` tools for workspace changes, `build` to compile, and `preview` to inspect and test
  the real rendered App. Prefer one `preview` `sequence` call (click/input steps plus its final
  screenshot) for an interaction flow instead of separate click and screenshot rounds. Never
  substitute printed source for actual file edits.

## App icon

For every new App, design a simple, distinctive icon that expresses its purpose. Create `icon.svg`
and declare it in `app.json`:

```json
"icon": { "source": "icon.svg", "background": "#38B6A4" }
```

The host owns the tile size, corner mask and native rendering. Draw only the foreground artwork on a
`0 0 108 108` viewBox; `background` is `#RRGGBB` and defaults to `#7165E3`. Keep the mark legible at
24px and inside circular masks. Prefer one to five meaningful shapes over text or detail.

The compiler accepts static `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon` and `g`
elements, with plain colours, opacity, stroke widths/caps/joins and fill rules. Use absolute geometry;
`transform`, scripts, events, styles, text, images, links, gradients, filters and animations are not
supported. `build` reports invalid icons as diagnostics and does not save them. The exact compiled icon
is stored with each draft/release build; old Apps without one keep their initial fallback.

## API layering

Apps use only `@craft/sdk` for platform functionality. Never touch `Capacitor`, `CraftSystem`,
native action strings, or other `window.Craft*` bridge objects.

- `storage.get/set/remove`: available to every App. Every App and environment runs on its own
  origin, so its durable data is isolated by App id and by Draft/Release environment. Use it for
  all durable App data; do not use localStorage or indexedDB.
- `schedules.list`: read-only and restricted to the Tasks system App.
- `settings`: restricted to the Settings system App; it manages agent and model configuration, wallpapers and permissions.
- `development.snapshot`: restricted to the Development system App; it reads the host's current,
  simplified development feed. It is not an App-development API and must not be used in created Apps.

The complete TypeScript declarations follow this guide. Preserve those contracts instead of guessing
payloads or inventing native APIs.

## UI and behavior

- Mobile only, 360–430 CSS px wide. Follow system light/dark theme and Chinese/English locale.
- The host supplies only the floating More/Exit capsule and system-bar insets. Each App renders its
  own title and navigation, keeps the top-right capsule area clear (reserve at least 96 CSS px at
  the right and 52 CSS px for the title row), and avoids placing interactive controls underneath it.
  For inner pages, `window.craftSystemBack` may return true
  after handling Back; return false at the App root and clean up the callback on unmount.
- Use accessible labels and stable `data-testid` values for important controls. Tap targets at least
  44 px, input font size at least 16 px, and no clipped or overflowing text in either language.
- Load persisted state without flashing corrupt placeholder data. Validate stored values and provide
  a useful empty state. Every visible control must work; no stubs or demo buttons.
- Keep page theme colours in CSS custom properties with light/dark variants; decorative wallpaper
  and icon gradients may use fixed palettes. Use inline SVG for icons.
- Games and long-running animations should subscribe to `lifecycle` from `@craft/sdk`:
  `lifecycle.subscribe(state => ...)` reports `active` or `paused` immediately and whenever the host
  sheet opens, the App is backgrounded, the screen locks, or a system dialog steals focus. Pause the
  simulation, timers and audio on `paused`; on `active` clamp the first frame delta and do not resume
  audio without a user gesture. A playing game's `window.craftSystemBack` should pause first and
  return `true`; return `false` only when Back should leave the App. Persist progress with `storage`.

## Required development loop

1. Write a short Todo plan with one item in progress.
2. Implement complete behavior in the workspace.
3. Run `build`; fix every diagnostic.
4. Use `preview` screenshot/inspect plus real click/input flows for the changed behavior.
5. Update the Todo plan and report only checks actually executed. Publish only after build and the
   main flow succeed and the user approves. A later change request starts a fresh plan; completed
   steps from the previous request are archived when the new request begins.
