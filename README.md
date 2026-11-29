# Craft

Craft is a "self-growing" Android host app: instead of producing standalone APKs, it adds feature modules to itself as the user needs them — **Gifts** (tools, productivity modules, small games). Each Gift has a multi-file TSX source tree (a git repository), one project conversation with its own agent, Draft/Release builds and version history.

UI language and light/dark theme follow the system, with no in-app switch. The Chinese UI calls a Gift "作品"; code and storage contracts keep `Gift`.

## Implemented

- **Home is the assistant**: one persistent conversation for Q&A, files and work management. The drawer's top-right `+` starts a new work; the drawer holds the work list with search, the Square and model settings
- **The assistant has every tool**: Gift-scoped tools take `gift` (id or exact name from `list_gifts`), so it reads, edits, builds, tests, publishes, opens, uninstalls or deletes any work in place; `start_gift` hands a request to a work's own conversation instead
- **Composer**: a `+` panel (image attachment for DeepSeek vision, voice input, read the latest reply aloud, quick access and recent works). Blank input turns the send button into a microphone — ASR `/v1/tools/asr` transcribes into the composer; every reply has a TTS speaker button (`/v1/tools/tts`)
- **Type-to-match**: typing a work's name lists matching and uninstalled Square works above the composer; a tap opens them without the model
- **Drawer rows**: tap runs (Release first, else the conversation), long-press manages. Published works sort by publish date, in-development ones by creation date; live agent status shows inline
- **Two removable layers per work**: installed release and development project (sources, git history, chat, model context), each deleted on its own; a work with neither leaves the registry
- **Run window**: back chevron, work name, ⋯ menu (Develop, quick access on/off, Uninstall with a confirming second tap). Back from Develop's conversation returns to the running work
- **Development conversation**: no header Play; the ⋯ menu has Version history with rollback, Open published / draft version, Delete project (keeps the release running)
- **Square**: six bundled works with icon, description, version, author, release date and history. Tap a card to install (if needed) and run; the button installs, or uninstalls with a second tap (both layers). Develop restores a deleted project from the bundle; installing again republishes a surviving project
- **Agents keep running off-screen**; a preview opens only over its visible conversation, otherwise the agent waits
- **Persistence**: context is written every round, a new work's conversation on binding; cold start restores the last conversation and unsent drafts behind the splash
- **Back gesture** closes layers top-down: confirmation → history → menus → settings / Square → drawer → work conversation → home
- **Agent**: 22 tools, schema-validated responses, no fixed round cap, user confirmation for publishing and removals, `delegate_task` sub-agents, `web_search` / `read_url` on DeepSeek's Search & Fetch APIs
- **Also**: Markdown SSE streaming with native fallback and follow-latest scrolling, esbuild-wasm Worker compilation, a real preview WebView (screenshot / semantic tree / click / input / logs), JGit snapshots and rollback, Keystore-encrypted API keys

## Persistence design

All data lives in the shared directory `/storage/emulated/0/Documents/Craft/`, implemented natively, with no browser adapter. Uninstalling the app keeps it; Android 11+ needs "All files access", older versions the storage runtime permission. Old app-private `<filesDir>/craft/` data is copied over after the grant, without overwriting or deleting the original. After a reinstall the old API-key ciphertext cannot be decrypted by the new Keystore key, so the key must be entered again.

```text
Documents/Craft/gifts.json                        Gift registry (id, name, squareId?, createdAt, publishedAt?, releaseSnapshotId?, updatedAt; hasWorkspace is read from disk)
Documents/Craft/<giftId>/workspace/**             Sources (git repository, .git is invisible to the agent)
Documents/Craft/<giftId>/snapshots/<commit>/meta.json  { id, message, createdAt, buildId? }
Documents/Craft/<giftId>/builds/<id>/{app.js,app.css}  Immutable build output
Documents/Craft/<giftId>/draft.json / release.json     Draft / Release pointers
Documents/Craft/<giftId>/conversation.json        UI conversation (user/assistant display records)
Documents/Craft/<giftId>/context.jsonl            Full model context (including tool calls and reasoning)
Documents/Craft/<giftId>/context-archive-<ts>.jsonl    A fresh raw archive per compaction
Documents/Craft/.general/                         The assistant's own workspace, conversation.json, context.jsonl and archives
Documents/Craft/session.json                      { conversation, drafts, opened, pinned } — last conversation (Gift id or __general__), unsent drafts per conversation, each work's first-open time, quick-access Gift ids
Documents/Craft/agent-config.json                 Model configuration (apiKey encrypted)
```

Memory only: running state, confirmation cards, preview foreground state, the reply currently streaming. The release and the project are deleted independently; removing one leaves the other working.

## Context management (snapcompact-style image compression)

- The full `ModelMessage[]` is sent every round; only the latest screenshot is kept, older ones become placeholder text
- **Trigger**: model-reported `usage.prompt_tokens` past window × ratio (fixed 1M × 30% = 300k). The latest ~20k characters stay verbatim; older messages are **archived verbatim into a new JSONL file**, then rendered into paged PNGs (1536px wide, monospace, mixed Chinese/English wrapping). Archives under 20k characters are skipped
- **Before rendering**: tool results truncated at both ends (2000 characters, 0.6 head ratio), argument values capped at 500, whole calls at 2000. Budget 8 pages, **oldest pages dropped**; `list_context_archives` / `read_context_archive` recover the detail
- The cut never lands on a tool result, and the compaction note carries a cumulative file-operation list (`(Read)`/`(Write)`/`(RW)`, folded past 20 entries)
- **Recovery**: on a context-overflow error or `finish_reason=length`, compact locally and retry once; without progress, continue unchanged. Cold start restores losslessly from `context.jsonl` (older chats degrade to a text replay); only the main agent writes the main context, at the end of every round

