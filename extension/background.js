const API_URL = 'http://127.0.0.1:1337';

async function postResponse(message) {
  await fetch(`${API_URL}/extension/response`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message)
  });
}

async function pollProvider(provider) {
  const response = await fetch(`${API_URL}/extension/poll?provider=${provider}`);
  if (!response.ok) return { command: null };
  return response.json();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'freeeapi:poll') {
    pollProvider(message.provider)
      .then(sendResponse)
      .catch(() => sendResponse({ command: null }));
    return true;
  }

  if (message?.type === 'freeeapi:response' || message?.type === 'freeeapi:error') {
    postResponse(message).catch(() => {});
  }
});
