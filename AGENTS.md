# Craft — project working notes

Key project facts for agents. See README.md for the product overview.

## Build / toolchain

- The local toolchain lives in `$HOME/.local/share/craft-toolchain/`; export it before building:
  ```bash
  export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
  export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
  ```
- APK output: `android/app/build/outputs/apk/{debug/app-debug.apk,release/app-release.apk}`.
- The git remote uses SSH (`git@github.com:justmao945/craft.git`); there are no HTTPS credentials, do not use it.

## Launch animation architecture (three cold-start stages)

1. **System splash window**: `windowSplashScreenAnimatedIcon` = `@drawable/boot_mark_anim` (AnimatedVectorDrawable, 600ms grow animation, see `android/app/src/main/res/animator/boot_mark_grow.xml`; the vector itself is `boot_mark_splash.xml`, group named `splash_mark`).
2. **Window background**: `boot_background` (solid colour + 96dp static icon), visible only in the brief window before HTML renders.
3. **HTML splash**: static icon + three-dot animation inside the WebView, takes over until settle.

Calibrated facts:
- The scale **0.35** in `boot_mark_splash.xml` = measured 96dp (viewport about 275dp); the window background icon item is also 96dp, and both stages must have the same size.
- Splash exit logic in `MainActivity`: **hold the splash view until decor draws its first frame** (2s watchdog as a fallback), otherwise a blank window shows while the WebView warms up.
- Constraint: `removeOnDrawListener` must not be called synchronously inside the `onDraw` callback (throws `IllegalStateException`, killing the process); defer removal with `decor.post`.
- Residual: Chromium's first composited frame has a roughly 2-frame (60ms) white transition before HTML parsing finishes; this is inherent behaviour.

## Animation changes must be verified frame by frame

Interval screenshots miss 1–3 frame transients, and the user is unhappy about that. Standard procedure:

```bash
adb shell am force-stop app.craft.android && sleep 1
adb shell screenrecord --time-limit 8 /sdcard/boot.mp4 &   # start recording first, am start ~1.5s later
adb shell am start -n app.craft.android/.MainActivity
adb pull /sdcard/boot.mp4 /tmp/boot.mp4
ffmpeg -i /tmp/boot.mp4 -vf fps=31 /tmp/frames/f%03d.png   # extract at full frame rate
# Quantify each frame (icon bbox size/centre) to find jumps; a no-icon frame is a blank frame
```

Note: after `adb shell screenrecord ... &`, make sure `am start` runs concurrently with the recording and the recorder has a `timeout` guard; a hung adb pipe makes `wait` never return. Check the file size on the device first to tell whether the recording worked.

## Square works

- Sources live in `square/<id>/workspace/src/`; the contract is `square/CONTRACT.md` (files, runtime limits, both languages, light/dark, acceptance). Adding a work: write the sources → register icon/tint/category in `src/square/catalog.ts` → add the `square.<id>.name|description` copy in Chinese and English; a missing bundle or missing copy fails the type check.
- `scripts/squarePlugin.ts` uses `src/compiler/project.ts` to generate `src/square/works/<id>.json` + `bundles.ts` (gitignored): `npm run square:build`, already hooked into the buildStart of `npm run build`, and a compile error fails the build. `square/<id>/dist/` is no longer generated.
- Verifying a single work: emulator → Square → pick the work → Run.

## UI verification (Android emulator only)

- **Do not verify UI or behaviour in a browser.** The browser harness (dev.html, preview.html, the `src/dev/` in-memory bridge) has been deleted, and `npm run dev` / `npm run preview` no longer exist. All layout, light/dark, Chinese/English and interaction checks happen on the Android emulator below.
- Screenshots: `adb exec-out screencap -p > /tmp/x.png`; input: `adb shell input tap|text|keyevent` (coordinates in raw pixels); cross-check lists/state with `adb shell dumpsys activity` or by reading `/storage/emulated/0/Documents/Craft/*.json`.

## Emulator verification

- AVD `craft` (Pixel 6 / API 35), start with:
  `ANDROID_AVD_HOME=$HOME/.config/.android/avd $ANDROID_SDK_ROOT/emulator/emulator -avd craft -no-window -gpu swiftshader_indirect -no-audio -no-snapshot-save`
