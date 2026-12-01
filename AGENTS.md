# Craft — project working notes

Facts calibrated on device. Product overview and source layout: README.md.

## Build / toolchain

```bash
export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
npm run build        # runtime assets + Square bundles + tsc + vite
npm run lint         # oxlint
npx cap sync android && (cd android && ./gradlew -q assembleDebug)
```

APK: `android/app/build/outputs/apk/{debug/app-debug.apk,release/app-release.apk}`. Git remote is SSH only (`git@github.com:justmao945/craft.git`), no HTTPS credentials.

## Source file size

- A source file passing **500 lines** (`wc -l`, comments included) starts getting split by responsibility: components, hooks, pure helpers, constants/prompts, native layers. One split need not finish the job; below 500, leave files alone. Generated output (`src/square/works/`, `dist/`) is exempt.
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

## Square works

- Sources: `square/<id>/workspace/src/`, contract `square/CONTRACT.md`. Adding one: sources → icon/tint/category in `src/square/catalog.ts` → `square.<id>.name|description` copy in both languages; a missing bundle or copy fails the type check.
- `scripts/squarePlugin.ts` generates `src/square/works/<id>.json` + `bundles.ts` (gitignored) via `npm run square:build`, hooked into `npm run build`; compile errors fail the build.
- Verify one work: emulator → Square → tap its card (installs, then runs).

## UI verification (Android emulator only)

- **Never in a browser**: the harness (dev.html, preview.html, `src/dev/`) is deleted, `npm run dev`/`preview` no longer exist.
- AVD `craft` (Pixel 6 / API 35):
  `ANDROID_AVD_HOME=$HOME/.config/.android/avd $ANDROID_SDK_ROOT/emulator/emulator -avd craft -no-window -gpu swiftshader_indirect -no-audio -no-snapshot-save`
- Install/launch: `adb install -r …/app-debug.apk`; `adb shell appops set app.craft.android MANAGE_EXTERNAL_STORAGE allow`; `adb shell am force-stop app.craft.android && adb shell am start -n app.craft.android/.MainActivity`.
- Screenshots `adb exec-out screencap -p > /tmp/x.png`; input `adb shell input tap|text|keyevent` in **raw pixels** (a displayed 706-wide screenshot scales ×1.53 to 1080). State: `dumpsys activity`, `/storage/emulated/0/Documents/Craft/*.json`.
- WebView devtools: `adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof app.craft.android)` → `http://127.0.0.1:9222/json` (PreviewActivity has its own page; re-forward after install/reload). Evaluating JS here (clicking elements, reading `.toast`, `Capacitor.Plugins.CraftStore.*`) is more reliable than taps; re-read element coordinates after any layout change — a closing keyboard moves every button.
- Theme `adb shell cmd uimode night yes|no`; app language `adb shell cmd locale set-app-locales app.craft.android --locales zh-CN` (omit `--locales` to follow the system; no `reset-app-locales` on API 35). **The app ignores theme/language changes while backgrounded** — bring it to the front before judging.
- Model config from the console: `Capacitor.Plugins.CraftStore.setAgentConfig({...})`; only the API key and thinking level are editable (endpoint, `deepseek-flash`, 1M window, 30% compaction fixed in `src/native/craft.ts`). The key survives `adb install -r` (Keystore).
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
- Layers: `uninstallGift` removes release.json + its build + registry dates (a build shared with the draft pointer survives); `deleteWorkspace` removes sources, snapshots, draft, conversation, context. Either removes the registry entry once the other layer is gone. `restoreSquareWorkspace` rebuilds a Square Gift's sources.
- Two-step removals in the manage sheet arm for **3s only**: issue both adb taps in one command.
- Drawer: no button. A rightward drag anywhere on the chat draws the drawer in beside it under the finger, the chat moving right (`useDrawerGesture`, both planes move together); with it open a left drag pushes it back, a tap on the chat strip or Back closes it; a row tap closes it and runs the Gift. The left edge is left to the system back gesture (no `setSystemGestureExclusionRects`), so a drag that starts there never reaches the page. Rows and chat cards show state dot + state + date (`giftStatus`: developing / draft / published / changed); a Gift without a build shows its state and is not dimmed. Gesture navigation on the emulator: `adb shell cmd overlay enable com.android.internal.systemui.navbar.gestural` (disable again for three buttons); an edge swipe's release really goes Back (the app minimises), so check `topResumedActivity` before judging a gesture test.
- Background: while any agent works (`Conversations.working`) the page holds `AgentService` through `foreground.setActive`: a dataSync foreground service with a notification (Stop → `agentStop` → `stopAll`) and a PARTIAL_WAKE_LOCK, released 15s after the last run; a "done" notification is posted when the app is away by then (cancelled on resume). POST_NOTIFICATIONS is requested on the first run (Android 13+). Verify with `dumpsys activity services app.craft.android` (isForeground) and `dumpsys power` (`Craft:agent`); the devtools forward dies on every app restart.

## Committing

Eval `commit` namespace: `d = await commit.draft(); await d.commit(subject, body)` — it selects only lines edited this session. Files written via sed or created by bash `mv` show as `? / ◐` and need `git add` first.
