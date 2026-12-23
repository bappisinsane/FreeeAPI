import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS } from '../swarm.js';
import { WEB_PROVIDERS } from '../web-provider.js';

test('all providers have web configurations', () => {
  for (const provider of PROVIDERS) {
    const config = WEB_PROVIDERS[provider];
    assert.ok(config, `Missing web configuration for ${provider}`);
    assert.ok(config.url.startsWith('https://'), `Invalid URL for ${provider}`);
    assert.ok(config.input, `Missing input selector for ${provider}`);
    assert.ok(config.response, `Missing response selector for ${provider}`);
  }
});
