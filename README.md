# FreeeAPI

A browser extension and OpenAI-compatible API for automating multiple AI web interfaces.

## Warning

This project automates provider web UIs rather than using official APIs. It is best-effort, may break when sites change, and must be used in compliance with provider terms. Sign in to each provider in the browser profile before using the API.

## Setup

```bash
npm install
npx playwright install chromium
npm start
```

The API defaults to `http://127.0.0.1:1337`. Browser contexts are reused across requests, with a fresh page per request.

Optional environment variables:

- `API_KEY`: require `Authorization: Bearer <key>` for `/v1` routes.
- `BROWSER_PROFILE_DIR`: persistent browser profile used for provider sign-in.
- `HEADLESS=false`: show the browser while automating; sign in when the provider page opens.
- `PORT`: change the port; update the extension URL if changed.
- `HOST`: change the bind address; keep the default for local-only use.
- `FREE_API_ACCOUNTS`: JSON array of accounts for round-robin routing.

Example accounts configuration:

```bash
export FREE_API_ACCOUNTS='[{"id":"gpt-1","provider":"openai","profileDir":"/profiles/gpt-1"},{"id":"gemini-1","provider":"google","profileDir":"/profiles/gemini-1"}]'
```

## Desktop app

Run:

```bash
npm run desktop
```

The desktop app starts the universal API on loopback and shows the API URL in the window. Use the provider sidebar to open a sign-in browser window for each provider. Sign in there and close the browser window when finished. Each provider uses its own persistent profile.

## Browser extension

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Choose **Load unpacked** and select the `extension/` directory.

The popup provides provider selection, an optional API key field, a prompt box, and a response area.

## API

```bash
curl http://127.0.0.1:1337/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"openai","messages":[{"role":"user","content":"Hello"}]}'
```

Provider values are `openai`, `kimi`, `google`, `deepseek`, `grok`, `claude`, and `qwen`. If `model` is not a provider name, the planner routes using prompt keywords and defaults to `openai`.

## Direct official APIs

Set provider API keys to bypass browser automation for these providers:

- `DEEPSEEK_API_KEY`
- `XAI_API_KEY`
- `ANTHROPIC_API_KEY`
- `QWEN_API_KEY` or `DASHSCOPE_API_KEY`

When a key is present, requests for that provider use the official API. Otherwise, FreeeAPI falls back to browser automation. Provider charges may apply.

Use actual model names such as `deepseek-chat`, `grok-3`, `claude-3-5-sonnet-latest`, and `qwen-plus`, or use the provider ID to select the default model.

Streaming uses server-sent events:

```bash
curl -N http://127.0.0.1:1337/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"openai","stream":true,"messages":[{"role":"user","content":"Hello"}]}'
```

Other endpoints:

- `GET /health`
- `GET /v1/models`
- `GET /v1/accounts`
- `GET /v1/providers`

Chat completions accept optional `idempotencyKey` for non-streaming requests and `conversationId` for per-conversation memory.

## Docker

```bash
docker compose up --build
```

Docker Compose publishes only `127.0.0.1:1337` and stores the browser profile in a named volume.

## Extension prototype

Load the `extension/` folder as an unpacked extension in Chrome, Edge, or Brave.

1. Start the API with `npm start`.
2. Open ChatGPT, Gemini, or Qwen in a browser tab.
3. Send a chat completion with `"transport": "extension"`.

The prototype uses HTTP polling between the extension and local API instead of WebSocket to avoid new dependencies. Streaming is not supported for extension transport yet.

## Tests

```bash
npm test
```

CI runs the same test command on pushes and pull requests.

## Limitations

- Multi-turn context is included as text in the prompt, not as a native provider conversation.
- Web automation selectors are best-effort.
- Usage token counts are placeholders.
- Advanced image generation, tool calling, and native provider APIs are not included.
