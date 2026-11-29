# Craft

Craft is a self-growing Android host. Its assistant answers questions, manages files and supervises persistent work sessions that build **Gifts**: internal TSX feature modules, productivity tools and small games, never standalone APKs. Each Gift has its own source git repository, Draft/Release builds and version history.

The UI follows system language and light/dark theme. Chinese calls a Gift “作品”; code and storage contracts use `Gift`.

## Current product

- **One assistant surface**: the persistent home conversation is the only development entry. The drawer lists Gifts; its search appears only when there are more than five. Tap a runnable Gift to open it; long-press to manage releases, project files and snapshots.
- **Asynchronous work sessions**: `work start/send` posts to a Gift's persistent session and returns immediately. Busy sessions queue follow-ups. Completion reports arrive in the assistant chat and model context. The same Gift id resumes the same source tree and JSONL model context.
- **No direct development UI**: the assistant cannot edit/build/publish Gift sources itself. New work sessions create a Gift once, then use only that Gift's development tools. Active model calls and unconsumed queues are process-local; persisted sessions can be resumed after restart.
- **Square through tools**: six bundled works are discovered, installed and removed through the assistant. Installing writes sources, a Release build and the first snapshot. Removing a Square Gift requires confirmation and deletes its project, sessions and history too.
- **Independent release and project**: ordinary Gift management can remove the installed release while keeping sources, or delete sources/history while keeping the release runnable. Removing both removes the registry entry.
- **Composer**: image attachment, native camera, voice input and quick/recent Gift access. Every assistant reply has its own read-aloud button.
- **Real previews**: Draft opens in a native WebView with semantic inspection, screenshots, click/input and logs. Background sessions continue off-screen; preview actions wait until Craft may show them.
- **Persistence**: model context is checkpointed every round; binding a Gift selects its JSONL context store. Shared storage survives app uninstall, although a reinstalled app cannot decrypt the old Keystore-encrypted API key.

## Agent tools

All tools use function calling. A newly created Gift session has only `gift create`; once bound, its fixed development tools appear.

| Scope | Tools |
|---|---|
| Assistant | `gift list/create/open/remove`, `work start/send/status/stop`, `square list/install/remove`, private-workspace `file list/read/write/edit`, `web search/read`, `memory search/read/write/list/remove` |
| Gift work session | Current-Gift `file`, `build`, `preview inspect/screenshot/click/input/logs`, `delegate`, `publish`, `web` |
| Development subagent | Current-Gift `file`, `build`, `preview`, `web`; no publishing, delegation or memory |

Publishing and removals require user confirmation. A subagent shares the Gift sources but cannot create Gifts, publish or delegate again. Web search/fetch uses DeepSeek's Search & Fetch APIs and returns sources for citation.

## Context and assistant memory

The assistant and every Gift use the same context engine: token-triggered digest compaction, overflow retry, cumulative file-operation state and latest-preview-image pruning. Persistence is deliberately separate:

- **Trigger**: provider-reported prompt tokens exceed the fixed 1M window × 30% (300k), or an overflow/`length` response forces recovery. The latest ~20k characters stay verbatim; non-forced compaction skips digests under 20k characters. The cut never leaves a leading tool result.
- **Assistant store**: user, model/tool and final-reply events are appended to `craft.db`; compaction changes only its derived snapshot. Restore uses snapshot + later tail events, with exact earlier events available through memory search/read.
- **Gift work store**: each Gift has only `<giftId>/context.jsonl`, containing its current compacted model working set. It has no independent UI conversation or database events; work cards and reports belong to the assistant chat. Compacted Gift messages survive only as the digest.
- **Images**: preview captures are downscaled to a 1280px longest edge and JPEG-encoded. User images and previews are uploaded to DeepSeek Files API with a 30-day expiry; model events and JSONL persist only `file_id`, never inline image Base64. Only the newest preview image stays in the live working context.
- **Assistant-only search**: general events are indexed at insert into `craft.db` using Android SQLite FTS4, system ICU `Intl.Segmenter` terms and smoothed BM25 over `matchinfo`. Search streams matching rows and retains only the best results; `memory read` retrieves raw events around a hit.
- **Explicit notes**: when the user asks Craft to remember something durable, `memory write` stores an independent editable `note:<id>` document. Notes and events share search but are labelled `note/event`; `list`, updating by id and `remove` keep notes correct. Gift sessions and subagents have no long-term memory tool.

