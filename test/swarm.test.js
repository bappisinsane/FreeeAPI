import test from 'node:test';
import assert from 'node:assert/strict';
import { planProvider, resetAccountRotations, runSwarm, runSwarmStream } from '../swarm.js';

test('planner uses requested provider', () => {
  assert.equal(planProvider({ prompt: 'Hello', requestedProvider: 'google' }), 'google');
});

test('planner routes provider keywords', () => {
  assert.equal(planProvider({ prompt: 'Ask Gemini' }), 'google');
  assert.equal(planProvider({ prompt: 'Ask ChatGPT' }), 'openai');
  assert.equal(planProvider({ prompt: 'Ask Kimi' }), 'kimi');
  assert.equal(planProvider({ prompt: 'Ask DeepSeek' }), 'deepseek');
  assert.equal(planProvider({ prompt: 'Ask Grok' }), 'grok');
  assert.equal(planProvider({ prompt: 'Ask Claude' }), 'claude');
  assert.equal(planProvider({ prompt: 'Ask Qwen' }), 'qwen');
});

test('planner defaults to openai', () => {
  assert.equal(planProvider({ prompt: 'Hello' }), 'openai');
});

test('swarm executes selected worker', async () => {
  const calls = [];
  const result = await runSwarm({
    messages: [{ role: 'user', content: 'Hello Kimi' }],
    execute: async (provider, prompt) => {
      calls.push({ provider, prompt });
      return 'Hi';
    }
  });

  assert.equal(result.provider, 'kimi');
  assert.equal(result.content, 'Hi');
  assert.deepEqual(calls, [{ provider: 'kimi', prompt: 'Hello Kimi' }]);
});

test('swarm includes conversation context', async () => {
  let receivedPrompt;
  await runSwarm({
    messages: [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'How are you?' }
    ],
    execute: async (provider, prompt) => {
      receivedPrompt = prompt;
      return 'ok';
    }
  });

  assert.equal(receivedPrompt, 'User: Hi\n\nAssistant: Hello\n\nHow are you?');
});

test('swarm rotates accounts', async () => {
  resetAccountRotations();
  const accounts = [
    { id: 'a1', provider: 'openai', profileDir: '/tmp/a1' },
    { id: 'a2', provider: 'openai', profileDir: '/tmp/a2' }
  ];
  const selected = [];
  const execute = async (provider, prompt, { account } = {}) => {
    selected.push(account.id);
    return 'ok';
  };

  await runSwarm({ messages: [{ role: 'user', content: 'Hello' }], accounts, execute });
  await runSwarm({ messages: [{ role: 'user', content: 'Hello' }], accounts, execute });

  assert.deepEqual(selected, ['a1', 'a2']);
});

test('swarm streams deltas', async () => {
  async function* executeStream() {
    yield 'Hello';
    yield ' world';
  }

  const chunks = [];
  for await (const chunk of runSwarmStream({
    messages: [{ role: 'user', content: 'Hello' }],
    executeStream
  })) {
    chunks.push(chunk);
  }

  assert.deepEqual(chunks.map((chunk) => chunk.content), ['Hello', ' world', '']);
  assert.equal(chunks.at(-1).done, true);
});

test('swarm rejects unsupported provider', async () => {
  await assert.rejects(
    runSwarm({
      messages: [{ role: 'user', content: 'Hello' }],
      requestedProvider: 'invalid',
      execute: async () => 'unused'
    }),
    (error) => error.statusCode === 400
  );
});

test('swarm retries transient worker failures', async () => {
  let attempts = 0;
  const result = await runSwarm({
    messages: [{ role: 'user', content: 'Hello' }],
    execute: async () => {
      attempts += 1;
      if (attempts < 3) throw new Error('temporary failure');
      return 'ok';
    }
  });

  assert.equal(result.content, 'ok');
  assert.equal(attempts, 3);
});

test('swarm does not retry response timeouts', async () => {
  let attempts = 0;
  await assert.rejects(
    runSwarm({
      messages: [{ role: 'user', content: 'Hello' }],
      execute: async () => {
        attempts += 1;
        throw new Error('Timed out waiting for the provider response');
      }
    }),
    (error) => error.statusCode === 502
  );
  assert.equal(attempts, 1);
});

test('swarm does not retry prompt submission errors', async () => {
  let attempts = 0;
  await assert.rejects(
    runSwarm({
      messages: [{ role: 'user', content: 'Hello' }],
      execute: async () => {
        attempts += 1;
        throw new Error('Prompt was not sent');
      }
    }),
    (error) => error.statusCode === 502
  );
  assert.equal(attempts, 1);
});

test('swarm preserves authentication errors', async () => {
  const error = new Error('Sign in required');
  error.statusCode = 401;
  await assert.rejects(
    runSwarm({
      messages: [{ role: 'user', content: 'Hello' }],
      execute: async () => {
        throw error;
      }
    }),
    (err) => err.statusCode === 401
  );
});
