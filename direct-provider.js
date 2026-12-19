export const DIRECT_PROVIDERS = {
  deepseek: {
    url: 'https://api.deepseek.com/v1/chat/completions',
    apiKeyEnv: ['DEEPSEEK_API_KEY'],
    defaultModel: 'deepseek-chat',
    format: 'openai',
  },
  grok: {
    url: 'https://api.x.ai/v1/chat/completions',
    apiKeyEnv: ['XAI_API_KEY'],
    defaultModel: 'grok-3',
    format: 'openai',
  },
  claude: {
    url: 'https://api.anthropic.com/v1/messages',
    apiKeyEnv: ['ANTHROPIC_API_KEY'],
    defaultModel: 'claude-3-5-sonnet-latest',
    format: 'anthropic',
  },
  qwen: {
    url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    apiKeyEnv: ['QWEN_API_KEY', 'DASHSCOPE_API_KEY'],
    defaultModel: 'qwen-plus',
    format: 'openai',
  },
};

function configFor(provider) {
  const config = DIRECT_PROVIDERS[provider];
  if (!config) {
    const error = new Error(`No direct API configuration for ${provider}`);
    error.statusCode = 400;
    throw error;
  }
  return config;
}

function apiKeyFor(config) {
  const name = config.apiKeyEnv.find((key) => process.env[key]);
  if (!name) {
    const error = new Error(`Missing API key: ${config.apiKeyEnv.join(' or ')}`);
    error.statusCode = 400;
    throw error;
  }
  return process.env[name];
}

export function hasDirectCredentials(provider) {
  const config = DIRECT_PROVIDERS[provider];
  return Boolean(config && config.apiKeyEnv.some((key) => process.env[key]));
}

function requestOptions(config, apiKey, model, messages, stream) {
  const body = config.format === 'anthropic'
    ? {
        model: model || config.defaultModel,
        messages: messages
          .filter((message) => message.role !== 'system')
          .map((message) => ({ role: message.role, content: message.content })),
        system: messages
          .filter((message) => message.role === 'system')
          .map((message) => message.content)
          .join('\n') || undefined,
        max_tokens: 1024,
      }
    : {
        model: model || config.defaultModel,
        messages,
      };

  if (stream) body.stream = true;

  return {
    url: config.url,
    options: {
      method: 'POST',
      headers: config.format === 'anthropic'
        ? {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          }
        : {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
      body: JSON.stringify(body),
    },
  };
}

async function requestDirect({ provider, model, messages, stream, fetchImpl }) {
  const config = configFor(provider);
  const apiKey = apiKeyFor(config);
  const { url, options } = requestOptions(config, apiKey, model, messages, stream);
  const response = await fetchImpl(url, options);

  if (!response.ok) {
    const error = new Error(`Direct provider request failed with status ${response.status}`);
    error.statusCode = 502;
    throw error;
  }

  return { config, response };
}

export async function directChatCompletion({ provider, model, messages, fetchImpl = globalThis.fetch }) {
  const { config, response } = await requestDirect({ provider, model, messages, stream: false, fetchImpl });

  if (config.format === 'anthropic') {
    const data = await response.json();
    return (data.content || []).map((block) => block.text || '').join('');
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content || '';
}

async function* sseDataLines(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }

  buffer += decoder.decode();
  if (buffer.startsWith('data:')) yield buffer.slice(5).trim();
}

export async function* directStreamChatCompletion({ provider, model, messages, fetchImpl = globalThis.fetch }) {
  const { config, response } = await requestDirect({ provider, model, messages, stream: true, fetchImpl });

  if (config.format === 'anthropic') {
    for await (const data of sseDataLines(response.body)) {
      if (!data || data === '[DONE]') continue;
      const event = JSON.parse(data);
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        yield event.delta.text;
      }
    }
    return;
  }

  for await (const data of sseDataLines(response.body)) {
    if (!data) continue;
    if (data === '[DONE]') return;
    const event = JSON.parse(data);
    const delta = event.choices?.[0]?.delta?.content;
    if (delta) yield delta;
  }
}