## Storage

All persistent data is native shared storage under `/storage/emulated/0/Documents/Craft/`; Android 11+ requires “All files access”. There is no browser storage adapter.

```text
gifts.json                              Gift registry
craft.db                                Assistant-only UI/model events, snapshot, FTS and notes
<giftId>/context.jsonl                  Compactable Gift model working context
<giftId>/workspace/**                   Sources, gift.json and .git (agent cannot see .git)
<giftId>/snapshots/<commit>/meta.json   Snapshot metadata
<giftId>/builds/<id>/{app.js,app.css}   Immutable builds
<giftId>/draft.json / release.json      Build pointers
.general/workspace/**                   Assistant private files
session.json                            Composer drafts, opened and pinned Gift ids
agent-config.json                       Model settings; API key encrypted with Android Keystore
```

Only live agents, Gift work UI state, confirmations, preview foreground state and streaming text are memory-only. Rollback changes code, never Gift storage data or external side effects. `@craft/sdk` storage is namespaced by Gift and Draft/Release environment.

## Stack and build

React · TypeScript · Vite · Capacitor 7 · Java Android · JGit · SQLite FTS4 · esbuild-wasm · Zod. The fixed model is DeepSeek `deepseek-flash` with a 1M context window; API key and thinking level are editable. Responses stream over SSE with native HTTP fallback.

Requires JDK 21 and Android SDK (minSdk 26):

```bash
npm install
npm run build
npm run lint
npx cap sync android
export JAVA_HOME=$HOME/.local/share/craft-toolchain/jdk
export ANDROID_SDK_ROOT=$HOME/.local/share/craft-toolchain/android-sdk
(cd android && ./gradlew assembleDebug)
$ANDROID_SDK_ROOT/platform-tools/adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

UI verification is Android-emulator only; there is no browser harness or dev server. See `AGENTS.md` for the AVD, WebView devtools and input/screenshot procedures.

## Source layout

```text
src/App.tsx                    Assistant screen, drawer, settings, Gift management and work mailbox host
src/conversations.ts           Persistent conversations, asynchronous queues and report delivery
src/agent/AgentRuntime.ts      Main/subagent loops, domain-tool dispatch and compaction
src/agent/tools.ts             Domain tool schemas and scope-specific tool lists
src/agent/giftTools.ts         Gift lifecycle tool actions
src/agent/squareTools.ts       Square discovery/install/removal actions
src/agent/memory.ts            System tokenization, event/note search and explicit notes
src/agent/context.ts           JSONL codec, text digest, edits and compaction cut points
src/agent/contextStore.ts      Assistant SQLite and Gift JSONL persistence adapters
src/agent/imageClient.ts       DeepSeek Files API image uploads
src/agent/hooks.ts             Agent ↔ app events, work mailbox and confirmation contracts
src/agent/modelClient.ts       DeepSeek streaming client and native fallback
src/agent/prompts.ts           Assistant, Gift session and subagent system prompts
src/native/craft.ts            Capacitor storage/runtime contracts
src/components/                Conversation, Composer, Drawer, manage/version sheets and shared UI
src/pages/SettingsPage.tsx     Model settings
src/square/                    Bundled-work catalogue, installation and generated bundles
src/compiler/                  Local TSX Worker compiler
src/runtime/                   Gift React/SDK runtime
square/<id>/workspace/         Square Gift sources; see square/CONTRACT.md
android/.../CraftDatabase.java    Shared craft.db schema, WAL and FTS4
android/.../EventStore.java       Transactional events, UI pages and snapshot recovery
android/.../AssistantMemory.java  Assistant-only event/note search and notes
android/                       Native Gift storage, JGit, previews and plugin bridges
scripts/                       Runtime assets and Square bundling
```

## Boundaries

- Gifts are internal modules and cannot access each other's data.
- Only React, React DOM and `@craft/sdk` imports are supported in Gifts; arbitrary npm packages and network access are not.
- The assistant's `.general/` workspace and memory never belong to a Gift.
- Release runtime does not expose the development test-control bridge.
