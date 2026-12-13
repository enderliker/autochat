# Contributing to AutoChat

AutoChat is an Electron desktop app. The renderer handles the interface; provider requests, key storage, and local history run in the main process. Keep those boundaries intact when making changes.

## Develop locally

```sh
npm ci
npm run dev
npm test
npm run build
```

See [AGENTS.md](AGENTS.md) for project conventions. Keep the English and Spanish interfaces in sync and use synthetic chat data when adding fixtures or screenshots. Both Windows and Linux CI must pass before a release.

## Report an issue

Include your operating system, AutoChat version, what you expected, and what happened. For provider issues, give the API format and a non-sensitive copy of the error. Do not include API keys, private chat messages, or raw provider requests or responses.
