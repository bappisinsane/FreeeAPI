import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { PROVIDERS, getProviderStates, messagesToPrompt, planProvider, providerForModel, runSwarm, runSwarmStream } from './swarm.js';
import { closeWebProviders } from './web-provider.js';
import { directChatCompletion, directStreamChatCompletion, hasDirectCredentials } from './direct-provider.js';
import { createExtensionBridge } from './extension-bridge.js';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 1337);
const MAX_BODY_BYTES = 1_000_000;

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function parseAccounts(value) {
  if (!value) return [];
  const parsed = JSON.parse(value);

  if (!Array.isArray(parsed) || parsed.some((entry) => !entry || typeof entry !== 'object' || typeof entry.provider !== 'string')) {
    throw new Error('FREE_API_ACCOUNTS must be a JSON array of account objects');
  }

  return parsed.map((entry, index) => ({ ...entry, id: entry.id || `account-${index + 1}` }));
}

function isAllowedOrigin(origin) {
  if (origin.startsWith('chrome-extension://')) return true;

  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && ['127.0.0.1', 'localhost'].includes(url.hostname);
  } catch {
    return false;
  }
}

const EXTENSION_ORIGINS = new Set([
  'https://chatgpt.com',
  'https://chat.openai.com',
  'https://gemini.google.com',
  'https://chat.qwen.ai'
]);

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin) return {};
  if (req.url.startsWith('/extension/') && EXTENSION_ORIGINS.has(origin)) {
    return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  }
  if (!isAllowedOrigin(origin)) return {};
  return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
}

function sendJson(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw httpError(413, 'Request body too large');
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw httpError(400, 'Invalid JSON body');
  }
}

function validateCompletionRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw httpError(400, 'Invalid request body');
  }
  if (body.stream !== undefined && typeof body.stream !== 'boolean') {
    throw httpError(400, 'stream must be a boolean');
  }
  if (body.model !== undefined && typeof body.model !== 'string') {
    throw httpError(400, 'model must be a string');
  }
  if (body.provider !== undefined && typeof body.provider !== 'string') {
    throw httpError(400, 'provider must be a string');
  }
  if (body.account !== undefined && typeof body.account !== 'string') {
    throw httpError(400, 'account must be a string');
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 20) {
    throw httpError(400, 'messages must contain between 1 and 20 items');
  }

  for (const message of body.messages) {
    if (!message || !['system', 'user', 'assistant'].includes(message.role) || typeof message.content !== 'string') {
      throw httpError(400, 'Each message needs a valid role and string content');
    }
    if (message.content.length > 16000) {
      throw httpError(400, 'Message content is too long');
    }
  }

  if (!body.messages.some((message) => message.role === 'user')) {
    throw httpError(400, 'At least one user message is required');
  }

  if (body.conversationId !== undefined && typeof body.conversationId !== 'string') {
    throw httpError(400, 'conversationId must be a string');
  }

  if (body.idempotencyKey !== undefined && typeof body.idempotencyKey !== 'string') {
    throw httpError(400, 'idempotencyKey must be a string');
  }

  if (body.transport !== undefined && body.transport !== 'extension') {
    throw httpError(400, 'transport must be extension');
  }
}

