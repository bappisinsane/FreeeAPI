import test from 'node:test';
import assert from 'node:assert/strict';
import { planProvider, runSwarm } from '../swarm.js';

test('planner uses requested provider', () => {
  assert.equal(planProvider({ prompt: 'Hello', requestedProvider: 'google' }), 'google');
});

test('planner routes provider keywords', () => {
  assert.equal(planProvider({ prompt: 'Ask Gemini' }), 'google');
  assert.equal(planProvider({ prompt: 'Ask ChatGPT' }), 'openai');
  assert.equal(planProvider({ prompt: 'Ask Kimi' }), 'kimi');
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
