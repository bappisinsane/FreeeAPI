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
    const signInBtn = document.createElement('button');
    signInBtn.type = 'button';
    signInBtn.className = 'small';
    signInBtn.textContent = 'Sign in';
    signInBtn.addEventListener('click', async () => {
      signInBtn.disabled = true;
      signInBtn.textContent = 'Opening...';
      const result = await window.desktopAPI.signIn(provider.id);
      signInBtn.disabled = false;
      if (result.ok) {
        signInBtn.textContent = 'Browser closed';
        statusText.textContent = 'Sign-in window closed. Test the provider to confirm.';
      } else {
        signInBtn.textContent = 'Sign in';
        statusText.textContent = result.error || 'Sign-in failed';
      }
    });

    const openBrowserBtn = document.createElement('button');
    openBrowserBtn.type = 'button';
    openBrowserBtn.className = 'small secondary';
    openBrowserBtn.textContent = 'Open in browser';
    openBrowserBtn.addEventListener('click', async () => {
      openBrowserBtn.disabled = true;
      const result = await window.desktopAPI.openProviderUrl(provider.id);
      openBrowserBtn.disabled = false;
      if (result.ok) {
        statusText.textContent = 'Opened in default browser. Sign in there, then come back.';
      } else {
        statusText.textContent = result.error || 'Could not open browser';
      }
    });

    const useProfileBtn = document.createElement('button');
    useProfileBtn.type = 'button';
    useProfileBtn.className = 'small secondary';
    useProfileBtn.textContent = 'Use profile';
    useProfileBtn.addEventListener('click', async () => {
      useProfileBtn.disabled = true;
      const result = await window.desktopAPI.useProfile(provider.id);
      useProfileBtn.disabled = false;
      if (result.ok) {
        useProfileBtn.textContent = 'Profile set';
        statusText.textContent = 'Using existing browser profile. Close that browser before API requests.';
      } else {
        useProfileBtn.textContent = 'Use profile';
        statusText.textContent = result.error || 'Could not set profile';
      }
    });

    item.append(label, signInBtn, openBrowserBtn, useProfileBtn);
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
