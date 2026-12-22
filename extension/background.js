const API_URL = 'http://127.0.0.1:1337';

const PROVIDER_HOSTS = {
  openai: 'chatgpt.com',
  google: 'gemini.google.com',
  qwen: 'chat.qwen.ai'
};

let polling = false;

async function postResponse(message) {
  await fetch(`${API_URL}/extension/response`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message)
  });
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'freeeapi:response' || message?.type === 'freeeapi:error') {
    postResponse(message).catch(() => {});
  }
});

async function poll() {
  if (polling) return;
  polling = true;

  try {
    const response = await fetch(`${API_URL}/extension/poll`);
    if (!response.ok) return;
    const { command } = await response.json();
    if (!command) return;

    const host = PROVIDER_HOSTS[command.provider];
    if (!host) {
      await postResponse({
        type: 'freeeapi:error',
        requestId: command.requestId,
        error: `Unsupported provider: ${command.provider}`
      });
      return;
    }

    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((entry) => entry.active && entry.url?.includes(host))
      || tabs.find((entry) => entry.url?.includes(host));

    if (!tab) {
      await postResponse({
        type: 'freeeapi:error',
        requestId: command.requestId,
        error: `Open ${host} in a browser tab first`
      });
      return;
    }

    await chrome.tabs.sendMessage(tab.id, {
      type: 'freeeapi:prompt',
      requestId: command.requestId,
      prompt: command.prompt
    });
  } catch {
  } finally {
    polling = false;
  }
}

setInterval(poll, 500);
