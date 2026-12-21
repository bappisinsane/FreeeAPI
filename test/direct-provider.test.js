import test from 'node:test';
import assert from 'node:assert/strict';
import { directChatCompletion, directStreamChatCompletion, hasDirectCredentials } from '../direct-provider.js';

function setEnv(t, name, value) {
  const previous = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

test('direct credentials detection', (t) => {
  setEnv(t, 'DEEPSEEK_API_KEY', 'test-key');
  assert.equal(hasDirectCredentials('deepseek'), true);
  assert.equal(hasDirectCredentials('claude'), false);
});

test('direct chat completion uses official endpoint', async (t) => {
  setEnv(t, 'DEEPSEEK_API_KEY', 'test-key');
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'deepseek-chat');
    assert.equal(body.messages[0].content, 'Hello');
    return new Response(JSON.stringify({ choices: [{ message: { content: 'direct' } }] }), { status: 200 });
  };

  const content = await directChatCompletion({
    provider: 'deepseek',
    messages: [{ role: 'user', content: 'Hello' }],
    fetchImpl
  });
  assert.equal(content, 'direct');
});

test('claude direct completion uses messages format', async (t) => {
  setEnv(t, 'ANTHROPIC_API_KEY', 'test-key');
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(options.headers['x-api-key'], 'test-key');
    const body = JSON.parse(options.body);
    assert.equal(body.system, 'Be nice');
    assert.equal(body.messages[0].role, 'user');
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'claude' }] }), { status: 200 });
  };

  const content = await directChatCompletion({
    provider: 'claude',
    messages: [
      { role: 'system', content: 'Be nice' },
      { role: 'user', content: 'Hello' }
    ],
    fetchImpl
  });
  assert.equal(content, 'claude');
});

test('direct streaming parses SSE', async (t) => {
  setEnv(t, 'QWEN_API_KEY', 'test-key');
  const fetchImpl = async () => new Response(
    'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":" world"}}]}\n\n' +
    'data: [DONE]\n\n',
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );

  const chunks = [];
  for await (const delta of directStreamChatCompletion({
    provider: 'qwen',
    messages: [{ role: 'user', content: 'Hello' }],
    fetchImpl
  })) {
    chunks.push(delta);
  }
  assert.deepEqual(chunks, ['Hello', ' world']);
});

test('direct completion requires credentials', async (t) => {
  const previous = process.env.XAI_API_KEY;
  delete process.env.XAI_API_KEY;
  t.after(() => {
    if (previous !== undefined) process.env.XAI_API_KEY = previous;
  });

  await assert.rejects(
    directChatCompletion({
      provider: 'grok',
      messages: [{ role: 'user', content: 'Hello' }],
      fetchImpl: async () => {}
    }),
    (error) => error.statusCode === 400
  );
});

test('google direct completion uses native format', async (t) => {
  setEnv(t, 'GOOGLE_API_KEY', 'test-key');
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=test-key');
    const body = JSON.parse(options.body);
    assert.equal(body.contents[0].parts[0].text, 'Hello');
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'google' }] } }] }), { status: 200 });
  };

  const content = await directChatCompletion({
    provider: 'google',
    messages: [{ role: 'user', content: 'Hello' }],
    fetchImpl
  });
  assert.equal(content, 'google');
});

test('google direct streaming parses SSE', async (t) => {
  setEnv(t, 'GOOGLE_API_KEY', 'test-key');
  const fetchImpl = async (url) => {
    assert.ok(url.includes('streamGenerateContent?alt=sse&key=test-key'));
    return new Response(
      'data: {"candidates":[{"content":{"parts":[{"text":"Hello"}]}}]}\n\n' +
      'data: {"candidates":[{"content":{"parts":[{"text":" world"}]}}]}\n\n',
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
    );
  };

  const chunks = [];
  for await (const delta of directStreamChatCompletion({
    provider: 'google',
    messages: [{ role: 'user', content: 'Hello' }],
    fetchImpl
  })) {
    chunks.push(delta);
  }
  assert.deepEqual(chunks, ['Hello', ' world']);
});
