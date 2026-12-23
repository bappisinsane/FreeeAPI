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
  assert.deepEqual(data.data.map((model) => model.id), ['openai', 'kimi', 'google', 'deepseek', 'grok', 'claude', 'qwen']);
});

test('accounts endpoint', async (t) => {
  const base = await startServer(t, createRequestHandler({
    accounts: [{ id: 'a1', provider: 'openai', profileDir: '/tmp/a1' }]
  }));
  const response = await fetch(`${base}/v1/accounts`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    object: 'list',
    data: [{ id: 'a1', provider: 'openai' }]
  });
});

test('providers endpoint', async (t) => {
  const base = await startServer(t, createRequestHandler());
  const response = await fetch(`${base}/v1/providers`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.object, 'list');
  assert.deepEqual(data.data.map((provider) => provider.id), ['openai', 'kimi', 'google', 'deepseek', 'grok', 'claude', 'qwen']);
  assert.ok(data.data.every((provider) => ['ready', 'needs_login', 'error'].includes(provider.state)));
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

test('chat completions streams SSE', async (t) => {
  async function* swarmStream() {
    yield { provider: 'openai', content: 'Hello', done: false };
    yield { provider: 'openai', content: ' world', done: false };
    yield { provider: 'openai', content: '', done: true };
  }

  const base = await startServer(t, createRequestHandler({ swarmStream }));
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai',
      stream: true,
      messages: [{ role: 'user', content: 'Hello' }]
    })
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const text = await response.text();
  assert.ok(text.includes('"content":"Hello"'));
  assert.ok(text.includes('"content":" world"'));
  assert.ok(text.includes('data: [DONE]'));
});

test('chat completions stream errors before start return non-200', async (t) => {
  async function* swarmStream() {
    const error = new Error('Provider failed to start');
    error.statusCode = 502;
    throw error;
  }

  const base = await startServer(t, createRequestHandler({ swarmStream }));
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai',
      stream: true,
      messages: [{ role: 'user', content: 'Hello' }]
    })
  });

  assert.equal(response.status, 502);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const data = await response.json();
  assert.equal(data.error.message, 'Provider failed to start');
  assert.equal(data.error.type, 'api_error');
});

test('chat completions stream errors during stream send error and DONE', async (t) => {
  async function* swarmStream() {
    yield { provider: 'openai', content: 'Hello', done: false };
    throw new Error('Stream broke mid-response');
  }

  const base = await startServer(t, createRequestHandler({ swarmStream }));
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai',
      stream: true,
      messages: [{ role: 'user', content: 'Hello' }]
    })
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const text = await response.text();
  assert.ok(text.includes('"content":"Hello"'));
  assert.ok(text.includes('"error":{"message":"Stream broke mid-response"}'));
  assert.ok(text.trimEnd().endsWith('data: [DONE]'));
});

test('direct official API routing', async (t) => {
  const previous = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'test-direct-key';
  t.after(() => {
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = previous;
  });

  const directFetch = async (url) => {
    assert.equal(url, 'https://api.deepseek.com/v1/chat/completions');
    return new Response(JSON.stringify({ choices: [{ message: { content: 'direct' } }] }), { status: 200 });
  };
  const base = await startServer(t, createRequestHandler({ directFetch }));
  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'deepseek-chat',
      messages: [{ role: 'user', content: 'Hello' }]
    })
  });

  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.provider, 'deepseek');
  assert.equal(data.choices[0].message.content, 'direct');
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
