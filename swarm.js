import { askWebProvider, streamWebProvider } from './web-provider.js';

import { PROVIDERS as REGISTRY_PROVIDERS } from './provider-registry.js';
export const PROVIDERS = REGISTRY_PROVIDERS.length ? REGISTRY_PROVIDERS : ['openai', 'kimi', 'google', 'deepseek', 'grok', 'claude', 'qwen'];

const KEYWORDS = {
  openai: ['openai', 'chatgpt', 'gpt'],
  kimi: ['kimi', 'moonshot'],
  google: ['google', 'gemini'],
  deepseek: ['deepseek'],
  grok: ['grok', 'xai'],
  claude: ['claude', 'anthropic'],
  qwen: ['qwen', 'tongyi']
};

const workers = {
  openai: (context) => context.execute('openai', context.prompt, { account: context.account }),
  kimi: (context) => context.execute('kimi', context.prompt, { account: context.account }),
  google: (context) => context.execute('google', context.prompt, { account: context.account }),
  deepseek: (context) => context.execute('deepseek', context.prompt, { account: context.account }),
  grok: (context) => context.execute('grok', context.prompt, { account: context.account }),
  claude: (context) => context.execute('claude', context.prompt, { account: context.account }),
  qwen: (context) => context.execute('qwen', context.prompt, { account: context.account })
};

const rotations = new Map();
const providerStates = new Map();
const providerLocks = new Map();
const idempotencyCache = new Map();
const conversations = new Map();
const MAX_RETRIES = 3;
const RETRY_DELAYS = [250, 500];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryable(error) {
  return error.statusCode !== 400
    && error.statusCode !== 401
    && !error.message.includes('Timed out waiting for the provider response')
    && !error.message.includes('Prompt was not sent');
}

