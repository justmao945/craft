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

Current examples: `apps/schedules/` styles are split across `base.css`, `styles.css`, `states.css`; `PreviewRenderer` implements `SystemAppBridge.Host`; `src/app/conversation.ts` holds one conversation while `src/app/conversations.ts` owns the registry, confirmation queue and work completion delivery.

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

Android packages under `android/app/src/main/java/app/craft/android/`: `store` (`CraftStore` facade over `AppRegistry/WorkspaceFiles/AppArtifacts/StateFiles/AppLifecycle/StoreIo`), `core`, `system` (manifest-gated Settings/Development/Schedules capabilities + wallpaper store), `preview` (`PreviewRenderer`, `VisiblePreviewController`, `AppContainerView`, `PreviewHtml`, `CraftPreviewPlugin`), `bridge` (Capacitor plugin + JS dispatch), `schedule`, `agent`, `device`, `ui`, and root `MainActivity`.

System Apps live under `apps/<id>/`: only **Settings**, **Scheduled tasks** and **Development** are preinstalled. There is no App Store, catalog, install pipeline, desktop launcher or drawer system.

## Preinstalled Apps and SDK

- `app.json` declares `id`, localized `name`, optional localized `description`, `system: true`, `permissions`, `entry`. Preinstalled Apps have no workspace and cannot be uninstalled or have workspace sources removed.
- `scripts/build-runtime.mjs` compiles every system App into `public/system-apps/<id>.json`, writes `public/system-apps/manifest.json`, and packages only `apps/DEVELOPMENT.md` + `apps/craft-sdk.d.ts` into `public/app-development/bundle.json`. Host source is never packaged for model inspection.
- Apps import only `react`, `react-dom/client`, `react/jsx-runtime`, `@craft/sdk` and relative local modules. Use inline SVG for icons; do not add external packages.
- Apps use `@craft/sdk` only: `storage`, `schedules.list`, `settings` (data/providers/saveConfig/setWallpaper/pickWallpaper/openApiKeyPage/balance), and `development.snapshot`. Never expose Capacitor or `window.Craft*` bridges to ordinary Apps.
- `SystemAppBridge` checks manifest permissions and dispatches Settings/Development/Schedules capabilities (`apps/schedules/app.json` declares `schedules`; `schedules.list` is read-only). No second `CraftSchedule` JS interface exists. The host emits typed `craft:system-action` events to `src/app/systemActions.ts`; Settings wallpaper actions are also persisted and mirrored to chat.
- The host supplies only the floating **More / Exit** capsule and system-bar insets in an opened App. Each App renders its own title/nav, reserves at least 96 CSS px top-right and 52 CSS px for the title row, and uses `window.craftSystemBack` for inner Back handling.
- The capsule's More button opens a bottom identity sheet (left-aligned App icon, name, `Craft 内置应用 · description`); no About/Feedback actions. Opening an App shows a same-background loading layer (App icon + spinner + “正在打开...”) until `PreviewRenderer` reports the first painted frame, then fades the page in.

## Wallpapers and Settings

