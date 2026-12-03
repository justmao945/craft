# Craft — project working notes

Facts calibrated on device. Product overview and source layout: README.md.

## Build / toolchain

```bash
export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
npm run build        # runtime assets + tsc + vite
npm run lint         # oxlint
npx cap sync android && (cd android && ./gradlew -q assembleDebug)
```

APK: `android/app/build/outputs/apk/{debug/app-debug.apk,release/app-release.apk}`. Git remote is SSH only (`git@github.com:justmao945/craft.git`), no HTTPS credentials.

## Source file size

- A source file passing **500 lines** (`wc -l`, comments included) starts getting split by responsibility: components, hooks, pure helpers, constants/prompts, native layers. One split need not finish the job; below 500, leave files alone. Generated output (`dist/`) is exempt.
- Moving code must not change behaviour; run `npm run build` and `npm run lint` after a split.
- Never rewrite a whole file for a local change: targeted edits (hashline ranges or unique anchors) keep diffs reviewable.
- Done: `AgentRuntime.ts` 644→483 (`prompts/tools/gifts/contracts.ts`), `App.tsx` 1002→511 (`useBootstrap/useVoice/useConversationScroll.ts`, `giftPresentation.ts`, `versionGroups.ts`, `components/{Conversation,Composer,Startup}.tsx`). Java is all under 500 too: `CraftStore.java` is a facade over `GiftRegistry/WorkspaceFiles/GiftArtifacts/StateFiles/GiftLifecycle/StoreIo`; `CraftStorePlugin.java` delegates to `GiftBridge/AssistantBridge` (+`GiftBridgeSupport`); `PreviewRenderer.java` serves `PreviewActivity` and off-screen agent debugging.

## Launch animation (three cold-start stages)

1. System splash window: `windowSplashScreenAnimatedIcon` = `@drawable/boot_mark_anim` (600ms grow, `res/animator/boot_mark_grow.xml`; vector `boot_mark_splash.xml`, group `splash_mark`).
2. Window background `boot_background`: solid colour + 96dp static icon, until HTML renders.
3. HTML splash: static icon + three dots, until settle.

- Scale **0.35** in `boot_mark_splash.xml` = 96dp (viewport ≈ 275dp); both stages must stay the same size.
- `MainActivity` holds the splash view **until decor draws its first frame** (2s watchdog), else a blank window shows. `removeOnDrawListener` must be deferred with `decor.post` (synchronous removal throws `IllegalStateException`).
- Residual: Chromium's first composited frame has a ~2-frame white transition; inherent.

**Verify animation frame by frame** (interval screenshots miss 1–3 frame transients): `screenrecord --time-limit 8 /sdcard/boot.mp4 &` first, `am start` ~1.5s later, then `ffmpeg -i /tmp/boot.mp4 -vf fps=31 /tmp/frames/f%03d.png` and quantify the icon bbox per frame. Guard the recorder with `timeout` and check the file size on device; a hung adb pipe makes `wait` never return.

## Square works & the one source repo (github.com/justmao945/gifts)