## Agent tools (22)

Every tool is function calling. In the assistant conversation the Gift-scoped ones take `gift`; a Gift conversation works on its own Gift, a sub-agent on the Gift it was delegated.

| Tools | Assistant | Gift conversation | Sub-agent |
|---|---|---|---|
| `list_files` / `read_file` (paged) / `write_file` / `edit_file` (exact replacement) | ✅ `gift`, else its private workspace | ✅ | ✅ |
| `build_gift` (compile → Draft → preview), `inspect_preview` / `screenshot_preview` / `click_preview` / `input_preview` / `preview_logs` | ✅ `gift` | ✅ | ✅ |
| `list_context_archives` / `read_context_archive` | ✅ | ✅ | ✅ |
| `web_search` / `read_url` | ✅ | ✅ | ✅ |
| `create_gift` (unbound in the assistant, binds once in a Gift conversation) | ✅ | ✅ | — |
| `list_gifts` / `open_gift` (run published, else draft) | ✅ | ✅ own Gift | — |
| `start_gift` (hand a brief to a work's conversation) | ✅ | — | — |
| `delegate_task` (no nesting) | ✅ `gift` | ✅ | — |
| `publish_gift` (commit + publish, user confirmation) | ✅ `gift` | ✅ | — |
| `uninstall_gift` / `delete_gift_project` (user confirmation) | ✅ | — | — |

## Tech stack

React · TypeScript · Vite · Capacitor 7 · Java Android (JGit) · esbuild-wasm · Zod

The model is DeepSeek Chat Completions only: `deepseek-flash`, a fixed 1M-token window (shown in settings), the official endpoint and thinking levels `none / low / high / max` (default high; old aliases are normalised when read). Only the API key is editable. `reasoning_content` is preserved between tool rounds. Replies stream over WebView fetch (`stream: true`, SSE; text and tool-call deltas accumulate, a terminal `error` chunk fails the round, sub-agent reports stay out of the chat), and a fetch that cannot start falls back to CapacitorHttp.

Square works are bundled at build time by `scripts/squarePlugin.ts` with the app's own compiler core, into `src/square/works/<id>.json` (sources + build output, loaded on demand). Installing writes the sources, saves the Release build and publishes the first snapshot; from then on the work is no different from an agent-developed one.

## Build

Requires JDK 21 and the Android SDK (minSdk 26):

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

There is no browser harness: UI, theme, language and interaction are verified on the Android emulator — see `AGENTS.md` (AVD `craft`, screenshots, input, theme / language switching). Build the debug package and `adb install -r`; the API key and data survive reinstalls.

## Key boundaries

- A Gift is an internal Craft module, never exported as a standalone APK
- The assistant always uses `.general/`, isolated from every work directory; conversations and drafts are not disposable data
- Works have no data access to each other; `@craft/sdk` storage is namespaced by `giftId + environment`, and Release does not include the test-control Bridge
- Rollback rolls back code only, never module storage data or external side effects
- Only the built-in React, React DOM and `@craft/sdk` are supported; arbitrary npm packages are not

## Source layout

```text
src/App.tsx                 Screen orchestration: overlay state, conversations, removal, preview actions
src/useBootstrap.ts         Cold start: storage gate, saved-session restore, drafts / quick access persistence
src/useVoice.ts             TTS playback and ASR voice input
src/useSquareWorks.ts       Square install / republish / run / develop / uninstall
src/useConversationScroll.ts  Follow-latest scrolling and composer auto-height
src/giftLabels.ts           Gift icon, status and agent-status labels
src/versionGroups.ts        Version-history rows (Square releases + device snapshots, rollback)
src/agent/AgentRuntime.ts   Main/sub-agent loop, tool execution, compaction triggering, per-round context writes
src/agent/tools.ts          Tool definitions, per-conversation tool lists, argument parsing
src/agent/prompts.ts        System prompts (Gift, assistant, sub-agent)
src/agent/gifts.ts          Gift lookup by id or exact name, build status text
src/agent/hooks.ts          The agent ↔ app contract (hooks, confirmation kinds, removable layers)
src/agent/modelClient.ts    DeepSeek Chat Completions client: streaming SSE, native fallback, metadata marker
src/agent/webTools.ts       web_search / read_url on the DeepSeek Search & Fetch APIs
src/agent/context.ts        Pure functions: JSONL codec, line paging, exact edits, compaction cut points
src/agent/contextImage.ts   Archive serialisation + paged PNG rendering
src/conversations.ts        Conversation/agent host: background running, preview foreground gating, persistence
src/foreground.ts           App foreground/background state (Capacitor App plugin)
src/components/             PageHeader, Markdown, Conversation, Composer, drawer, manage & versions sheets, storage gate, back gesture, work rows/cards
src/pages/                  Square and model settings pages
src/speech.ts               DeepSeek TTS / ASR requests and the WAV voice recorder
src/compiler/               Local TSX Worker compiler; project.ts is the core shared with the bundling script
src/native/craft.ts         Capacitor native contract (giftStore / runtime)
src/runtime/                React/SDK runtime for Gifts
src/i18n.ts                 Chinese/English dictionaries and system language detection
src/square/catalog.ts       Square work catalogue (icon, author, releases); works/ is generated output, not committed
square/<id>/workspace/      Square work sources, contract in square/CONTRACT.md
android/                    Native Gift storage (JGit), Preview WebView, plugin bridging
scripts/                    Runtime, WASM assets and Square work bundling
```
