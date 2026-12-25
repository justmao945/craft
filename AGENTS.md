# Craft — project working notes

Device-calibrated notes. Overview: `README.md`; App contract: `apps/DEVELOPMENT.md` + `apps/craft-sdk.d.ts`.
## Build & toolchain
```bash
export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
npm run build                  # runtime assets + tsc + vite
npm run lint                   # oxlint
npm run typecheck --prefix apps
npm test                       # node tests
npx cap sync android && (cd android && ./gradlew -q assembleDebug)
```
- APKs: `android/app/build/outputs/apk/{debug/app-debug.apk,release/app-release-signed.apk}`; remote SSH-only `git@github.com:justmao945/craft.git`; `developer.android.com` unreachable → use `https://developer.android.google.cn/` same path or proxy. Source file >**500 lines** (`wc -l`, comments included) → split by responsibility; moving code must not change behavior: run `npm run build` + `npm run lint` after a split.

## Layout
- `src/` (relative imports only): `app/` host shell, `components/` shared UI, `platform/` Capacitor/host I/O/speech/device/dev guide, `shared/` i18n/domain/schedules/wallpapers/contracts, `agent/` runtime, `compiler/` on-device esbuild, `runtime/` preview bundle (`@craft/sdk` impl). Android `app/craft/android/`: `store` (`CraftStore` facade), `core`, `system` (manifest-gated capabilities + wallpaper), `preview`, `bridge`, `schedule`, `agent`, `device`, `ui`, root `MainActivity`. `apps/<id>/`: only **Settings**, **Scheduled tasks**, **Development** preinstalled; no App Store/catalog/install pipeline/launcher/drawer.

