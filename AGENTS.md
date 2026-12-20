# Craft — project working notes

Facts calibrated on device. Product overview: `README.md`; App authoring contract: `apps/DEVELOPMENT.md` and `apps/craft-sdk.d.ts`.

## Build / toolchain

```bash
export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
npm run build                  # runtime assets + tsc + vite
npm run lint                   # oxlint
npm run typecheck --prefix apps
npm test                       # node tests
npx cap sync android && (cd android && ./gradlew -q assembleDebug)
```

APK: `android/app/build/outputs/apk/{debug/app-debug.apk,release/app-release-signed.apk}`. Git remote is SSH only (`git@github.com:justmao945/craft.git`).

Android documentation: `developer.android.com` is not directly accessible here. Use `https://developer.android.google.cn/` with the same path or a proxy.

## Source file size

A source file passing **500 lines** (`wc -l`, comments included) starts getting split by responsibility; keep components, pure helpers, contracts and native layers separate. Do not churn files under 500 without a concrete reason. Moving code must not change behaviour; run `npm run build` and `npm run lint` after a split. Prefer targeted edits.

Current examples: `apps/schedules/` styles are split across `base.css`, `styles.css`, `states.css`; `PreviewRenderer` implements `SystemAppBridge.Host`; `AppSchedules` lives in `preview/` beside its renderer.

## Repository layout

Frontend modules under `src/` (relative imports only):

```
app/         host shell: App.tsx, conversations, presentation, recent apps, shell hooks, styles
components/  shared presentational UI (Composer, Conversation, Startup, Markdown, work views)
platform/    Capacitor plugins, host I/O, speech, device, bundled App development guide
shared/      i18n, domain types, schedules, wallpapers, development and model contracts
agent/       assistant runtime: model, tools, prompts, memory, plans, recovery
compiler/    on-device esbuild project compiler
runtime/     App preview runtime bundle (`@craft/sdk` implementation at build time)
```

Android packages under `android/app/src/main/java/app/craft/android/`: `store` (`CraftStore` facade over `AppRegistry/WorkspaceFiles/AppArtifacts/StateFiles/AppLifecycle/StoreIo`), `core`, `system` (manifest-gated Settings/Development capabilities + wallpaper store), `preview` (`PreviewRenderer`, `DesktopPreviewController`, `AppContainerView`, `PreviewHtml`, `AppSchedules`, `CraftPreviewPlugin`), `bridge` (Capacitor plugin + JS dispatch), `schedule`, `agent`, `device`, `ui`, and root `MainActivity`.

System Apps live under `apps/<id>/`: only **Settings**, **Scheduled tasks** and **Development** are preinstalled. There is no App Store, catalog, install pipeline, desktop launcher or drawer system.

## Preinstalled Apps and SDK

- `app.json` declares `id`, localized `name`, optional localized `description`, `system: true`, `permissions`, `entry`. Preinstalled Apps have no workspace and cannot be uninstalled or have workspace sources removed.
- `scripts/build-runtime.mjs` compiles every system App into `public/system-apps/<id>.json`, writes `public/system-apps/manifest.json`, and packages only `apps/DEVELOPMENT.md` + `apps/craft-sdk.d.ts` into `public/app-development/bundle.json`. Host source is never packaged for model inspection.
- Apps import only `react`, `react-dom/client`, `react/jsx-runtime`, `@craft/sdk` and relative local modules. Use inline SVG for icons; do not add external packages.
- Apps use `@craft/sdk` only: `storage`, `schedules.list`, `settings` (data/saveConfig/setWallpaper/pickWallpaper/balance), and `development.snapshot`. Never expose Capacitor or `window.Craft*` bridges to ordinary Apps.
- `SystemAppBridge` checks manifest permissions and dispatches Settings/Development capabilities. `AppSchedules` is a read-only bridge restricted to the `schedules` App id. The host emits typed `craft:system-action` events to `src/app/systemActions.ts`; Settings wallpaper actions are also persisted and mirrored to chat.
- The host supplies only the floating **More / Exit** capsule and system-bar insets in an opened App. Each App renders its own title/nav, reserves at least 96 CSS px top-right and 52 CSS px for the title row, and uses `window.craftSystemBack` for inner Back handling.
- The capsule's More button opens a bottom identity sheet (left-aligned App icon, name, `Craft 内置应用 · description`); no About/Feedback actions. Opening an App shows a same-background loading layer (App icon + spinner + “正在打开...”) until `PreviewRenderer` reports the first painted frame, then fades the page in.

## Wallpapers and Settings

- Setting key: `chatWallpaper.v1`, stored as JSON string or image object (`{ source: "image", uri: "https://craft.local/__wallpaper__" }`). Built-ins: `default`, `mist`, `sunset`, `forest`, `aurora`, `drift` (last two animated).
- Image picking uses Android's system `PickVisualMedia`; `WallpaperStore` downsizes/rotates to a private JPEG and both WebViews intercept only the exact wallpaper URL. Original photos can be deleted.
- `SettingsCapability` owns config and wallpapers. Model settings show the saved key's DeepSeek balance through `@craft/sdk.settings.balance()` (runtime fetch); the old native `setAgentConfig` JS bridge was removed in favor of `SettingsCapability`.

