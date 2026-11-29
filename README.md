# Craft

Craft is a "self-growing" host app on Android: instead of producing standalone APKs, it adds feature modules to itself as the user needs them — **Gifts** (tools, productivity modules, small games). Each Gift has its own multi-file TSX source tree (a git repository), a single project conversation, a dedicated agent, Draft/Release builds and version history.

The UI language and the light/dark theme both follow the system, with no separate in-app switch: Chinese when the system language is Chinese, English for every other language. In the Chinese UI, Gift/Gifts are rendered as "作品" (works); the code and storage contracts keep the `Gift` naming.

## Implemented

- The home page is the AI: opening the app is a general conversation with Craft, no bottom tabs. The title bar ☰ opens a side drawer (new work, chat, work list + search, Square, model settings); works no longer each occupy a page
- Each work has exactly one project conversation; the general conversation has its own fixed working directory for Q&A, drafts and ordinary files
- The general conversation's chat history, full model context, files and unsent drafts are all persisted, so a memory feature can be layered on in a later version
- Chat-style workspace: replies render as Markdown and stream in token by token (SSE over WebView fetch, with the native one-shot request as fallback); the partial reply is live-only and persisted once complete. New messages auto-pin to the bottom, and scrolling up to read shows a "back to bottom" button
- Images and voice: the composer attaches a JPEG/PNG/GIF/WebP image that DeepSeek vision reads as an `image_url` part (kept with the message and its model history), images render inside the chat, and every assistant reply has a read-aloud button using DeepSeek TTS (`/v1/tools/tts`, WAV, one tap to play, another to stop). ASR (`/v1/tools/asr`) is the reverse direction — a WAV/Ogg clip in, a transcript out — and is not wired into the composer
- Works: tapping a row in the drawer runs it (Release first, or its conversation when there is no build); a long-press opens the manage sheet. The order is fixed: published works by publish date, works in development by creation date, newest first, and tapping never reorders; published rows carry the publish date
- Three layers per work: a Square bundle is an installable package (upload/download can come later), the installed Gift is the release pointer plus its build and can be uninstalled on its own, and the development project (sources, git history, chat, model context) can be deleted without uninstalling. Deleting a Square work's project keeps it runnable; Develop recreates the sources from the bundle
- Type-to-match: while you type a work's name on the home page, matching works and uninstalled Square works are listed locally above the composer, one tap opens them without going through the model; only a miss is sent as a message
- Quick access: an icon to the left of the composer expands a panel — "Quick access" holds the works the user added (in the order they were added), "Recent" is ordered by first open and never changes afterwards
- The work runtime screen has a native top bar: ✕ close, the work's name, and a ⋮ menu (Develop, Add to / Remove from quick access); menu actions reach the app as `CraftRuntime.previewAction` events, with native Toast feedback. Back from a conversation opened through Develop returns to the running work
- Square: six finished works ship inside the package (focus timer, lightweight ledger, habit tracker, travel journal, word cards, water tracker) as a featured card plus one card per work with its icon, description and an install button. Tapping a card runs the work without installing; Install creates the Gift and its development project, and becomes Develop once installed
- Conversations are decoupled from agents: leaving a conversation, opening the drawer or switching pages never interrupts a task, and work rows in the drawer show each agent's live status; a preview opens only while its conversation is in the foreground and the app is in front, otherwise the agent waits for the user to return
- Model context is written to disk every round, and a new work's conversation is saved as soon as it is bound: a killed process loses at most the round in flight
- The system back gesture / back key works on every page and overlay, closing layers top-down (confirmation overlay → version history → menus → settings / Square page → drawer → a work conversation back to home); back on home returns to the launcher
- In-house AgentRuntime: response schema validation, 20 tools, no fixed round cap (the model stops on its own / manual stop / request failure), publishing requires user confirmation
- Web access everywhere: `web_search` and `read_url` call DeepSeek's Search & Fetch APIs (the conversational `deepseek_web_search`/`deepseek_read_url` server tools cannot be combined with function calling, so the agent uses the raw APIs). Each user message carries DeepSeek's `latest_reminder` metadata (date, weekday, platform, UI language)
- Home chat dispatches works: the general agent has `list_gifts` / `open_gift` / `start_gift` — saying "open the ledger" runs it directly and leaves a work card in the conversation; saying "build an X" or "change X to Y" hands the request to that work's own conversation (created if missing) to build, without the home page doing the work twice
- One Gift binds one main agent, which can `delegate_task` to sub-agents with independent contexts
- `edit_file` does exact string replacement (multiple matches need `replace_all`), `read_file` pages lines by `offset/limit`
- Full model context persisted as JSONL + snapcompact-style image compression (see below)
- esbuild-wasm + Web Worker local compilation, separate Android Preview WebView
- Real screenshot, semantic tree, click, input and log tools
- JGit version management: a snapshot = a git commit (the id is the commit hash), rollback = checkout + clean + a new commit, linear history
- Session restore: cold start returns to the last conversation (or the home conversation), restoring unsent drafts; the splash screen stays up until restore completes, with no flash of the default screen
- Model API keys are stored encrypted with the Android Keystore

