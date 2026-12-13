# AutoChat

- Install with `npm ci`. Validate with `npm test` and `npm run build`. Package with `npm run dist` on Linux or `npm run dist:win` on Windows.
- Use strict TypeScript. Do not add inline comments.
- Keep transitions in `src/main/conversation.ts` atomic: update related state together before persisting and publishing it.
- Keep English and Spanish renderer and desktop text in sync. Do not translate user-authored content or provider protocol fields.
- Never log credentials, chat content, memories, prompts, or raw provider responses or errors. Logs contain only known status codes and numeric metrics.
- Do not commit local data, credentials, build outputs, or `.codex/`.
- Keep release tags in sync with the version in `package.json` and `package-lock.json`. Publish installers from the native Windows and Linux jobs in `.github/workflows/release.yml`.