## Preview, navigation, rendering

- One `MainActivity` hosts the trusted chat WebView and an isolated App WebView (`PreviewRenderer`). `DesktopPreviewController` adds `AppContainerView` above chat, owns Back routing, and recreates the App renderer after `onRenderProcessGone` (never reload a dead renderer). `PreviewRenderer.destroy` removes both `CraftSchedule` and `CraftSystem` JS interfaces.
- Off-screen agent `build`/`preview` use a separate `PreviewRenderer` and destroy it in `finally` through `closeBackgroundPreview`.
- Back: visible App first gets `window.craftSystemBack`; otherwise `DesktopPreviewController` closes it. Hardware/overlay Back reaches chat as `craft:back` and `useBackGesture` dispatches the top layer, or minimizes via `@capacitor/app` when none.
- System bars use edge-to-edge with transparent bars; native converts insets to CSS variables for chat. Visible App containers use margin insets. `SystemBars` updates icon/bar colors on theme changes; UI thread posting is required for `WindowInsetsControllerCompat`.
- `PreviewRenderer` must settle queued `captureScreenshot`/`evaluateJs` callbacks with `null` when destroyed or renderer-gone; never leave plugin calls unresolved.

## Cold start and sessions

- Cold start: `SplashScreen.hide` only runs once bootstrap has restored storage/apps/config or reached the storage gate/error; `BootScreen` or `StorageGate` shows until then.
- Main agent writes `context.jsonl` at the end of every round (`afterRound` in `runLoop`); binding creates `conversation.json`.
- Compaction keeps the newest ≥20k chars verbatim and moves a cut inside a tool-call batch back to the assistant that issued it; orphan tool results cause provider 400s. `repairModelContext` drops orphan results and fills unanswered calls on restore. Compaction digests chain, and only visible user/assistant dialogue is indexed into memory.
- `CraftStore.publish` writes both release and draft pointers (`hasDraft` = they differ); `closePreview` before confirmation cards. Snapshots copy workspace files under `<appId>/snapshots/<id>/files` with `meta.json`; meta-only legacy snapshots stay hidden.
- Uninstall removes the release pointer/build and registry dates; workspace deletion removes sources, snapshots, draft, conversation and context. System Apps refuse both. There is no on-device git repo/remote/auth layer.

## Background, network, scheduled tasks

- While any agent works, `foreground.setActive(true)` holds `AgentService` (dataSync FGS + PARTIAL_WAKE_LOCK + Running notification). `setActive(false, done)` posts a completion notification with the page-worded `done` text when away, immediately removes the working notification, releases the wake lock, and stops the service after a 15s grace. Stop action fires `agentStop`; a run that held the service posts completion. POST_NOTIFICATIONS is requested on first run (Android 13+).
- Background network (emulator API 35): without the service Android cuts background sockets; with it CapacitorHttp, native events and JS timers survive, rAF pauses. Model rounds stream over `CraftModelPlugin` (native SSE) instead of WebView fetch, so a hidden/frozen chat document still receives chunks; stopping disconnects the request. Model/web requests retry `NetworkError` through `withNetworkRetry`; provider errors are not retried.
- Scheduled tasks: assistant `schedule` tool CRUDs `craft.db.schedules`; the Scheduled tasks App reads rows read-only through `AppSchedules`/`store.schedules`. `ScheduleAlarms` registers exact alarms (`USE_EXACT_ALARM` + `SCHEDULE_EXACT_ALARM`), reminders finish in the broadcast, agent tasks use expedited WorkManager with a temporary foreground service, plus a delayed fallback at `runAt + 60s`. Alarms + `MainActivity` startup resync rows; recurring schedules advance from the original scheduled time with `Calendar` (Jan 31 → Feb 28 → Mar 31, DST-safe).
- vivo iQOO Neo11 (OriginOS 17, Android 17): exact alarms from a killed process require 应用信息 → 权限 → 所有权限 → **自启动** and 应用信息 → 电量 → 后台耗电管理 → **允许后台耗电**. With both on, a killed-process reminder posted 182-185 ms after due; without them frozen alarms did not start Craft and fallback only ran on next open. `health.background` becomes `verified` only after an alarm proves it can start Craft.
- Notification launches use `MainActivity.notificationIntent` with `NEW_TASK|CLEAR_TOP|SINGLE_TOP`; schedule notifications pass the exact `scheduleId` extra. `ChatHealthProbe` recreates the chat bridge once per incident when DOM liveness fails, deferred while agents work or an App is visible.

## UI verification (Android emulator only)

