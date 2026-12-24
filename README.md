# Kaiwu Craft

**Put personal agents, apps, and information access back in individual hands.**

Kaiwu Craft (开物) is an open-source personal agent for Android. Talk to it directly to create your own tools, workflows, and app modules—called **Apps** in Kaiwu Craft.

## Why Kaiwu Craft

- **Personal agents should not belong to big tech.** Everyone should be able to own an open-source agent, understand what it stores and does, and modify it.
- **Apps should not only come from big companies.** Anyone should be able to build an app for themselves, starting with an idea rather than a team or an app-store review.
- **Attention and information distribution should not be controlled by platforms alone.** Everyone should be able to own a recommendation system and control their own information feed.

Kaiwu Craft is not another closed platform. It is a starting point for software that individuals can own and grow themselves.

## What You Can Do Today

- Chat with your assistant, search for information, and use images and voice.
- Create personal tools for focus, budgeting, habits, travel, vocabulary, and more—starting with a sentence.
- Let the agent keep building in the background and report back in the conversation.
- Test Apps in a real preview and keep Drafts, Releases, and version history.
- Inspect, modify, and share the source code of your Apps.
- Give each created App a purpose-drawn icon that stays with its draft and release builds.

Apps are app modules that run inside Kaiwu Craft, not standalone APKs. Every App under `apps/<id>/` is precompiled and preinstalled with Kaiwu Craft. Apps created by the coding agent are compiled on device, and their workspaces are stored as plain files under `Documents/Craft/apps/<id>/`.

## Getting Started

1. Install `craft-release.apk`.
2. Allow file access so Kaiwu Craft can save conversations, source code, and builds.
3. Pick the model and thinking effort for each purpose (chat, development, scheduled agent runs, subagent), compaction threshold and subagent concurrency (1–6, default 3) in Model; model changes save automatically. Configure each provider's API key under Sign in (DeepSeek, OpenCode Go or Kimi Code); signing in saves the entered key on this device without online verification.
4. Tell Kaiwu Craft what you want, for example: **“Build a small tool that tracks how much water I drink each day.”**

## Data and Boundaries

- App source code, builds, and version history are stored on your device in `Documents/Craft`; the
  assistant's conversation database, tasks and encrypted settings live in Craft's private storage.
- API keys are encrypted with Android Keystore; each provider key is sent only to that provider.
- Sign in shows each provider's API account info: DeepSeek balance, OpenCode Go's 5-hour, weekly and monthly usage limits, or Kimi Code's 5-hour, 7-day and monthly plan quota.
- Model inference uses the provider and thinking effort chosen for that purpose. DeepSeek also
  provides its search/fetch APIs, speech, image uploads and account balance. Kimi Code (K3.1 Pro /
  K3.2 Flash subscription models) uses its own Kimi Code web search and fetch services on the
  allowlisted `/coding/v1/search` and `/coding/v1/fetch` endpoints with the saved Kimi Code key;
  fetch falls back to Craft's local page reader, which never receives the Kimi Code key, and search
  never falls back to public engines. OpenCode Go uses keyless public search (Parallel and Exa MCP
  primary; Keenable public endpoint only as a fallback when both return nothing) with a local page
  reader. OpenCode Go and Kimi Code have no speech or balance service. Kimi Code has no published
  per-token or per-search price, so its usage shows cost as unavailable.
- Chat, scheduled assistant runs and App development can all call subagents to handle independent
  subtasks in parallel. Each parent session runs at most the configured number of subagents at once
  (1–6, default 3); extra subagent tasks queue. No subagent can delegate again or call `work`;
  scheduled-task subagents have no tools.
- Attached images are resized to at most 1568px and compressed toward 500 KiB before upload;
  DeepSeek stores them through its Files API, while OpenCode Go and Kimi Code receive inline image
  URLs.
- Every App and environment runs on its own origin with isolated data, and the assistant's memory
  does not belong to any app.

## Long-Term Direction

A personal agent should do more than answer questions. It should help individuals build their own apps, organize their information, and eventually run their own recommendation systems.

Own your tools. Understand the rules. Control your own information feed.

## Contribute

React · TypeScript · Capacitor · Android · SQLite.

JDK 21 and the Android SDK are required:

```bash
npm install
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

See [AGENTS.md](AGENTS.md) for emulator setup, UI verification, and project conventions. To add or improve a preinstalled App, contribute to [justmao945/craft](https://github.com/justmao945/craft).
