import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createExtensionBridge } from '../extension-bridge.js';
import { createRequestHandler } from '../server.js';

async function startServer(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('extension bridge delivers commands once and resolves responses', async () => {
  const bridge = createExtensionBridge({ timeoutMs: 1000 });
  const promise = bridge.request({ provider: 'google', prompt: 'Hello' });
  const command = bridge.poll();

  assert.equal(command.provider, 'google');
  assert.equal(command.prompt, 'Hello');
  assert.equal(bridge.poll(), null);
  assert.equal(bridge.respond(command.requestId, 'Hi'), true);
  assert.equal(await promise, 'Hi');
});

test('extension bridge filters polls by provider', async () => {
  const bridge = createExtensionBridge({ timeoutMs: 1000 });
  const promise = bridge.request({ provider: 'google', prompt: 'Hello' });

  assert.equal(bridge.poll('openai'), null);
  const command = bridge.poll('google');
  assert.equal(command.provider, 'google');
  bridge.respond(command.requestId, 'Hi');
  assert.equal(await promise, 'Hi');
});

test('extension bridge rejects failed requests', async () => {
  const bridge = createExtensionBridge({ timeoutMs: 1000 });
  const promise = bridge.request({ provider: 'openai', prompt: 'Hello' });
  const command = bridge.poll();

  assert.equal(bridge.fail(command.requestId, 'No tab'), true);
  await assert.rejects(promise, (error) => error.statusCode === 502);
});

test('extension transport completes chat completion through bridge', async (t) => {
  const base = await startServer(t, createRequestHandler());
  const completionPromise = fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'google',
      transport: 'extension',
      messages: [{ role: 'user', content: 'Hello' }]
    })
  }).then((response) => response.json());

  let command;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const pollResponse = await fetch(`${base}/extension/poll`);
    const data = await pollResponse.json();
    if (data.command) {
      command = data.command;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.ok(command);
  assert.equal(command.provider, 'google');

  const response = await fetch(`${base}/extension/response`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: command.requestId, content: 'Hi from extension' })
  });
  assert.equal(response.status, 200);

  const data = await completionPromise;
  assert.equal(data.choices[0].message.content, 'Hi from extension');
});

test('extension endpoints allow provider origins', async (t) => {
  const base = await startServer(t, createRequestHandler());
  const response = await fetch(`${base}/extension/poll?provider=google`, {
    headers: { Origin: 'https://gemini.google.com' }
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://gemini.google.com');

  const preflight = await fetch(`${base}/extension/response`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://gemini.google.com',
      'Access-Control-Request-Method': 'POST'
    }
  });

  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://gemini.google.com');
});
