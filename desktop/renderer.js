const providerList = document.querySelector('#provider-list');
const providerSelect = document.querySelector('#provider');
const apiUrl = document.querySelector('#api-url');
const promptInput = document.querySelector('#prompt');
const sendButton = document.querySelector('#send');
const statusText = document.querySelector('#status');
const responseOutput = document.querySelector('#response');

async function loadProviders() {
  const providers = await window.desktopAPI.listProviders();

  for (const provider of providers) {
    const option = document.createElement('option');
    option.value = provider.id;
    option.textContent = provider.label;
    providerSelect.append(option);

    const item = document.createElement('div');
    item.className = 'provider-item';
    const label = document.createElement('span');
    label.textContent = provider.label;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'small';
    button.textContent = 'Sign in';
    button.addEventListener('click', async () => {
      button.disabled = true;
      button.textContent = 'Opening...';
      const result = await window.desktopAPI.signIn(provider.id);
      button.disabled = false;
      if (result.ok) {
        button.textContent = 'Profile ready';
        statusText.textContent = 'Browser profile ready.';
      } else {
        button.textContent = 'Sign in';
        statusText.textContent = result.error || 'Sign-in failed';
      }
    });
    item.append(label, button);
    providerList.append(item);
  }
}

async function loadApiUrl() {
  apiUrl.textContent = await window.desktopAPI.getApiUrl();
}

sendButton.addEventListener('click', async () => {
  const prompt = promptInput.value.trim();
  if (!prompt) {
    statusText.textContent = 'Enter a prompt.';
    return;
  }

  sendButton.disabled = true;
  responseOutput.textContent = '';
  statusText.textContent = 'Waiting for response...';

  try {
    const content = await window.desktopAPI.chat(providerSelect.value, prompt);
    statusText.textContent = 'Done';
    responseOutput.textContent = content;
  } catch (error) {
    statusText.textContent = error.message;
  } finally {
    sendButton.disabled = false;
  }
});

Promise.all([loadProviders(), loadApiUrl()]).catch((error) => {
  statusText.textContent = error.message;
});