- Setting key: `chatWallpaper.v1`, stored as JSON string or image object (`{ source: "image", uri: "https://craft.local/__wallpaper__" }`). Built-ins: `default`, `mist`, `sunset`, `forest`, `aurora`, `drift` (last two animated).
- Image picking uses Android's system `PickVisualMedia`; `WallpaperStore` downsizes/rotates to a private JPEG and both WebViews intercept only the exact wallpaper URL. Original photos can be deleted.
- `SettingsCapability` owns config and wallpapers. Settings keeps per-purpose model routes/options (Model page: chat, development, scheduled agent runs, subagent; each route has its own provider/model/effort) separate from per-provider API keys (Sign in page); keys, routes, `compactionPercent` and `subagentConcurrency` live in `agent-config.json`. Model edits auto-save through the synchronous `settings.saveConfig` bridge: route/effort/concurrency changes immediately, valid compaction input after a ~400ms debounce, flushed on blur/leave/unmount; invalid thresholds never save and the inline status exposes errors with Retry. API keys remain explicit saves on each provider detail page: signed-in with no edit shows only the signed-in pill (Login action hidden), signed-out shows Login (disabled while empty), and replacing/clearing shows Save/Save and remove; saving the last key empty returns to signed-out, with no saved toast. `subagentConcurrency` is a per-parent-session integer 1–6, default 3 (extra subagent tasks queue); `src/shared/providers.ts` and native `ModelProviders.subagentConcurrency` normalize it identically, and existing configs without it migrate to 3 without changing routes, keys or effort. Chat, scheduled assistant runs and App development can all invoke subagents; no subagent can delegate again or call `work`, and scheduled-task subagents have no tools. Provider details show API account info: `@craft/sdk.settings.balance()` reads the saved DeepSeek key's balance; `@craft/sdk.settings.usage()` reads OpenCode Go's 5-hour/weekly/monthly limits (`https://opencode.ai/inference/go/v1/usage`, runtime fetch; the system-App CSP allows `api.deepseek.com` and `opencode.ai`) and Kimi Code's plan quota (`https://api.kimi.com/coding/v1/usages`) via the manifest-gated native `settings:usage` request, returning `craft:usage-result` through `PreviewRenderer.notifyPage` (no WebView fetch). The old native `setAgentConfig` JS bridge was removed in favor of `SettingsCapability`.
- Model providers: `src/shared/providers.ts` is the provider/model catalog (DeepSeek `deepseek-flash`; OpenCode Go `deepseek-v4.1-flash`; Kimi Code `k3.1-pro` / `k3.2-flash`); every model defines its own context window, accepted efforts/default and (when officially published) list pricing. `src/agent/providers/` adapts chat wire compatibility, image attachments, web access and speech. `compat.ts` holds per-provider wire switches (reminder role vs merge, `tool_choice`, `reasoning_content` replay, empty tool-call content, cross-provider file-id placeholder); `image.ts` resizes attachments to omp's 1568px / 500 KiB / 200px-min defaults before DeepSeek Files upload or OpenCode/Kimi inline `image_url`. DeepSeek provides search/fetch, speech, Files image upload and balance; OpenCode Go (`opencode-go/deepseek-v4.1-flash`, wire id `deepseek-v4.1-flash`, `x-opencode-session` header) uses keyless public web search in `src/agent/providers/publicWeb/` (`engines.ts` Parallel MCP `web_search` and Exa MCP `web_search_exa` primary; Keenable public endpoint only as a rate-limited fallback; `mcp.ts` JSON-RPC/SSE transport; `results.ts` shaping/consensus merge; `reader.ts` local HTML reader). Kimi Code (OpenAI-compatible endpoint with `User-Agent` identity, `tool_choice`, `reasoning_content` replay and inline data-URL images) uses its own allowlisted services in `src/agent/providers/kimiWeb.ts`: POST `https://api.kimi.com/coding/v1/search` (`text_query`, `search_mode` links/context, `links_num`) and POST `https://api.kimi.com/coding/v1/fetch` (`{url}`, `Accept: text/markdown` with the saved Kimi Code key); fetch falls back to the local reader, which fetches the target URL without the Kimi key, and search never falls back to public engines. Kimi Code models are subscription models with no per-token list price and no published per-search price, so cost summaries omit a price and set `costUnavailable`; mixed CNY/USD usage stays separated in per-currency `costs` totals, never summed. The model-facing tool surface is unchanged (`web` with `search`/`read` actions). Native callers resolve endpoints, wire models, contexts, efforts and usage URLs from `ModelProviders` (allowlisted, never from stored config), and `CraftModelPlugin` sends provider headers.

## Preview, navigation, rendering

- One `MainActivity` hosts the trusted chat WebView and isolated App WebViews (`PreviewRenderer`). `VisiblePreviewController` adds `AppContainerView` above chat, owns Back routing, and recreates the App renderer after `onRenderProcessGone` (never reload a dead renderer). `PreviewRenderer.destroy` removes `CraftSystem`; every App and environment loads on its own origin (`https://<appId>.<env>.craft.local/`) so WebView storage is isolated. `PreviewHtml` applies a CSP that blocks network access for ordinary Apps.
- Off-screen agent `build`/`preview` use a separate `PreviewRenderer` per App id (`CraftPreviewPlugin.backgrounds`); probes address that renderer by `appId` and never fall back to the visible page. A run closes only its own App's background preview in `finally` through `closeBackgroundPreview`.
- Back: visible App first gets `window.craftSystemBack`; otherwise `VisiblePreviewController` closes it. Hardware/overlay Back reaches chat as `craft:back` and `useBackGesture` dispatches the top layer, or minimizes via `@capacitor/app` when none.
- System bars use edge-to-edge with transparent bars; native converts insets to CSS variables for chat. Visible App containers use margin insets. `SystemBars` updates icon/bar colors on theme changes; UI thread posting is required for `WindowInsetsControllerCompat`.
- `PreviewRenderer` must settle queued `captureScreenshot`/`evaluateJs` callbacks with `null` when destroyed or renderer-gone; never leave plugin calls unresolved.

## Cold start and sessions