- Upstream: `gifts/<id>/` flat sources (entry `main.tsx`), `catalog.json` (lucide icon name, tone, category, author, localized name/description, releases). `npm run check` typechecks + verifies bundling; `dist/` is gitignored local output. Contributing = sources + catalog entry in one PR.
- Device: ONE clone at `Documents/Craft/gifts/` (`SourceRepo`): every Gift's workspace is `gifts/<id>/`, user-created Gifts included; builds, draft/release pointers, snapshot metas and context.jsonl stay in `Documents/Craft/<giftId>/`. Remotes: `upstream` = official, `origin` = the repository selected on the GitHub page. `GitHubAuth` owns GitHub App Device Flow (the UI first shows and copies the code, then opens a browser link that pre-fills `user_code`; it does not auto-open the browser), installation repository discovery and token refresh; repository access is granted at `github.com/apps/craft-gifts/installations/new`, and returning to the app refreshes the list. The whole credential file is AES/GCM encrypted through Android Keystore, tokens never cross the JS bridge, and `square push` accepts neither URL nor token. Pull/push target the selected repository's default branch, are never forced, and use native credentials.
- Snapshots = commits staging only `gifts/<id>/` (CraftStore serializes git ops, so no index races). `listSnapshots` reads snapshot metas — `git log -- <path>` hides the empty install/publish commits. Rollback = path-scoped checkout+clean; `deleteWorkspace` commits the directory deletion; `restoreSquareWorkspace` checks the directory out of `upstream/main`. Sync = fetch + FF_ONLY merge (dirty/diverged → `diverged`, local work untouched); all JGit network ops `setTimeout(30)`; sync/push/status/read do NOT take the CraftStore lock (only SourceRepo's own); sync/push also run on a dedicated executor rather than Capacitor's serial plugin thread, so startup never waits on the network, and the last-sync stamp persists in settings (`squareSyncedAt`) — a cold start inside the TTL reads only the local catalog.
- Install = read sources from the clone + `compileProject` on device (flat entry `main.tsx`) + `installSquareWork`; `square list/install` go through `refreshSquareWorks` (6h sync TTL), offline works with a clone present. No works in the APK, no dist downloads.
- Verify on the emulator without a model key: bridge calls `CraftStore.syncSourceRepo/getSourceRepoFiles/installSquareWork` need compiled js/css, so a temporary `window.__square` hook in `src/square.ts` (removed afterwards) drives install; snapshots/rollback/delete/restore via `CraftStore` directly. With a key: "Install <work> and open it".

## UI verification (Android emulator only)

- **Never in a browser**: the harness (dev.html, preview.html, `src/dev/`) is deleted, `npm run dev`/`preview` no longer exist.
- AVD `craft` (Pixel 6 / API 35):
  `ANDROID_AVD_HOME=$HOME/.config/.android/avd $ANDROID_SDK_ROOT/emulator/emulator -avd craft -no-window -gpu swiftshader_indirect -no-audio -no-snapshot-save`
- Install/launch: `adb install -r …/app-debug.apk`; `adb shell appops set app.craft.android MANAGE_EXTERNAL_STORAGE allow`; `adb shell am force-stop app.craft.android && adb shell am start -n app.craft.android/.MainActivity`.
- Screenshots `adb exec-out screencap -p > /tmp/x.png`; input `adb shell input tap|text|keyevent` in **raw pixels** (a displayed 706-wide screenshot scales ×1.53 to 1080). State: `dumpsys activity`, `/storage/emulated/0/Documents/Craft/*.json`.
- WebView devtools: `adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof app.craft.android)` → `http://127.0.0.1:9222/json` (PreviewActivity has its own page; re-forward after install/reload). Evaluating JS here (clicking elements, reading `.toast`, `Capacitor.Plugins.CraftStore.*`) is more reliable than taps; re-read element coordinates after any layout change — a closing keyboard moves every button.
- Theme `adb shell cmd uimode night yes|no`; app language `adb shell cmd locale set-app-locales app.craft.android --locales zh-CN` (omit `--locales` to follow the system; no `reset-app-locales` on API 35). **The app ignores theme/language changes while backgrounded** — bring it to the front before judging.
- Model config from the console: `Capacitor.Plugins.CraftStore.setAgentConfig({...})`; the API key, thinking level and compaction threshold are editable (endpoint, `deepseek-flash`, 1M window fixed in `src/native.ts`; default trigger 30% = 300k tokens). The key survives `adb install -r` (Keystore).
- `adb shell input text` is ASCII-only, spaces are `%s`, quotes/apostrophes get swallowed: write prompts in English and **screenshot the composer before sending** (busy emulators drop spaces). The emulator mic is silent, so ASR returns empty → "Nothing was heard"; the full TTS→ASR round trip can be tested with two `fetch` calls in the console.
- Dispatch paths to exercise with the real model: "Open <work>" (`gift open` → visible PreviewActivity + work card), "Make <work> title blue" (`work send` on an existing work), "Build a tiny dice roller Gift" (`work start` on a new one). Development agents render/probe through the off-screen `CraftPreview` page and keep progress in `todo`; `work status` returns that plan.

## Android resources / dependencies

- `res/*.xml` comments must not contain `--`, else mergeDebugResources fails.
- `androidx.webkit.WebSettingsCompat` needs the `androidx.webkit:webkit` dependency (version in `variables.gradle`).

## Deploying to the user's phone

vivo iQOO over MTP; **adb cannot see it** (USB debugging off) — don't retry adb. Mount the activation root shown by `gio mount -li` (`gio mount 'mtp://vivo_iQOO_Neo11_10CFB110MX000R3/'`); a `mtp://[usb:003,016]` mount made from `lsusb` numbers can come up **nameless and empty** (phone locked or charging-only) — remount by activation root instead. Mount under `/run/user/1000/gvfs/mtp:host=...`, internal storage `内部存储设备`. Copy the release APK to `…/Download/craft-release.apk` (verify with `md5sum`); install manually on the phone.

## Sessions / preview / publishing (calibrated)

- Cold start: boot screen until `restored`; `SplashScreen.hide` only on restored / permission gate / error, else the default screen flashes.
- **No CSS safe-area-inset in the WebView**: MainActivity and PreviewActivity use `SystemBars.insetContent` for status/nav/IME margins.
- The main agent writes `context.jsonl` **at the end of every round** (`afterRound` in `runLoop`); `create_gift` writes `conversation.json` on binding. Writing only at the end of a run loses whole conversations (has happened).
- Agent `build`/`preview` use an off-screen `PreviewRenderer`, never a foreground Activity and never wait for conversation visibility. User `gift open` and drawer taps still open the visible `PreviewActivity`.
- `todos.json` holds shared plans by Gift/conversation key. Development agents write them; the assistant reads them with `todo` or `work status`. Every model round injects the current plan outside model history.
- Compaction digests and native memory index only user/assistant visible dialogue. Tool calls/results, reasoning, reminders, compaction notes and screenshot prompts are excluded.
- `CraftStore.publish` writes both release and draft pointers (`hasDraft` = they differ); `closePreview` before a confirmation card, or the card hides behind a visible preview.
- Layers: `uninstallGift` removes release.json + its build + registry dates (a build shared with the draft pointer survives); `deleteWorkspace` removes sources, snapshots, draft, conversation, context. Either removes the registry entry once the other layer is gone. `restoreSquareWorkspace` restores a Square Gift's sources from `upstream/main` (path checkout).
- Two-step removals in the manage sheet arm for **3s only**: issue both adb taps in one command.
- Drawer: no button. A rightward drag anywhere on the chat draws the drawer in beside it under the finger, the chat moving right (`useDrawerGesture`, both planes move together); with it open a left drag pushes it back, a tap on the chat strip or Back closes it; a row tap closes it and runs the Gift. The left edge is left to the system back gesture (no `setSystemGestureExclusionRects`), so a drag that starts there never reaches the page. Rows and chat cards show state dot + state + date (`giftStatus`: developing / draft / published / changed); a Gift without a build shows its state and is not dimmed. One always-visible search filters one combined list: own/installed Gifts first, installable repository Gifts after. The footer has only Settings; GitHub and Model are secondary pages inside it. Gesture navigation on the emulator: `adb shell cmd overlay enable com.android.internal.systemui.navbar.gestural` (disable again for three buttons); an edge swipe's release really goes Back (the app minimises), so check `topResumedActivity` before judging a gesture test.
- Background: while any agent works (`Conversations.working`) the page holds `AgentService` through `foreground.setActive`: a dataSync foreground service with a notification (Stop → `agentStop` → `stopAll`) and a PARTIAL_WAKE_LOCK, released 15s after the last run. The notification reads `<HH:mm> · <live step>`; the page pushes steps with `foreground.update` (from `Conversations.liveStatus`) and the service itself refreshes the time every 15s, so a stale time means the process was frozen. `setActive(false, …, done)` names the result the user gets if they are away: a page-worded "reply ready" or "ended" (`done` param); only a run that actually held the service announces one (cancelled on resume). POST_NOTIFICATIONS is requested on the first run (Android 13+). Verify with `dumpsys activity services app.craft.android` (isForeground), `dumpsys power` (`Craft:agent`) and `dumpsys notification --noredact` (text); the devtools forward dies on every app restart.
- Background network (calibrated on the API 35 emulator): without `AgentService`, Android 15 cuts an app's network seconds after it leaves the screen (`dumpsys netpolicy` shows `blocked=APP_BACKGROUND`; DNS fails, WebView fetch hangs); with it, WebView fetch, CapacitorHttp and JS timers (aligned to 1 Hz, rAF paused) keep running in the background, with the screen off and in forced Doze. Model requests and the `web` tools retry transport failures (`NetworkError`: dropped connection, no bytes for `STREAM_STALL_MS`, a timed-out tool call) through `withNetworkRetry` with growing delays and a `Network retry n/5` status; provider errors are never retried. A phone that still stalls with the notification showing is frozen by its own power management (vendor settings), not by anything in the manifest.
- Scheduled tasks: the general assistant's `schedule` tool creates/lists/cancels durable rows in `craft.db.schedules`; unique WorkManager requests survive process death/reboot without a WebView or persistent foreground service. `reminder` posts the brief; `agent` independently calls the configured DeepSeek endpoint with no chat tools and stores/notifies the answer. Timing is approximate under Android power management, recurring tasks have a 15-minute minimum, and Android force-stop still requires a manual app launch before background work resumes.
- Persona: `craft.db` has a `settings` key-value table (`get/setAppSetting` on CraftStore). `src/personas.ts` holds the presets (default `warm`) plus `custom`; every general run re-reads it and appends `personaInstruction` to the system prompt (`AgentRuntime.run`). Notes live in the same FTS4 index as events (`memory_fts`, source `note:<id>`, BM25) and are searched by `memory search`. Merging is the model's judgment, not code: the prompt and tool description say one note per topic — search first, rewrite the same note by id, create only for a different topic (`memory.ts` writes exactly what it is given). The `memory` agent tool's `read`/`write` actions with `key=persona` are the only persona UI: changes apply on the next message; model settings contain no persona controls. That page instead shows the saved key's account balance (`fetchBalance` in `modelClient.ts`: native GET `/user/balance` via CapacitorHttp, once per visit).

## Device tool (phone capabilities)

- `device` is assistant-only: `status` needs no permission and reports `permissions`; calendar (calendars/events/create/update/delete) needs READ/WRITE_CALENDAR, contacts needs READ_CONTACTS, location needs FINE or COARSE. Native side: `CraftDevicePlugin` facade over `DeviceStatus/DeviceCalendar/DeviceContacts/DeviceLocation/DeviceTime`.
- Permission dialogs use `ActivityResultContracts.RequestMultiplePermissions`, registered in the plugin's `load()`. Capacitor does **not** deliver `handleRequestPermissionsResult` to `@CapacitorPlugin` classes (`Bridge.onRequestPermissionsResult` returns false for them), so an override never fires; the launcher callback is the only reliable route. A denial resolves `{granted:false}`; a call without permission rejects with code `PERMISSION_DENIED`, which `deviceTools.ts` turns into one request + retry, and `{granted:false, reason:'foreground'}` when no activity can show the dialog.
- Calendar writes go to the primary writable calendar unless `calendarId` is given; all-day events take `yyyy-MM-dd` and an exclusive end. The AOSP emulator has no account: create a LOCAL calendar as a sync adapter (`content insert --uri 'content://com.android.calendar/calendars?caller_is_syncadapter=true&account_name=local&account_type=LOCAL' ...`); contacts need sync-adapter raw_contact/data rows. Location: `adb emu geo fix <longitude> <latitude>`.

## Committing

Eval `commit` namespace: `d = await commit.draft(); await d.commit(subject, body)` — it selects only lines edited this session. Files written via sed or created by bash `mv` show as `? / ◐` and need `git add` first.
