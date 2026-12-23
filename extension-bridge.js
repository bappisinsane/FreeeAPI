export function createExtensionBridge({ timeoutMs = 120000 } = {}) {
  const commands = new Map();
  let nextId = 0;

  function request(command) {
    return new Promise((resolve, reject) => {
      const id = `ext-${++nextId}`;
      const timer = setTimeout(() => {
        commands.delete(id);
        const error = new Error('Extension request timed out');
        error.statusCode = 504;
        reject(error);
      }, timeoutMs);

      commands.set(id, {
        command: { ...command, requestId: id },
        resolve,
        reject,
        delivered: false,
        timer
      });
    });
  }

  function poll(provider) {
    for (const [id, entry] of commands.entries()) {
      if (entry.delivered) continue;
      if (provider && entry.command.provider !== provider) continue;
      entry.delivered = true;
      return { requestId: id, ...entry.command };
    }
    return null;
  }

  function respond(requestId, content) {
    const entry = commands.get(requestId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    commands.delete(requestId);
    entry.resolve(content);
    return true;
  }

  function fail(requestId, message) {
    const entry = commands.get(requestId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    commands.delete(requestId);
    const error = new Error(message || 'Extension request failed');
    error.statusCode = 502;
    entry.reject(error);
    return true;
  }

  return { request, poll, respond, fail };
}