## Persistence design

All data lives in the shared system directory `/storage/emulated/0/Documents/Craft/`, implemented entirely natively, with no browser adapter layer. Uninstalling the app does not delete this directory; data is removed only when the user deletes files manually or explicitly deletes a work inside the app. Android 11 and above require the user to grant "All files access" in system settings; Android 10 and below use the storage runtime permission. Data from the old app-private `<filesDir>/craft/` is copied to the shared directory automatically after the grant, without overwriting existing files and without deleting the old copy. After a reinstall the old API key ciphertext cannot be decrypted by the new Keystore key, so it must be entered again in model settings.

```text
Documents/Craft/gifts.json                        Gift registry (id, name, squareId?, createdAt, publishedAt?, releaseSnapshotId?, updatedAt; hasWorkspace is read from disk)
Documents/Craft/<giftId>/workspace/**             Sources (git repository, .git is invisible to the agent)
Documents/Craft/<giftId>/snapshots/<commit>/meta.json  { id, message, createdAt, buildId? }
Documents/Craft/<giftId>/builds/<id>/{app.js,app.css}  Immutable build output
Documents/Craft/<giftId>/draft.json / release.json     Draft / Release pointers
Documents/Craft/<giftId>/conversation.json        UI conversation (user/assistant display records)
Documents/Craft/<giftId>/context.jsonl            Full model context (including tool calls and reasoning)
Documents/Craft/<giftId>/context-archive-<ts>.jsonl    A fresh raw archive per compaction
Documents/Craft/.general/workspace/**                Fixed working directory of the general conversation (drafts and ordinary files)
Documents/Craft/.general/conversation.json           General conversation chat history
Documents/Craft/.general/context.jsonl               General conversation full model context
Documents/Craft/.general/context-archive-<ts>.jsonl   General conversation compaction archives
Documents/Craft/session.json                      { conversation, drafts, opened, pinned } (conversation is a Gift id or __general__; opened records each work's first-open time, pinned holds the work ids or square-<id> the user added to quick access)
Documents/Craft/agent-config.json                 Model configuration (apiKey encrypted)
```

Memory only: running state, confirmation dialogs, Preview foreground state (rebuildable from the draft/release pointers), and the reply currently streaming in. Both the general conversation and works are persisted. The installed release (release.json + its build) and the development project are deleted independently of each other; removing one leaves the other working, and a work with neither is removed from the registry.

## Context management (snapcompact-style image compression)

- The main context is the full `ModelMessage[]`, sent in full every round; only the latest screenshot is kept, the previous round's screenshot is replaced by placeholder text
- Triggering is based on **the model-reported `usage.prompt_tokens`** (following omp): compaction starts at "context window × trigger ratio", fixed at the model's 1M window × 30% = 300k tokens
- Compaction keeps the most recent ~20k characters verbatim; older messages are **first archived verbatim into a new JSONL file**, then rendered into paged PNGs (1536px wide, monospace font, automatic wrapping for mixed Chinese/English); archives that are too small (< 20k characters) are skipped to avoid useless repeated compaction
- Shrink before rendering: tool results are truncated at both ends (2000 characters, 0.6 head ratio), tool argument values are capped at 500 and whole calls at 2000 characters
- The page budget is 8 pages, **the oldest pages are dropped beyond that**; dropped details can still be retrieved on demand with the `list_context_archives` / `read_context_archive` tools
- The cut point never lands on a tool result, keeping tool_call/tool pairs intact
- **Recovery** (following omp overflow recovery): when a request fails with a context-overflow error, or is truncated with `finish_reason=length`, force a local compaction and retry once; if compaction makes no progress (nothing to archive), keep things as they are
- The compaction note carries a **cumulative file-operation list** (`(Read)`/`(Write)`/`(RW)` markers, folded past 20 entries) so the model can reconstruct its working state
- The loop matches omp: neither main nor sub-agents have a fixed round cap; termination is the model stopping on its own, the user pressing stop, or a request failure; every round runs the same compaction check and recovery
- Cold start restores losslessly from `context.jsonl`; older conversations without that file degrade to a user/assistant text replay
- The main agent writes the full context to disk at the end of every round (sub-agents do not write the main context), and a new work's existing conversation records are saved immediately when `create_gift` binds it

## Agent tools (20)

The general conversation exposes `list_files` / `read_file` / `write_file` / `edit_file`, the two history archive tools, the web tools `web_search` / `read_url`, and the work-dispatching `list_gifts` / `open_gift` / `start_gift`; file targets are fixed to `.general/workspace/`. It cannot read or write work sources directly, nor build, preview, publish or delegate sub-agents — for those, `start_gift` hands the request to the work's own conversation.

