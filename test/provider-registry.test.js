import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS, WEB_PROVIDERS, registerProvider, getProviderLabel } from '../provider-registry.js';

test('provider registry has expected providers', () => {
  assert.ok(PROVIDERS.includes('openai'));
  assert.ok(PROVIDERS.includes('google'));
  assert.ok(WEB_PROVIDERS.openai);
  assert.ok(WEB_PROVIDERS.openai.url.startsWith('https://'));
  assert.ok(WEB_PROVIDERS.openai.submit);
});

test('registerProvider adds a new provider', () => {
  const newProvider = {
    id: 'test-provider',
    label: 'Test Provider',
    url: 'https://example.com/',
    input: 'textarea',
    response: 'article'
  };
  registerProvider(newProvider);
  assert.ok(PROVIDERS.includes('test-provider'));
  assert.equal(WEB_PROVIDERS['test-provider'].url, 'https://example.com/');
  assert.equal(getProviderLabel('test-provider'), 'Test Provider');
});