# <img src="resources/icon.png" alt="" width="36" valign="middle"> AutoChat

**A Windows and Linux chat app with a fictional AI persona that can remember what you tell it and pick up the conversation later.**

[Download AutoChat](https://github.com/enderliker/autochat/releases/latest) · [Connect a provider](#set-up-a-provider) · [Build from source](#develop-and-package)

![AutoChat desktop window with a sample conversation and navigation for Chat, Relationship, and Settings](docs/images/desktop.png)

## Highlights

- **Use your own provider:** connect Anthropic Messages, OpenAI Chat Completions, OpenAI Responses, or a compatible HTTPS gateway. Search discovered models as you type.
- **Chat with a local model:** choose Ollama to talk to a model installed on this computer through `http://127.0.0.1:11434`. No API key is needed.
- **Decide what stays in memory:** see the message behind a memory, edit or delete it, or mark a topic to avoid. Close follow-up threads whenever you like.
- **Keep the chat on your terms:** pause messages or mute notifications. AutoChat can stay in the tray when its window closes, and your history is stored on this device.
- **English and Spanish:** switch the interface in **Settings → Language** without changing your history. Replies normally match the language you write in.

## Download

Get the latest build from [GitHub Releases](https://github.com/enderliker/autochat/releases/latest). On **Windows x64**, run the `AutoChat-Setup-*-x64.exe` installer. On **Linux x64**, use the AppImage or install the `.deb` on a compatible distribution. After downloading an AppImage, run `chmod +x AutoChat-*.AppImage` before opening it. Releases include `SHA256SUMS` for verifying the downloads.

## Set up a provider

Choose the OpenAI Chat Completions, OpenAI Responses, or Anthropic Messages format. AutoChat works with the official endpoints below and other HTTPS gateways that implement the selected format. Use a base URL, not the full operation URL. AutoChat does not follow redirects or reuse a saved key at a different base URL. Only enter keys and send chat context to a provider you trust. Ollama is also available and needs no key; see [Use Ollama](#use-ollama).

| API format | Default base URL | Operation |
| --- | --- | --- |
| Anthropic Messages | `https://api.anthropic.com` | `POST /v1/messages` |
| OpenAI Chat Completions | `https://api.openai.com` | `POST /v1/chat/completions` |
| OpenAI Responses | `https://api.openai.com` | `POST /v1/responses` |
| Ollama | `http://127.0.0.1:11434` | `POST /api/chat` |

OpenAI formats accept a gateway URL with a versioned path (such as `/v1`); for a bare host AutoChat uses `/v1`. Anthropic Messages normally takes the gateway root and appends `/v1/messages`. Once a key is available, AutoChat requests the provider's model catalog without sending chat history. Type in the model field to filter the suggestions. **Tab** accepts the first match; you can also use **↑/↓** and **Enter**, or click a result. Enter an ID manually if the gateway does not provide a catalog. **Test connection** sends a short test prompt and does not save the key or settings.

### Use Ollama

Install [Ollama](https://ollama.com/download) and start it (running `ollama serve`, or launching the desktop app, listens on `http://127.0.0.1:11434`). Pull at least one model, for example `ollama pull llama3.2`, then pick **Ollama** as the API format in onboarding or Settings and select the model. There is no API key field and AutoChat never sends an `Authorization` header for Ollama.

AutoChat uses Ollama's native API: `GET /api/tags` lists the installed models and `POST /api/chat` writes replies with `stream: false`, `num_ctx` 8192, and a short output budget. Each request also sends `keep_alive: "30m"` so the selected model stays loaded for half an hour after a reply instead of unloading after the default five minutes. The oldest history is dropped when the conversation would not fit, while the system prompt, the instruction, and the latest turns are kept. Reasoning models get `think: false` so they answer directly; if a model rejects that field, AutoChat retries once without it. Ollama replies are requested as JSON because AutoChat expects a structured draft, but **Test connection** does not request JSON.

Plain HTTP is accepted for Ollama only on `localhost`, `127.0.0.1`, and `[::1]`, in packaged builds too; `localhost` is rewritten to `127.0.0.1` because Ollama normally listens there. HTTPS works for a remote server or proxy. A pasted URL ending in `/api`, `/api/chat`, `/api/tags`, or `/v1` is normalized to the base URL. HTTP over a LAN address such as `http://192.168.1.10:11434` is rejected. Ollama requests may take up to 300 seconds because the first load of a model can be slow. HTTPS Ollama servers or proxies that require an `Authorization` header are not supported, because AutoChat never sends one.

When upgrading from an older version, your messages, persona, memories, and relationship data stay on this device. AutoChat keeps supported encrypted credentials, but removes unsupported connection settings and keys rather than forwarding them to a new provider. If the Chat screen asks you to connect a provider, open Settings and enter your API credentials or choose Ollama.

## Using AutoChat

- **Chat:** Press **Enter** to send and **Shift+Enter** for a new line. AutoChat never treats a quiet chat or a short reply as hostility. You can pause messages at any time.
- **Relationship:** See the original message behind a memory, edit or delete memories, mark topics to avoid, and close threads. Threads start from things you mention and may be revisited after 1–5 days. With no reply to the question, AutoChat can follow up once. Open threads expire after 21 days.
- **Settings:** Change the provider, persona, reply style, language, availability, and desktop behavior. Choose concise, natural, or more detailed replies, and turn off **Simulate typing and reading pauses** to skip artificial delays. Turn off **Allow messages the AI starts** to keep replies reactive and stop unsolicited messages, follow-ups, and thread check-ins. Muting suppresses notifications and postpones thread questions. Quit AutoChat to stop the background process.

## Privacy

AutoChat cannot see outside its own window. It stores history, memory, and settings in Electron’s local `userData` directory (normally `%APPDATA%\AutoChat` on Windows or `~/.config/AutoChat` on Linux). To draft messages, the active provider receives up to 40 recent messages with up to 1,600 characters per message, user-message IDs, selected memories, and relevant persona, relationship, and thread context. Avoid sharing anything you do not want sent to that provider.

Topics to avoid omit literal matches (case and accent insensitive) along with original and associated messages. They cannot reliably catch every paraphrase or revoke information already sent. Deleting a memory closes its related thread but does not erase chat history.

API keys are encrypted with the operating system and bound to the configured provider and endpoint. On Linux, unlock KWallet or Secret Service to save a key. AutoChat does not write new keys in plaintext. `logs/main.log` contains status codes and token counts, not keys, chat history, or provider error bodies. Ollama uses no key, so it never touches the OS keyring and never receives a key saved for another provider.

Ollama does not always keep data on this computer. With the default `http://127.0.0.1:11434` the prompts go to the Ollama process on this device, but any address you configure is used as-is: a remote Ollama server or proxy receives the same context, and Ollama can itself run models that forward requests to a cloud service. Check how your Ollama server and model are configured before sending anything you want to keep local.

## Develop and package

Use Node.js 22.13+ on the 22.x line, or 24+, and a graphical session.

```sh
npm ci
npm run dev
npm test
npm run build
```

Use `npm run dist` on Linux to produce an AppImage and `.deb` in `dist/`. If FUSE is unavailable, launch the AppImage with `--appimage-extract-and-run`. Use `npm run dist:win` on Windows to build the x64 NSIS installer, or `npm run dist:win:zip` for a portable ZIP (extract it, then open `AutoChat.exe`). For public Windows distribution, configure your organization’s signing credentials in the build environment; credentials must not be committed. Verify the build on a Windows machine before distribution.

Tests use fixtures and a loopback HTTP server, not paid API requests. Only development builds accept an `http://localhost` API override. An isolated Linux developer profile can be run with `XDG_CONFIG_HOME="$(mktemp -d)" AUTOCHAT_TIME_SCALE=60 npm run dev`. The time scale affects simulated scheduling, not API requests.

## Release process

GitHub Actions checks commits to `main` and pull requests on Linux and Windows. To release, update `package.json` and `package-lock.json` together, then push a matching `vMAJOR.MINOR.PATCH` tag from the release commit. The tag workflow reruns tests, builds a native Windows x64 NSIS installer plus Linux x64 AppImage and `.deb`, and publishes them with `SHA256SUMS` only after both builds succeed. Releases follow the repository's access settings.

## Contributing and License

See [CONTRIBUTING.md](CONTRIBUTING.md) for local development and issue reporting. AutoChat is available under either the [MIT License](LICENSE) or the [Apache License, Version 2.0](LICENSE-APACHE), at your option. Third-party dependencies retain their own licenses.