- Cold start: `SplashScreen.hide` only runs once bootstrap has restored storage/apps/config or reached the storage gate/error; `BootScreen` or `StorageGate` shows until then.
- Private agent state lives under `files/craft-state/`: `craft.db` (conversation events, snapshot, memory, schedules, settings), `contexts/<appId>.jsonl` (App development context), `work/{<appId>|new}.json` (App work mailbox and latest report), `session.json`, `todos.json` and `agent-config.json`. User-visible workspaces, snapshots, builds and `apps.json` remain in `Documents/Craft`. `CraftStore.get` is the process-wide singleton; `CraftDatabase` applies the current schema when opened. No legacy storage or schema migration is kept: older layouts are not imported.
- General context is event-sourced in `craft.db` plus a derived snapshot; App work is checkpointed as JSONL. `AgentRuntime.run` persists a snapshot before the first model request and after every round; context writes are serialized. Compaction keeps the newest ≥20k chars verbatim and moves a cut inside a tool-call batch back to the assistant that issued it; `repairModelContext` drops orphan results and fills unanswered calls on restore. Only visible user/assistant dialogue is indexed into memory.
- App work mailboxes are durable: `Conversation` persists queued briefs, the active brief and the latest report; an interrupted active brief is re-queued on load and resumed by `Conversations.resumePending` at bootstrap. `Conversation.send` archives a previous plan whose every step is completed before starting a new brief, so secondary development starts with a fresh visible plan. External work reports are queued by `AgentRuntime` and flushed only at safe round boundaries, never between a tool call and its result.
- Confirmations are a FIFO queue owned by `Conversations`: App-session requests appear in the assistant chat without overwriting an existing card, cancellation resolves `false`, and a parked confirmation stops counting as active work. They no longer close visible previews except when a new head card appears.
- `CraftStore.publish` writes both release and draft pointers (`hasDraft` = they differ); the runtime records a workspace content hash with every successful build and refuses to publish if sources changed (failed builds clear it). Snapshots copy workspace files under `<appId>/snapshots/<id>/files` with `meta.json`; only complete snapshots carrying files are listed.
- Rollback stages a full copy before swapping the workspace, verifies a target build still exists, and treats source-only or build-less snapshots as source restores that never change the release. Delete-workspace keeps the installed release's source snapshot; uninstall removes private state and the whole App directory when no workspace survives. System Apps refuse both. There is no on-device git repo/remote/auth layer.

## Background, network, scheduled tasks

- While any agent works, `foreground.setActive(true)` holds `AgentService` (dataSync FGS + PARTIAL_WAKE_LOCK + Running notification). `setActive(false, done)` posts a completion notification with the page-worded `done` text when away, immediately removes the working notification, releases the wake lock, and stops the service after a 15s grace. Stop action fires `agentStop`; a run that held the service posts completion. POST_NOTIFICATIONS is requested on first run (Android 13+).
- Background network (emulator API 35): without the service Android cuts background sockets; with it CapacitorHttp, native events and JS timers survive, rAF pauses. Model rounds stream over `CraftModelPlugin` (native SSE) instead of WebView fetch, so a hidden/frozen chat document still receives chunks; stopping disconnects the request. Model/web requests retry `NetworkError` through `withNetworkRetry`; provider errors are not retried.
- Scheduled tasks: assistant `schedule` tool CRUDs `craft.db.schedules`; the Scheduled tasks App reads rows read-only through the manifest-gated `schedules` capability. New tasks require a future `runAt`. `ScheduleAlarms` registers exact alarms (`USE_EXACT_ALARM` + `SCHEDULE_EXACT_ALARM`), reminders finish in the broadcast, agent tasks use expedited WorkManager with a temporary foreground service, plus a delayed fallback at `runAt + 60s`; the worker resolves the saved `tasks` route's provider/model/effort and endpoint from `ModelProviders` (`agent-config.json` cannot redirect the decrypted key) and sends provider headers. Alarms + `MainActivity` startup resync rows (gated on storage access); recurring schedules advance from the original scheduled time with `Calendar` (Jan 31 → Feb 28 → Mar 31, DST-safe).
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
- Tests cover `context.ts` codec/repair/compaction cut, `planState.ts` (including archiving completed plans), `workspaceHash.ts`, network retry, `appIcon`, model routes/legacy migration, subagent concurrency normalization and Kimi provider wire compatibility, Kimi Code search/fetch endpoints/auth/shaping/fallback, public search parsing/reader, per-model/per-currency pricing (`costUnavailable`) and provider usage parsing (OpenCode meters, Kimi 5h/7d/monthly quota); run with `npm test`. `android/app/src/test` has no unit tests, so native changes are verified by `assembleDebug` and emulator checks.
- `android:allowBackup="false"`: private assistant state lives in app-private `files/craft-state/` and must not enter cloud backup.
- `res/*.xml` comments must not contain `--`. `androidx.webkit.WebSettingsCompat` needs `androidx.webkit`. `res/layout` and legacy `config.xml` are provided/generated by Capacitor; do not add unused layouts/drawables/colors.
- Commit with the eval `commit` namespace: `d = await commit.draft(); await d.commit(subject, body)` — it selects only lines edited this session. Files written by shell (`sed`, `mv`) appear untracked and need `git add` first if used.