- Never use a browser harness; `npm run dev`/`preview` do not exist. On the physical phone use only the formal APK; never install androidTest/Craft Test or run instrumentation on it.
- AVD `craft` (Pixel 6 / API 35): `ANDROID_AVD_HOME=$HOME/.config/.android/avd $ANDROID_SDK_ROOT/emulator/emulator -avd craft -no-window -gpu swiftshader_indirect -no-audio -no-snapshot-save`.
- Install/launch debug: `adb -s emulator-5554 install -r android/app/build/outputs/apk/debug/app-debug.apk`; `adb shell appops set app.craft.android MANAGE_EXTERNAL_STORAGE allow`; `adb shell am force-stop app.craft.android && adb shell am start -n app.craft.android/.MainActivity`.
- Screenshots `adb exec-out screencap -p > /tmp/x.png`; input taps are raw pixels (displayed 706-wide screenshot scales ×1.53 to 1080). State via `dumpsys activity` and `/storage/emulated/0/Documents/Craft/`.
- Devtools: `adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof app.craft.android | cut -d' ' -f1)` then `http://127.0.0.1:9222/json`. Chat is `https://localhost/`; a visible system App preview is `about:blank`. Re-forward after install/restart. Use CDP evaluation for reliable clicks/state; re-read coordinates after layout/keyboard changes.
- Real gestures use `adb shell input swipe`; CDP touch events are slow/merge on the emulator and can cancel long-press drags. Horizontal `swipe` on Scheduled tasks must leave every scroll container at `scrollLeft = 0`.
- Theme `adb shell cmd uimode night yes|no`; per-app language `adb shell cmd locale set-app-locales app.craft.android --locales zh-CN` (omit `--locales` to follow system). Bring the app to foreground before judging changes.
- Agent-flow tests without a real key: in chat devtools stub `window.fetch` for `/chat/completions` with SSE + `usage`, set a dummy key through the Settings bridge, drive the composer via native textarea setter + `form.requestSubmit()`. `saveModelContext({lastSeq, jsonl})` injects snapshots. `adb shell input text` is ASCII-only (`%s` for spaces; quotes may drop) — screenshot the composer before sending.
- Screenshot/inspect the three system Apps after UI changes; dark mode and both locales matter. Check `dumpsys activity services app.craft.android`, `dumpsys power` (`Craft:agent`) and `dumpsys notification --noredact` for background work.

## Device tool (phone capabilities)

`device` is assistant-only. `status` needs no permission; calendar needs READ/WRITE_CALENDAR, contacts READ_CONTACTS, location FINE/COARSE. Native: `CraftDevicePlugin` over `DeviceStatus/DeviceCalendar/DeviceContacts/DeviceLocation/DeviceTime`.

Permission dialogs use `ActivityResultContracts.RequestMultiplePermissions` registered in plugin `load()`; Capacitor does not deliver `handleRequestPermissionsResult` to `@CapacitorPlugin` classes. A denial resolves `{granted:false}`; the call rejects `PERMISSION_DENIED`, which `deviceTools.ts` turns into one request + retry; no foreground activity gives `{granted:false, reason:'foreground'}`.

Calendar writes use the primary writable calendar unless `calendarId` is given; all-day events use `yyyy-MM-dd` with an exclusive end. Emulator calendar/contact rows need a LOCAL sync-adapter account; `adb emu geo fix <lon> <lat>` sets location.

## Deploying to the phone

vivo iQOO Neo11 (Android 17 / OriginOS 17), serial `10CFB110MX000R3`; USB debugging is on and udev grants this user access. Use `adb -s 10CFB110MX000R3`; emulator is `emulator-5554`. Keep existing data with `adb install -r`. Phone Craft uses this machine's debug key (`ANDROID_USER_HOME=~/.config/.android`, `debug.keystore`, password `android`); release builds must be signed with it:

```bash
export PATH=$JAVA_HOME/bin:$PATH
BUILD_TOOLS=$ANDROID_SDK_ROOT/build-tools/<version>
$BUILD_TOOLS/zipalign -f 4 android/app/build/outputs/apk/release/app-release-unsigned.apk /tmp/app-release-aligned.apk
$BUILD_TOOLS/apksigner sign --ks ~/.config/.android/debug.keystore --ks-pass pass:android --key-pass pass:android \
  --out android/app/build/outputs/apk/release/app-release-signed.apk /tmp/app-release-aligned.apk
adb -s 10CFB110MX000R3 install -r android/app/build/outputs/apk/release/app-release-signed.apk
```

The debug build is debuggable (WebView devtools also work on the phone with `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`). If adb does not list the phone, restart the server (`adb kill-server; adb start-server`). Android install prompts may require unlocking the phone and accepting USB install; never install androidTest on the phone.

## Other

- Persona settings live in `craft.db.settings`; `src/agent/personas.ts` presets (default `warm` + `custom`) are re-read per general run and appended via `personaInstruction`. Memory FTS4 notes (`memory_fts`, `note:<id>`) are searched/merged via the `memory` tool; key `persona` is the only persona UI and changes apply next message.
- `res/*.xml` comments must not contain `--`. `androidx.webkit.WebSettingsCompat` needs `androidx.webkit`. `res/layout` and legacy `config.xml` are provided/generated by Capacitor; do not add unused layouts/drawables/colors.
- Commit with the eval `commit` namespace: `d = await commit.draft(); await d.commit(subject, body)` — it selects only lines edited this session. Files written by shell (`sed`, `mv`) appear untracked and need `git add` first if used.
