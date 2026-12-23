const API_URL = 'http://127.0.0.1:1337';

const PROVIDER_CONFIGS = {
  'chatgpt.com': {
    id: 'openai',
    input: ['#prompt-textarea', 'div[contenteditable="true"].ProseMirror', 'textarea', '[contenteditable="true"]'],
    response: ['article', 'div[data-message-author-role="assistant"]', '.markdown'],
    submit: ['button[data-testid="send-button"]', 'button[aria-label="Send"]', 'button[type="submit"]']
  },
  'chat.openai.com': {
    id: 'openai',
    input: ['#prompt-textarea', 'div[contenteditable="true"].ProseMirror', 'textarea', '[contenteditable="true"]'],
    response: ['article', 'div[data-message-author-role="assistant"]', '.markdown'],
    submit: ['button[data-testid="send-button"]', 'button[aria-label="Send"]', 'button[type="submit"]']
  },
  'gemini.google.com': {
    id: 'google',
    input: ['rich-textarea .ql-editor', 'div[contenteditable="true"]', 'textarea'],
    response: ['message-content', '.model-response-text', 'div.response-content'],
    submit: ['button[aria-label="Send message"]', 'button[type="submit"]']
  },
  'chat.qwen.ai': {
    id: 'qwen',
    input: ['textarea', '[contenteditable="true"]'],
    response: ['.response-text', 'article', 'div.markdown-body'],
    submit: ['button[aria-label="Send"]', 'button[type="submit"]']
  }
};

let polling = false;

function configForLocation() {
  return PROVIDER_CONFIGS[location.hostname] || null;
}

function findVisible(selectors) {
  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (element && element.offsetParent !== null) return element;
  }
  return null;
}

function elementText(element) {
  return (element?.innerText || element?.textContent || '').trim();
}

function currentResponseText(config) {
  return config.response
    .map((selector) => document.querySelector(selector))
    .filter(Boolean)
    .map(elementText)
    .filter(Boolean)
    .at(-1) || '';
}

function setPrompt(input, text) {
  input.focus();
  if (input.isContentEditable) {
    document.execCommand('selectAll');
    document.execCommand('insertText', false, text);
  } else {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function pressEnter(input) {
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
}

function clickSubmit(config) {
  const button = findVisible(config.submit);
  if (button) button.click();
}

async function waitForResponse(config, previousText) {
  const deadline = Date.now() + 120000;
  let last = '';
  let lastChange = Date.now();

  while (Date.now() < deadline) {
    const current = currentResponseText(config);
    const now = Date.now();
    if (current && current !== last) {
      last = current;
      lastChange = now;
    }
    if (current && current !== previousText && now - lastChange >= 1000) return current;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error('Timed out waiting for provider response');
}

async function handlePrompt(message) {
  const config = configForLocation();
  if (!config) throw new Error('Unsupported provider page');

  const input = findVisible(config.input);
  if (!input) throw new Error('Prompt input not found');

  const previousText = currentResponseText(config);
  setPrompt(input, message.prompt);
  await new Promise((resolve) => setTimeout(resolve, 100));
  pressEnter(input);
  await new Promise((resolve) => setTimeout(resolve, 500));

  const stillHasPrompt = input.isContentEditable
    ? input.innerText.includes(message.prompt)
    : input.value.includes(message.prompt);
  if (stillHasPrompt) clickSubmit(config);

  return waitForResponse(config, previousText);
}

async function postResponse(message) {
  await fetch(`${API_URL}/extension/response`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message)
  });
}

async function poll() {
  const config = configForLocation();
  if (!config || polling) return;
  polling = true;
  let command;

  try {
    const response = await fetch(`${API_URL}/extension/poll?provider=${config.id}`);
    if (!response.ok) return;
    const data = await response.json();
    command = data.command;
    if (!command) return;

    const content = await handlePrompt(command);
    await postResponse({ requestId: command.requestId, content });
  } catch (error) {
    if (command) {
      await postResponse({ requestId: command.requestId, error: error.message }).catch(() => {});
    }
  } finally {
    polling = false;
  }
}

setInterval(poll, 500);