## System Apps & SDK
- Contract `apps/DEVELOPMENT.md` + `apps/craft-sdk.d.ts` (exhaustive APIs; don't duplicate). `app.json`: `system: true`, `permissions`, `entry`; preinstalled Apps have no workspace, cannot be uninstalled or lose workspace sources. `scripts/build-runtime.mjs` compiles system Apps → `public/system-apps/` and bundles only guide + SDK declarations → `public/app-development/bundle.json`; host source never packaged.
- Apps import only `react`, `react-dom/client`, `react/jsx-runtime`, `@craft/sdk`, relative modules; no external packages. SDK: `storage` (all), `schedules.list` (read-only, Tasks `schedules`), `settings` (Settings `settings`), `development.snapshot` (Development `development`), manifest-gated in `SystemAppBridge`. Never expose Capacitor or `window.Craft*` to ordinary Apps; no second `CraftSchedule` JS interface; host emits typed `craft:system-action` to `src/app/systemActions.ts`.
- Host supplies only floating **More / Exit** capsule + system-bar insets; Apps render own title/nav, reserve ≥96 CSS px top-right + 52 CSS px title row, handle inner Back via `window.craftSystemBack` (`false` at root; clean up on unmount).

## Settings, wallpapers, providers
- `SettingsCapability` owns config + wallpapers. `agent-config.json`: provider keys, per-purpose routes (chat/development/scheduled runs/subagent; provider/model/effort), `compactionPercent`, `subagentConcurrency` (1–6/parent, default 3, extras queue; normalized in `src/shared/providers.ts` + native `ModelProviders`; absent → 3). Catalog/pricing there; adapters `src/agent/providers/`.
- Model edits autosave via synchronous `settings.saveConfig`: routes/effort/concurrency immediately; valid compaction ~400 ms debounce, flushed on blur/leave/unmount; invalid never save (inline error + Retry). Keys explicit-save per provider page (last cleared → signed-out).
- Wallpaper: `chatWallpaper.v1`; built-ins/image URI in `src/shared/wallpapers.ts` + `WallpaperStore.java`; `PickVisualMedia` → `WallpaperStore` private JPEG; WebViews intercept only exact wallpaper URL.

## Preview, navigation, rendering
- `MainActivity` hosts trusted chat WebView + isolated App WebViews (`PreviewRenderer`). `VisiblePreviewController` owns Back routing and recreates the App renderer after `onRenderProcessGone` (never reload dead renderer). Each App/env origin `https://<appId>.<env>.craft.local/` isolates storage; `PreviewHtml` CSP blocks network for ordinary Apps.
- Off-screen `build`/`preview`: separate `PreviewRenderer` per App id (`CraftPreviewPlugin.backgrounds`); probes address by `appId`, never fall back to visible page; a run closes only its App's background preview in `finally`.
- Back: visible App gets `window.craftSystemBack`; else `VisiblePreviewController` closes it. Hardware/overlay Back reaches chat as `craft:back`; `useBackGesture` dispatches top layer, else minimizes via `@capacitor/app`.
- `PreviewRenderer` settles queued `captureScreenshot`/`evaluateJs` callbacks with `null` on destroy/renderer-gone; never leave plugin calls unresolved.

## State, sessions, publishing
- Private state `files/craft-state/`: `craft.db` (events/snapshot/memory/schedules/settings), `contexts/<appId>.jsonl`, `work/{<appId>|new}.json`, `session.json`, `todos.json`, `agent-config.json`; user-visible workspaces/snapshots/builds/`apps.json` in `Documents/Craft`. `CraftStore.get` singleton; `CraftDatabase` applies schema on open; no legacy migration. Splash waits for bootstrap/storage gate or error.
- General context event-sourced in `craft.db` + derived snapshot; App work JSONL checkpointed. `AgentRuntime.run` snapshots before first model request + after every round; writes serialized. Compaction keeps newest ≥20k chars; cut in tool-call batch moves back to issuing assistant; `repairModelContext` drops orphan results/fills unanswered calls on restore. Only visible user/assistant dialogue enters memory.
- Work mailboxes: `Conversation` persists queued/active briefs + latest report; interrupted active brief requeued on load and resumed by `Conversations.resumePending` at bootstrap. `Conversation.send` archives prior plan only if every step completed; `AgentRuntime` queues external reports, flushes only at safe round boundaries (never between tool call/result). Confirmations FIFO in `Conversations`: App-session requests appear without overwriting existing card; cancel → `false`; parked not counted active; previews close only on new head card.
- Publish/rollback: `CraftStore.publish` writes release + draft pointers (`hasDraft` = differ); runtime records workspace hash per successful build, refuses publish if sources changed (failed builds clear it). Snapshots copy to `<appId>/snapshots/<id>/files` + `meta.json`; only complete snapshots with files listed. Rollback stages full copy before swap, verifies build exists; source-only/build-less restore sources only. Delete-workspace keeps release source snapshot; uninstall removes private state + whole App dir if no workspace survives; System Apps refuse both.

## Background, network, schedules
- Agent work: `foreground.setActive(true)` holds `AgentService` (dataSync FGS + `PARTIAL_WAKE_LOCK` + Running notification); `setActive(false, done)` posts page-worded completion when away, removes working notification, releases lock, stops service after 15s grace; Stop fires `agentStop`. POST_NOTIFICATIONS requested on first run (Android 13+). Notification launches: `MainActivity.notificationIntent` (`NEW_TASK|CLEAR_TOP|SINGLE_TOP`); schedule adds `scheduleId`.
- Background network (emulator API 35): service off → Android cuts sockets; service on → CapacitorHttp/native events/JS timers survive, rAF pauses. Model rounds use `CraftModelPlugin` native SSE (hidden/frozen chat gets chunks; stop disconnects). Model/web requests retry `NetworkError` via `withNetworkRetry`; provider errors not.
- `ChatWebView` keeps page visible/resumed + timers running while work active (JS/native events alive backgrounded/screen off) without forcing screen on; on work end restores real window visibility + pending pause/timer pause. `ChatHealthProbe` recreates bridge once/incident on DOM liveness failure unless working/App visible.
- Scheduled tasks: assistant `schedule` tool CRUDs `craft.db.schedules`; Tasks App read-only via manifest-gated `schedules`; new tasks need future `runAt`. `ScheduleAlarms` exact alarms (`USE_EXACT_ALARM` + `SCHEDULE_EXACT_ALARM`); reminders finish in broadcast; agent tasks use expedited WorkManager + temp FGS + fallback `runAt + 60s`; worker resolves saved `tasks` route provider/model/effort/endpoint from `ModelProviders` (`agent-config.json` cannot redirect decrypted key) + provider headers. Alarms + `MainActivity` startup resync (storage-gated); recurring advance from original time via `Calendar` (Jan 31→Feb 28→Mar 31, DST-safe).
- vivo iQOO Neo11 (OriginOS 17/Android 17): killed-process exact alarms need 应用信息 → 权限 → 所有权限 → **自启动** and 应用信息 → 电量 → 后台耗电管理 → **允许后台耗电**; with both, reminder posted 182–185 ms after due; without, frozen alarms didn't start Craft (fallback only next open). `health.background` becomes `verified` only after an alarm starts Craft.

## UI verification (emulator only)
- Shell: `export ANDROID_SERIAL=emulator-5554; ADB="adb -s emulator-5554"`; commands below use `$ADB`; phone uses `-s "$PHONE"` (Device tool, phone deploy). No browser harness; `npm run dev`/`preview` don't exist. Phone: formal APK only; no androidTest/Craft Test/instrumentation.
- AVD `craft` (Pixel 6/API 35): `ANDROID_AVD_HOME=$HOME/.config/.android/avd $ANDROID_SDK_ROOT/emulator/emulator -avd craft -no-window -gpu swiftshader_indirect -no-audio -no-snapshot-save`.
- Install/launch debug: `$ADB install -r android/app/build/outputs/apk/debug/app-debug.apk`; `$ADB shell appops set app.craft.android MANAGE_EXTERNAL_STORAGE allow`; `$ADB shell am force-stop app.craft.android && $ADB shell am start -n app.craft.android/.MainActivity`.
- Screenshots `$ADB exec-out screencap -p > /tmp/x.png`; taps are raw pixels (706-wide screenshot ×1.53 → 1080). After UI changes inspect three system Apps dark + both locales; verify background via `$ADB shell dumpsys activity services app.craft.android`, `$ADB shell dumpsys power` (`Craft:agent`), `$ADB shell dumpsys notification --noredact`.
- Devtools: `$ADB forward tcp:9222 localabstract:webview_devtools_remote_$($ADB shell pidof app.craft.android | cut -d' ' -f1)` → `http://127.0.0.1:9222/json`. Chat `https://localhost/`; visible system App `about:blank`; re-forward after install/restart.
- Gestures: `$ADB shell input swipe`; CDP touch slow/merges, can cancel long-press drags; horizontal swipe on Tasks must leave every scroll container at `scrollLeft = 0`. Theme `$ADB shell cmd uimode night yes|no`; per-App locale `$ADB shell cmd locale set-app-locales app.craft.android --locales zh-CN` (omit `--locales` = follow system); foreground app before judging.
- Agent-flow without a key: chat devtools stub `window.fetch` for `/chat/completions` with SSE + `usage`; dummy key via Settings bridge; composer via native textarea setter + `form.requestSubmit()`; `saveModelContext({lastSeq, jsonl})` injects snapshots. `$ADB shell input text` is ASCII-only (`%s` spaces; quotes may drop) — screenshot composer before sending.

## Device tool, phone deploy
- Device tool assistant-only: `status` no permission; calendar READ/WRITE_CALENDAR; contacts READ_CONTACTS; location FINE/COARSE. Dialogs use `ActivityResultContracts.RequestMultiplePermissions` in plugin `load()` (Capacitor doesn't deliver `handleRequestPermissionsResult` to `@CapacitorPlugin`); denial resolves `{granted:false}`, call rejects `PERMISSION_DENIED` → `deviceTools.ts` one request+retry; no foreground → `{granted:false, reason:'foreground'}`.
- Calendar: primary writable unless `calendarId`; all-day `yyyy-MM-dd` exclusive end; emulator rows need LOCAL sync-adapter account; `adb -s emulator-5554 emu geo fix <lon> <lat>`.
- Phone vivo iQOO Neo11 (Android 17/OriginOS 17), hardware serial `10CFB110MX000R3`; debug over USB or Wi-Fi on the same LAN; keep data with `install -r`. Set `PHONE` to one target:
  - USB (udev access): `export PHONE=10CFB110MX000R3`
  - Wi-Fi (already paired): `adb mdns services` → `adb connect <phone-ip>:<connect-port>` → `export PHONE=<phone-ip>:<connect-port>`
  - First-time Android 11+ pairing only (when no pairing exists): phone Developer options → Wireless debugging → Pair device with pairing code; `adb pair <phone-ip>:<pair-port>`, then `adb connect <phone-ip>:<connect-port>` (pairing and connect ports differ).
  - Wireless debugging ports are dynamic and can change when toggled/restarted; rediscover with `adb mdns services` or the phone's Wireless debugging page rather than pinning an old IP/port.
  - Verify identity (expect `10CFB110MX000R3`) with `adb -s "$PHONE" shell getprop ro.serialno` before installs or any invasive phone action.
- Phone Craft uses this machine's debug key (`debug.keystore` pass `android`); release must be signed with it:

```bash
export PATH=$JAVA_HOME/bin:$PATH
BUILD_TOOLS=$ANDROID_SDK_ROOT/build-tools/<version>
$BUILD_TOOLS/zipalign -f 4 android/app/build/outputs/apk/release/app-release-unsigned.apk /tmp/app-release-aligned.apk
$BUILD_TOOLS/apksigner sign --ks ~/.config/.android/debug.keystore --ks-pass pass:android --key-pass pass:android \
  --out android/app/build/outputs/apk/release/app-release-signed.apk /tmp/app-release-aligned.apk
adb -s "$PHONE" install -r android/app/build/outputs/apk/release/app-release-signed.apk
```

- Debug debuggable; phone devtools port **9333**: `adb -s "$PHONE" forward tcp:9333 localabstract:webview_devtools_remote_<pid>` (emulator **9222** above). Phone missing: `adb kill-server; adb start-server`. Unlock/accept phone install prompts; never install androidTest.

## Other
- Tests (`npm test`): context codec/repair/compaction, `planState` incl. completed-plan archive, `workspaceHash`, retry, `appIcon`, routes/legacy migration, subagent concurrency, Kimi wire/search/fetch, public search/reader, pricing (`costUnavailable`), usage quotas. `android/app/src/test` has no unit tests; native verified by `assembleDebug` + emulator.
- Persona/memory: `craft.db.settings` persona (`src/agent/personas.ts` presets re-read each general run); memory FTS4 (`memory_fts`) via `memory` tool; changes apply next message.
- `android:allowBackup="false"` keeps private `files/craft-state/` out of cloud backup. `res/*.xml` comments no `--`; `androidx.webkit.WebSettingsCompat` needs `androidx.webkit`; `res/layout` + legacy `config.xml` are Capacitor-generated — no unused layouts/drawables/colors.
- Commit with eval `commit` namespace: `d = await commit.draft(); await d.commit(subject, body)` — selects only lines edited this session. Shell-written files (`sed`, `mv`) appear untracked; `git add` first.
