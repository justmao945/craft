# Square work contract (Craft)

## Goal
Author ONE finished App ("work") that ships inside Craft's Square. Users tap it to run it
as-is, or build on it with the coding agent. It must be a polished, complete, real app — not a demo stub.

## Files (create only these; never touch anything else in the repo)
```
apps/<id>/main.tsx      entry; must contain `import './styles.css'`
apps/<id>/styles.css    all styles
apps/<id>/*.ts(x)       optional extra modules (data, helpers) in the same folder
```
No files outside `apps/<id>/`, plus the work's own entry in `catalog.json`
(id, icon, tone, category, author, localized name/description, releases). A App's directory is
its workspace on device too: entry `main.tsx`, flat sources, styles in `styles.css`.

## Runtime (fixed by the host — violating any rule fails the build or the app)
- Entry ends with `createRoot(document.getElementById('root')!).render(<App />)`.
- Allowed imports ONLY: `'react'`, `'react-dom/client'`, `'react/jsx-runtime'`, `'@craft/sdk'`
  (plus relative imports inside `src/`). Anything else fails the build.
- `import { storage } from '@craft/sdk'`:
  `storage.get<T>(name, fallback): Promise<T>`, `storage.set(name, value): Promise<void>`,
  `storage.remove(name): Promise<void>`. JSON values only. The host namespaces keys per app and
  per environment (Draft and Release never share data). All persistent data MUST go through it
  (no localStorage/indexedDB).
- No network requests, no external fonts/images/CDNs, no other npm packages. Icons = inline SVG.
- `import { schedules } from '@craft/sdk'`: `schedules.list(): Promise<{ now: number; tasks: ScheduleTask[] }>`
  — the user's durable scheduled tasks (reminders and timed agent runs) with the outcome of their
  latest run, plus the device clock. The host injects this read-only data for the first-party
  `schedules` App only; any other App's call rejects with `Schedules are not available for this App`.
  Nothing a App does can create, change or cancel a task.
- React 19 + TypeScript. `tsc` enforces `noUnusedLocals` and `noUnusedParameters`.
- Host page: `<div id="root"></div>`, base CSS `html,body{margin:0;min-height:100%}` and
  `#root{min-height:100vh}`. Every App runs inside the host's system container: a native Header owns
  the centered App title, Back and Exit to desktop, and the content is already clear of system bars.
  Never add an App-level title bar, Back/Home control or safe-area padding. Internal views register
  `window.craftSystemBack = () => boolean`: handle the inner Back and return true, or return false
  at the App root; clean it up on unmount. Viewport meta is
  `width=device-width, initial-scale=1, viewport-fit=cover`.

## Behaviour rules
- UI language follows the system: `navigator.language.toLowerCase().startsWith('zh')` →
  Simplified Chinese, otherwise English. Every user-visible string exists in both languages
  through one small dictionary (empty states, validation messages, aria-labels included).
- Theme follows the system: colours are defined ONLY as CSS custom properties on `:root` and
  overridden inside `@media (prefers-color-scheme: dark)`. No colour literals elsewhere in the
  CSS and no colour literals in TSX. Text contrast ≥ 4.5:1 in both themes (secondary text too).
- Persistence is async: load on mount (neutral loading/empty state, never garbage), write on
  every change, fall back cleanly on missing or corrupt stored data. State survives restarts.
  Keys/values are versioned or defensive so bad data never crashes the app.
- Accessible and testable: every interactive control has a unique
  `data-testid="<id>-<thing>"` (kebab-case) and an `aria-label` when it has no visible text.
  Tap targets ≥ 44px. Input font-size ≥ 16px.
- Mobile only: 360–430 CSS px wide, no horizontal scrolling, long Chinese AND English strings
  both fit (English is longer — wrap or ellipsize, never overflow). No layout jump on load.
- UX: clear empty states, two-step inline confirmation for destructive actions (no
  `window.confirm`), disabled state for invalid input, immediate visual feedback, no dead buttons.
- Code: small focused components, no dead code, no TODOs, no console logging. ~150–300 lines of
  TSX is the target — tight, readable, no over-abstraction.

## Design language (identical across the six works)
- Font: `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Noto Sans CJK SC', Roboto, sans-serif`
- Radii: 16px cards, 12px inputs/buttons, 999px pills. Card = surface + 1px border + shadow
  `0 2px 8px rgba(0,0,0,.04)` (light) / none (dark).
- Type: no App-level page title (the system Header owns it), 16px section titles (600), 14–15px body, 12px secondary,
  `font-variant-numeric: tabular-nums` on numbers.
- Spacing: 4px grid, 16px page gutter, 14–16px card padding, 10–12px gaps.
- One accent per work (given in the task) for primary buttons, highlights and progress.
- Inline SVG icons: 20px, stroke 1.8, round caps/joins, `aria-hidden="true"`.

## Verification — run at the END, then fix and re-verify until clean
1. Type-check and build in THIS repository (your own folder must be clean):
   ```
   npm ci && npm run check
   ```
   `check` runs `tsc` and verifies every App bundles cleanly.
2. Verify on the Android emulator with the Craft app (there is NO browser preview or dev server; never use a browser):
   ```
   cd /home/just/Projects/craft
   export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
   npm run build && npx cap sync android && (cd android && ./gradlew assembleDebug -q)
   $ANDROID_SDK_ROOT/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
   $ANDROID_SDK_ROOT/platform-tools/adb shell am start -n app.craft.android/.MainActivity
   ```
   In the assistant, ask `Install <work> and open it` (the emulator must have a model API key); the
   assistant uses `square install` and `app open`. After installation, the drawer row also runs it. Drive every flow with real input
   (`adb shell input tap|text|keyevent`; `input text` is ASCII only, use `%s` for spaces) and
   read screenshots with `adb exec-out screencap -p > /tmp/<id>-1.png`. Reload by closing and
   running the work again to prove persistence; check `Documents/Craft/<app-id>/` storage when
   in doubt. Check both languages and both themes:
   `adb shell cmd uimode night yes|no`, `adb shell cmd locale set-app-locales app.craft.android --locales zh-CN`
   (without `--locales` it follows the system again; bring the app back to the front after each change).
   Look at every screenshot critically: broken layout, clipped text, misalignment, invisible text or
   unstyled elements must be fixed. Rebuild and re-verify after every fix.
3. Done = step 1 prints clean and every feature of the task works on the emulator in both languages and both themes.

## Non-goals
- Do not modify anything outside `apps/<id>/` and your `catalog.json` entry (no
  configs, scripts, package.json, other works, `craft-sdk.d.ts`). Do not change other works'
  sources.
- No tests, README or changelog. No placeholder content presented as real data: sample data may
  only be shown when the user has none (e.g. a built-in word list), never fake user records.