function sanitizeError(error) {
  return String(error?.message || error || '')
    .replace(/(api[_-]?key|token|cookie|authorization)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .slice(0, 500);
}

function setProviderState(provider, state, error) {
  providerStates.set(provider, {
    state,
    lastError: error ? sanitizeError(error) : null,
    updatedAt: new Date().toISOString()
  });
}

export function getProviderStates() {
  return Object.fromEntries(PROVIDERS.map((provider) => [
    provider,
    providerStates.get(provider) || { state: 'ready', lastError: null, updatedAt: null }
  ]));
}

export function planProvider({ prompt, requestedProvider }) {
  if (requestedProvider) return requestedProvider;
  const text = prompt.toLowerCase();

  for (const [provider, keywords] of Object.entries(KEYWORDS)) {
    if (keywords.some((keyword) => text.includes(keyword))) return provider;
  }

  return 'openai';
}

export function providerForModel(model) {
  if (!model) return undefined;
  const text = model.toLowerCase();

  for (const [provider, keywords] of Object.entries(KEYWORDS)) {
    if (keywords.some((keyword) => text.includes(keyword))) return provider;
  }

  return undefined;
}

function roleLabel(role) {
  if (role === 'assistant') return 'Assistant';
  if (role === 'system') return 'System';
  return 'User';
}

export function messagesToPrompt(messages) {
  if (!Array.isArray(messages)) {
    const error = new Error('messages must be an array');
    error.statusCode = 400;
    throw error;
  }

  const lastUserIndex = messages.findLastIndex((message) => message.role === 'user');
  if (lastUserIndex === -1) {
    const error = new Error('At least one user message is required');
    error.statusCode = 400;
    throw error;
  }

  const previous = messages
    .slice(0, lastUserIndex)
    .map((message) => `${roleLabel(message.role)}: ${message.content}`);

  return [...previous, messages[lastUserIndex].content].join('\n\n');
}

function selectAccount(provider, accounts, requestedAccount) {
  if (!Array.isArray(accounts) || accounts.length === 0) return undefined;

  const providerAccounts = accounts.filter((entry) => entry.provider === provider);

  if (requestedAccount) {
    const selected = providerAccounts.find((entry) => entry.id === requestedAccount);
    if (!selected) {
      const error = new Error(`Unknown account for provider ${provider}: ${requestedAccount}`);
      error.statusCode = 400;
      throw error;
    }
    return selected;
  }

  if (providerAccounts.length === 0) {
    const error = new Error(`No account configured for provider: ${provider}`);
    error.statusCode = 400;
    throw error;
  }

  const index = (rotations.get(provider) || 0) % providerAccounts.length;
  rotations.set(provider, index + 1);
  return providerAccounts[index];
}

function conversationKey(context, conversationId) {
  return `${context.provider}:${context.account?.id || 'default'}:${conversationId}`;
}

function prepareContext({ messages, requestedProvider, accounts, account, execute, conversationId }) {
  const context = {
    messages,
    prompt: null,
    requestedProvider,
    provider: null,
    response: null,
    execute,
    account: null,
    conversationId,
    conversationKey: null
  };
  context.provider = planProvider({ prompt: messagesToPrompt(messages), requestedProvider });

  if (!PROVIDERS.includes(context.provider)) {
    const error = new Error(`Unsupported provider: ${context.provider}`);
    error.statusCode = 400;
    throw error;
  }

  context.account = selectAccount(context.provider, accounts, account);

  if (conversationId) {
    context.conversationKey = conversationKey(context, conversationId);
    const previous = conversations.get(context.conversationKey) || [];
    context.messages = [...previous, ...messages];
  }

  context.prompt = messagesToPrompt(context.messages);
  return context;
}

function providerError(error, provider) {
  if (!error.statusCode) error.statusCode = 502;
  if (provider) setProviderState(provider, error.statusCode === 401 ? 'needs_login' : 'error', error);
  return error;
}

function saveConversation(context, content) {
  if (!context.conversationKey) return;
  conversations.set(context.conversationKey, [
    ...context.messages,
    { role: 'assistant', content }
  ]);
}

async function acquireProviderLock(provider) {
  const previous = providerLocks.get(provider) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  providerLocks.set(provider, current);
  await previous;

  return () => {
    release();
    if (providerLocks.get(provider) === current) providerLocks.delete(provider);
  };
}

export function resetAccountRotations() {
  rotations.clear();
}

export function resetProviderRuntime() {
  rotations.clear();
  providerStates.clear();
  providerLocks.clear();
  idempotencyCache.clear();
  conversations.clear();
}

export async function runSwarm({ messages, requestedProvider, execute = askWebProvider, accounts = [], account, idempotencyKey, conversationId }) {
  const prompt = messagesToPrompt(messages);
  const provider = planProvider({ prompt, requestedProvider });
  const cacheKey = idempotencyKey ? `${provider}:${idempotencyKey}` : null;
  if (cacheKey && idempotencyCache.has(cacheKey)) return idempotencyCache.get(cacheKey);

  const context = prepareContext({ messages, requestedProvider, accounts, account, execute, conversationId });

  const executeJob = async () => {
    const release = await acquireProviderLock(context.provider);
    try {
      let lastError;
      for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
        try {
          context.response = await workers[context.provider](context);
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
          if (!isRetryable(error) || attempt === MAX_RETRIES - 1) throw error;
          await sleep(RETRY_DELAYS[attempt]);
        }
      }
      if (lastError) throw lastError;
      setProviderState(context.provider, 'ready');
      saveConversation(context, context.response);
      return { provider: context.provider, content: context.response, account: context.account?.id };
    } catch (error) {
      throw providerError(error, context.provider);
    } finally {
      release();
    }
  };

  if (!cacheKey) return executeJob();

  const promise = executeJob();
  idempotencyCache.set(cacheKey, promise);
  try {
    return await promise;
  } catch (error) {
    idempotencyCache.delete(cacheKey);
    throw error;
  }
}

export async function* runSwarmStream({ messages, requestedProvider, accounts = [], account, executeStream = streamWebProvider, conversationId }) {
  const context = prepareContext({ messages, requestedProvider, accounts, account, execute: null, conversationId });
  const release = await acquireProviderLock(context.provider);

  try {
    let lastError;
    let streamedContent = '';

    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      let yielded = false;

      try {
        for await (const delta of executeStream(context.provider, context.prompt, { account: context.account })) {
          yielded = true;
          streamedContent += delta;
          yield { provider: context.provider, content: delta, done: false };
        }
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (yielded || !isRetryable(error) || attempt === MAX_RETRIES - 1) throw error;
        await sleep(RETRY_DELAYS[attempt]);
      }
    }

    if (lastError) throw lastError;
    setProviderState(context.provider, 'ready');
    saveConversation(context, streamedContent);
    yield { provider: context.provider, content: '', done: true };
  } catch (error) {
    throw providerError(error, context.provider);
  } finally {
    release();
  }
}
