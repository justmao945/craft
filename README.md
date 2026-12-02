# Craft

**Put personal agents, apps, and information access back in individual hands.**

Craft is an open-source personal agent for Android. Talk to it directly to create your own tools, workflows, and app modules—called **Gifts** in Craft.

## Why Craft

- **Personal agents should not belong to big tech.** Everyone should be able to own an open-source agent, understand what it stores and does, and modify it.
- **Apps should not only come from big companies.** Anyone should be able to build an app for themselves, starting with an idea rather than a team or an app-store review.
- **Attention and information distribution should not be controlled by platforms alone.** Everyone should be able to own a recommendation system and control their own information feed.

Craft is not another closed platform. It is a starting point for software that individuals can own and grow themselves.

## What You Can Do Today

- Chat with your assistant, search for information, and use images and voice.
- Create personal tools for focus, budgeting, habits, travel, vocabulary, and more—starting with a sentence.
- Let the agent keep building in the background and report back in the conversation.
- Test Gifts in a real preview and keep Drafts, Releases, and version history.
- Inspect, modify, and share the source code of your Gifts.

Gifts are app modules that run inside Craft, not standalone APKs. All sources live in one git repository on the device (a clone of the [gifts repository](https://github.com/justmao945/gifts)): each Gift is a directory, installing compiles it on device, and the Square syncs with upstream. Your own Gifts live in the same repository and can be pushed to your own fork; anyone can contribute a Gift upstream with a single pull request.

## Getting Started

1. Install `craft-release.apk`.
2. Allow file access so Craft can save conversations, source code, and builds.
3. Add your DeepSeek API key in Model Settings.
4. Tell Craft what you want, for example: **“Build a small tool that tracks how much water I drink each day.”**

## Data and Boundaries

- Conversations, Gift source code, builds, and version history are stored on your device in `Documents/Craft`.
- Your API key is encrypted with Android Keystore.
- Model inference, web search, and image uploads currently use DeepSeek; they are not processed locally.
- Gifts have isolated data, and the assistant's memory does not belong to any Gift.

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

See [AGENTS.md](AGENTS.md) for emulator setup, UI verification, and project conventions. To add or improve a Square Gift, contribute to [justmao945/gifts](https://github.com/justmao945/gifts).