- WebView debugging: `adb forward tcp:9222 localabstract:webview_devtools_remote_$(adb shell pidof app.craft.android)`, `http://127.0.0.1:9222/json` lists the pages (PreviewActivity has one too; re-forward after installing / reloading).
- Grant storage: `adb shell appops set app.craft.android MANAGE_EXTERNAL_STORAGE allow`.
- Switch theme: `adb shell cmd uimode night yes|no`; switch app language: `adb shell cmd locale set-app-locales app.craft.android --locales zh-CN` (omitting `--locales` restores following the system; the `reset-app-locales` subcommand does not exist on API 35); gesture navigation: `adb shell cmd overlay enable com.android.internal.systemui.navbar.gestural`.
- **The app does not receive theme / language configuration changes while in the background**; bring it to the front with `am start` after switching before judging the result.
- Model configuration can be written straight from the WebView console: `Capacitor.Plugins.CraftGift.setAgentConfig({...})`; every run re-reads it. Only the API key and the thinking level take effect: the endpoint, the model (`deepseek-flash`), the 1M context window and the 30% compaction trigger are fixed in `src/native/craft.ts`. Web access is `web_search` / `read_url` on DeepSeek's Search & Fetch APIs (the conversational server tools reject being combined with function tools); every user message is preceded by a `latest_reminder` metadata message, which must stay directly attached to it.
- Testing the agent with the real model: the API key lives in the device Keystore and survives `adb install -r`. `adb shell input text` is ASCII-only and spaces must be `%s` (apostrophes / quotes get swallowed by the shell so the whole line never gets typed), so write prompts in English. Space key events are sometimes dropped on a busy emulator, leaving literal `%s` in the field — always screenshot the composer before sending and retype what is missing. Verify each of the three home dispatch paths once: "Open <work name>" (open_gift → PreviewActivity + work card), "Make the <work name> title blue" (start_gift on an existing work → switches to that work's conversation), "Build a tiny dice roller Gift" (start_gift on a new work). With the keyboard open the composer sits higher, so tap it only after checking a screenshot; the first BACK only dismisses the keyboard.

## Android resources / dependency notes

- `res/*.xml` comments must not contain `--` (e.g. `--bg`), otherwise mergeDebugResources fails.
- `androidx.webkit.WebSettingsCompat` needs the `androidx.webkit:webkit` dependency (the version is in `variables.gradle`).

## Deploying to the user's phone

- The user's phone: vivo iQOO (via MTP). **adb cannot see it** (USB debugging is off); do not keep retrying adb.
- MTP mount: `gio mount 'mtp://[usb:003,021]'` (take the bus/device numbers from a live `lsusb`), mount point under
  `/run/user/1000/gvfs/mtp:host=...`; the internal storage directory is named `内部存储设备`.
- Copy the package: `cp android/app/build/outputs/apk/release/app-release.apk "<mount point>/内部存储设备/Download/craft-release.apk"`; install it manually from Download on the phone.

## Sessions / preview / publishing (calibrated on device)

- Cold start: the boot screen renders until `restored` is set; `SplashScreen.hide` is called only on restored / the permission gate / an error, otherwise the default screen flashes first (verified frame by frame).
- **The WebView does not provide CSS safe-area-inset**: both MainActivity and PreviewActivity use `SystemBars.insetContent` to give the WebView status/nav/IME margins, otherwise work content is hidden behind the system bars.
- Persistence: the main agent writes `context.jsonl` **at the end of every round** (`afterRound` in `runLoop`; sub-agents do not write the main context); `create_gift` writes `conversation.json` immediately on binding. Writing only at the end of a run loses the whole conversation (this has happened).
- Preview gating: `beforePreview` waits for "conversation visible + app in the foreground"; when the user leaves the conversation the agent keeps running in the background and the list shows "preview will open when you return to the conversation", opening PreviewActivity only once they are back.
- Publishing: `CraftStore.publish` writes both the release and the draft pointers (`hasDraft` = the two pointers differ), otherwise "unpublished changes" still shows after publishing; call `closePreview` before the confirmation card appears, or the card is hidden behind the preview.
- Layers: `uninstallGift` removes only release.json + its build + the registry dates (a build shared with the draft pointer is kept); `deleteWorkspace` removes only the sources, snapshots, draft, conversation and context. Each removes the registry entry when the other layer is gone. `restoreSquareWorkspace` rebuilds a Square Gift's deleted workspace from the bundled sources. The preview's Develop item opens (or restores) the project, and back from that conversation reopens the running work (`previewOrigin` in App.tsx).
- The manage sheet's two-step confirmations (uninstall / delete project) arm for only **3s**; on the emulator two separate adb taps easily time out and get reset, so issue both taps in one command.

## Committing

Use the eval `commit` namespace (`d = await commit.draft(); await d.commit(subject, body)`); it selects only the lines edited in this session. Files written by non-tool means such as sed, or new files created via bash `mv`, show up as `? / ◐` in Review and need a `git add` to be included.