| Tool | Purpose | Unbound | Main agent | Sub-agent |
|---|---|---|---|---|
| `create_gift` | Create and bind a Gift (only once; later rounds of the same task automatically unlock the work tools) | ✅ | — | — |
| `list_files` / `read_file` / `write_file` / `edit_file` | Source reading/writing, paged reads, exact edits | — | ✅ | ✅ |
| `build_gift` | Compile → Draft → open the real Preview | — | ✅ | ✅ |
| `inspect_preview` / `screenshot_preview` | Semantic tree / screenshot | — | ✅ | ✅ |
| `click_preview` / `input_preview` / `preview_logs` | Preview interaction and logs | — | ✅ | ✅ |
| `list_context_archives` / `read_context_archive` | Reading compaction archives back | — | ✅ | ✅ |
| `web_search` / `read_url` | DeepSeek Search & Fetch: web results with summaries, one page as Markdown (page text capped) | — | ✅ | ✅ |
| `delegate_task` | Delegate a sub-agent (no nesting) | — | ✅ | ❌ |
| `publish_gift` | git commit + publish, requires user confirmation | — | ✅ | ❌ |
| `list_gifts` / `open_gift` / `start_gift` | General conversation work dispatch: list, run directly, hand a request to a work conversation (new or existing) | — | — | — |

## Tech stack

React · TypeScript · Vite · Capacitor 7 · Java Android (JGit) · esbuild-wasm · Zod

The model is DeepSeek Chat Completions only: `deepseek-flash` with a fixed 1M-token context window (shown after the model name in settings), the official endpoint, and the official thinking levels `none / low / high / max` (default high; the old aliases minimal→low and medium/xhigh→high are normalised when the configuration is read). The API key is the only editable connection setting; the compaction trigger is fixed at 30% of the window. `reasoning_content` is preserved between tool rounds. Replies stream over WebView fetch (`stream: true`, SSE; text and tool-call deltas are accumulated, a terminal `error` chunk fails the round, sub-agent reports are not shown in the chat), and a fetch that cannot start falls back to CapacitorHttp, which the Search & Fetch calls also use.

Square works are bundled at build time by `scripts/squarePlugin.ts` using the same compiler core as the app, into `src/square/works/<id>.json` (sources + build output, loaded on demand). On first use a work is installed as a Gift: sources are written, the Release build is saved, and the first snapshot is published; from then on it is no different from an agent-developed work — it can run, be developed further, be rolled back and be deleted.

## Build

Requires JDK 21 and the Android SDK (minSdk 26). The existing local toolchain can be reused:

```bash
npm install
npm run build        # runtime assets + Square work bundling + tsc + vite
npm run lint
npm run cap:sync
export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
cd android && ./gradlew assembleDebug
```

APK output: `android/app/build/outputs/apk/debug/app-debug.apk`

```bash
export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
$ANDROID_SDK_ROOT/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

## Verifying the UI on the emulator

There is no browser harness: UI, theme, language and interaction are all verified on the Android emulator — see `AGENTS.md` for the method (AVD `craft`, screenshots, input, theme / language switching). Build the debug package and `adb install -r`; the API key and data survive reinstalls.

## Key boundaries

- A Gift is an internal Craft module, never exported as a standalone APK
- The general conversation always uses `.general/`, isolated from every work directory; conversations and drafts are not disposable data
- Works have no data access to each other; `@craft/sdk` storage is namespaced by `giftId + environment`
- Draft and Release data namespaces are separate, and Release does not include the test-control Bridge
- Rollback rolls back code only, never module storage data or external side effects
- Only the built-in React, React DOM and `@craft/sdk` are supported; arbitrary npm packages are not

## Source layout

```text
src/agent/AgentRuntime.ts   Main/sub-agent loop, tool execution, compaction triggering, per-round context writes
src/agent/modelClient.ts    DeepSeek Chat Completions client: streaming SSE, native fallback, metadata marker
src/agent/webTools.ts       web_search / read_url on the DeepSeek Search & Fetch APIs
src/agent/context.ts        Pure functions: JSONL codec, line paging, exact edits, compaction cut points
src/agent/contextImage.ts   Archive serialisation + paged PNG rendering (frame budget, dropping the oldest pages)
src/conversations.ts        Conversation/agent host: background running, preview foreground gating, conversation persistence
src/foreground.ts           App foreground/background state (Capacitor App plugin)
src/components/             PageHeader, Markdown, back gesture, work rows/cards, drawer, manage & versions sheets
src/pages/                  Square and model settings pages
src/tts.ts                  DeepSeek text-to-speech playback helper
src/compiler/               Local TSX Worker compiler; project.ts is the compiler core shared with the bundling script
src/native/craft.ts         Capacitor native contract (giftStore / runtime)
src/runtime/                React/SDK runtime for Gifts
src/i18n.ts                 Chinese/English dictionaries and system language detection
src/square/catalog.ts       Square work catalogue; works/ is generated output, not committed
square/<id>/workspace/      Square work sources, contract in square/CONTRACT.md
android/                    Native Gift storage (JGit), Preview WebView, plugin bridging
scripts/                    Runtime, WASM assets and Square work bundling
```
