# FreeeAPI

A minimal browser extension and loopback-only OpenAI-compatible API for automating ChatGPT, Kimi, and Google Gemini web interfaces.

## Warning

This project automates provider web UIs rather than using official APIs. It is best-effort, may break when sites change, and must be used in compliance with provider terms. Sign in to each provider in the browser profile before using the API.

## Setup

```bash
npm install
npx playwright install chromium
npm start
```

The API listens only on `http://127.0.0.1:1337`.

Optional environment variables:

- `API_KEY`: require `Authorization: Bearer <key>` for `/v1` routes.
- `BROWSER_PROFILE_DIR`: persistent browser profile used for provider sign-in.
- `HEADLESS=false`: show the browser while automating; sign in when the provider page opens.
- `PORT`: change the loopback port; update the extension URL if changed.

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

Provider values are `openai`, `kimi`, and `google`. If `model` is not a provider name, the planner routes using prompt keywords and defaults to `openai`.

Other endpoints:

- `GET /health`
- `GET /v1/models`

## Tests

```bash
npm test
```

## Limitations

- Non-streaming responses only.
- Only the latest user message is sent to the provider.
- Web automation selectors are best-effort.
- Usage token counts are placeholders.
