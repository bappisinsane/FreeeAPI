import { askWebProvider } from './web-provider.js';

export const PROVIDERS = ['openai', 'kimi', 'google'];

const KEYWORDS = {
  openai: ['openai', 'chatgpt', 'gpt'],
  kimi: ['kimi', 'moonshot'],
  google: ['google', 'gemini']
};

const workers = {
  openai: (context) => context.execute('openai', context.prompt),
  kimi: (context) => context.execute('kimi', context.prompt),
  google: (context) => context.execute('google', context.prompt)
};

export function planProvider({ prompt, requestedProvider }) {
  if (requestedProvider) return requestedProvider;
  const text = prompt.toLowerCase();

  for (const [provider, keywords] of Object.entries(KEYWORDS)) {
    if (keywords.some((keyword) => text.includes(keyword))) return provider;
  }

  return 'openai';
}

export async function runSwarm({ messages, requestedProvider, execute = askWebProvider }) {
  const prompt = [...messages].reverse().find((message) => message.role === 'user')?.content;

  if (!prompt) {
    const error = new Error('At least one user message is required');
    error.statusCode = 400;
    throw error;
  }

  const context = { messages, prompt, requestedProvider, provider: null, response: null, execute };
  context.provider = planProvider(context);

  if (!PROVIDERS.includes(context.provider)) {
    const error = new Error(`Unsupported provider: ${context.provider}`);
    error.statusCode = 400;
    throw error;
  }

  try {
    context.response = await workers[context.provider](context);
  } catch (error) {
    if (!error.statusCode) error.statusCode = 502;
    throw error;
  }

  return { provider: context.provider, content: context.response };
}
