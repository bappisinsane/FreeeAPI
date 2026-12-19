import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequestHandler } from '../server.js';

async function startServer(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('health endpoint', async (t) => {
  const base = await startServer(t, createRequestHandler());
  const response = await fetch(`${base}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test('models endpoint', async (t) => {
  const base = await startServer(t, createRequestHandler());
  const response = await fetch(`${base}/v1/models`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.object, 'list');
  assert.deepEqual(data.data.map((model) => model.id), ['openai', 'kimi', 'google']);
});

test('chat completions endpoint', async (t) => {
  const base = await startServer(t, createRequestHandler({
    apiKey: 'test-key',
    swarm: async ({ messages, requestedProvider }) => ({
      provider: requestedProvider,
      content: `echo:${messages.at(-1).content}`
    })
  }));
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-key',
      Origin: 'chrome-extension://test'
    },
    body: JSON.stringify({
      model: 'google',
      messages: [{ role: 'user', content: 'Hello' }]
    })
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), 'chrome-extension://test');
  const data = await response.json();
  assert.equal(data.object, 'chat.completion');
  assert.equal(data.provider, 'google');
  assert.equal(data.choices[0].message.content, 'echo:Hello');
});

test('chat completions requires authentication when configured', async (t) => {
  const base = await startServer(t, createRequestHandler({ apiKey: 'test-key' }));
  const response = await fetch(`${base}/v1/models`);
  assert.equal(response.status, 401);
});

test('chat completions validates messages', async (t) => {
  const base = await startServer(t, createRequestHandler());
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [] })
  });
  assert.equal(response.status, 400);
});