export function createRequestHandler({
  swarm = runSwarm,
  swarmStream = runSwarmStream,
  apiKey = process.env.API_KEY,
  accounts = parseAccounts(process.env.FREE_API_ACCOUNTS),
  directFetch = globalThis.fetch,
  extensionBridge = createExtensionBridge()
} = {}) {
  return async (req, res) => {
    const headers = corsHeaders(req);
    const url = new URL(req.url, `http://${HOST}`);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...headers,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      });
      res.end();
      return;
    }

    if (url.pathname.startsWith('/v1/') && apiKey && req.headers.authorization !== `Bearer ${apiKey}`) {
      sendJson(res, 401, { error: { message: 'Unauthorized', type: 'invalid_request_error' } }, headers);
      return;
    }

    try {
      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, { ok: true }, headers);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/v1/models') {
        sendJson(res, 200, {
          object: 'list',
          data: PROVIDERS.map((id) => ({ id, object: 'model', created: 0, owned_by: 'freeeapi' }))
        }, headers);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/v1/accounts') {
        sendJson(res, 200, {
          object: 'list',
          data: accounts.map(({ id, provider }) => ({ id, provider }))
        }, headers);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/v1/providers') {
        sendJson(res, 200, {
          object: 'list',
          data: Object.entries(getProviderStates()).map(([id, state]) => ({ id, ...state }))
        }, headers);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/extension/poll') {
        const provider = url.searchParams.get('provider');
        sendJson(res, 200, { command: extensionBridge.poll(provider) }, headers);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/extension/response') {
        const body = await readJson(req);
        if (typeof body.requestId !== 'string') throw httpError(400, 'requestId is required');
        const ok = body.error
          ? extensionBridge.fail(body.requestId, body.error)
          : extensionBridge.respond(body.requestId, body.content || '');
        if (!ok) throw httpError(404, 'Unknown extension requestId');
        sendJson(res, 200, { ok: true }, headers);
        return;
      }

      if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
        const body = await readJson(req);
        validateCompletionRequest(body);
        const prompt = messagesToPrompt(body.messages);
        const requestedProvider = body.provider || providerForModel(body.model) || planProvider({ prompt });
        const direct = hasDirectCredentials(requestedProvider);
        const model = body.model && !PROVIDERS.includes(body.model) ? body.model : undefined;
        const execute = direct
          ? (provider) => directChatCompletion({ provider, model, messages: body.messages, fetchImpl: directFetch })
          : undefined;
        const executeStream = direct
          ? (provider) => directStreamChatCompletion({ provider, model, messages: body.messages, fetchImpl: directFetch })
          : undefined;
        const swarmAccounts = direct ? [] : accounts;
        const swarmAccount = direct ? undefined : body.account;

        if (body.transport === 'extension') {
          if (body.stream) throw httpError(400, 'Streaming is not supported for extension transport yet');
          const content = await extensionBridge.request({
            provider: requestedProvider,
            prompt,
            messages: body.messages,
            conversationId: body.conversationId
          });
          sendJson(res, 200, {
            id: `chatcmpl-${randomUUID()}`,
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: body.model || requestedProvider,
            provider: requestedProvider,
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
          }, headers);
          return;
        }

        if (body.stream) {
          const stream = swarmStream({
            messages: body.messages,
            requestedProvider,
            account: swarmAccount,
            accounts: swarmAccounts,
            executeStream,
            conversationId: body.conversationId
          })[Symbol.asyncIterator]();

          // Wait for the first chunk before sending headers so start-up errors
          // can be returned as a normal non-200 JSON error response.
          const first = await stream.next();

          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            ...headers
          });

          const writeChunk = (chunk) => {
            writeSse(res, {
              id: `chatcmpl-${randomUUID()}`,
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              model: body.model || chunk.provider,
              provider: chunk.provider,
              choices: [
                {
                  index: 0,
                  delta: { content: chunk.content },
                  finish_reason: chunk.done ? 'stop' : null
                }
              ]
            });
          };

          try {
            if (!first.done) {
              writeChunk(first.value);
              while (true) {
                const next = await stream.next();
                if (next.done) break;
                writeChunk(next.value);
              }
            }
          } catch (error) {
            writeSse(res, { error: { message: error.message || 'Streaming failed' } });
          } finally {
            res.write('data: [DONE]\n\n');
            res.end();
          }
          return;
        }

        const result = await swarm({
          messages: body.messages,
          requestedProvider,
          account: swarmAccount,
          accounts: swarmAccounts,
          execute,
          idempotencyKey: body.idempotencyKey,
          conversationId: body.conversationId
        });

        sendJson(res, 200, {
          id: `chatcmpl-${randomUUID()}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: body.model || result.provider,
          provider: result.provider,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: result.content },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
        }, headers);
        return;
      }

      sendJson(res, 404, { error: { message: 'Not found', type: 'invalid_request_error' } }, headers);
    } catch (error) {
      const statusCode = error.statusCode || 500;
      sendJson(res, statusCode, {
        error: {
          message: error.message || 'Internal server error',
          type: statusCode >= 500 ? 'api_error' : 'invalid_request_error'
        }
      }, headers);
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = http.createServer(createRequestHandler());
  server.listen(PORT, HOST, () => {
    console.log(`FreeeAPI listening on http://${HOST}:${PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await closeWebProviders();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
