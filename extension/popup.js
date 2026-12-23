const apiUrl = 'http://127.0.0.1:1337/v1/chat/completions';

const providerSelect = document.querySelector('#provider');
const apiKeyInput = document.querySelector('#apiKey');
const promptInput = document.querySelector('#prompt');

const sendButton = document.querySelector('#send');
const statusText = document.querySelector('#status');
const responseOutput = document.querySelector('#response');

chrome.storage.local.get('provider').then((settings) => {
  if (settings.provider) providerSelect.value = settings.provider;
});

providerSelect.addEventListener('change', () => {
  chrome.storage.local.set({ provider: providerSelect.value });
});

sendButton.addEventListener('click', async () => {
  const prompt = promptInput.value.trim();

  if (!prompt) {
    statusText.textContent = 'Enter a prompt.';
    return;
  }

  const headers = { 'Content-Type': 'application/json' };
  if (apiKeyInput.value) headers.Authorization = `Bearer ${apiKeyInput.value}`;

  sendButton.disabled = true;
  responseOutput.textContent = '';
  statusText.textContent = 'Waiting for provider...';

  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: providerSelect.value,
        transport: 'extension',
        messages: [{ role: 'user', content: prompt }]
      })
    });
    const data = await response.json();

    if (!response.ok) throw new Error(data.error?.message || `Request failed (${response.status})`);

    statusText.textContent = 'Done';
    responseOutput.textContent = data.choices[0].message.content;
  } catch (error) {
    statusText.textContent = error instanceof TypeError
      ? 'Could not reach the local API. Run npm start first.'
      : error.message;
  } finally {
    sendButton.disabled = false;
  }
});
