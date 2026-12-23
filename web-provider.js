import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { WEB_PROVIDERS as REGISTRY_WEB_PROVIDERS } from './provider-registry.js';

export const WEB_PROVIDERS = Object.keys(REGISTRY_WEB_PROVIDERS).length ? REGISTRY_WEB_PROVIDERS : {
  openai: {
    url: 'https://chatgpt.com/',
    input: 'textarea, [contenteditable="true"]',
    response: 'article'
  },
  kimi: {
    url: 'https://www.kimi.com/',
    input: 'textarea, [contenteditable="true"]',
    response: 'article, .segment.segment-assistant .segment-content-box, .segment-assistant, .chat-content-item-assistant, .cm-gap'
  },
  google: {
    url: 'https://gemini.google.com/',
    input: 'textarea, [contenteditable="true"]',
    response: 'message-content, .model-response-text'
  },
  deepseek: {
    url: 'https://chat.deepseek.com/',
    input: 'textarea, [contenteditable="true"]',
    response: 'article, .md, .markdown-body'
  },
  grok: {
    url: 'https://grok.com/',
    input: 'textarea, [contenteditable="true"]',
    response: '[data-testid="assistant-message"], .response-content-markdown, article, .message-bubble, .message-content, .markdown-body'
  },
  claude: {
    url: 'https://claude.ai/',
    input: 'textarea, [contenteditable="true"]',
    response: 'article, .font-claude-message, .markdown'
  },
  qwen: {
    url: 'https://chat.qwen.ai/',
    input: 'textarea, [contenteditable="true"]',
    response: 'div.response-message-content.phase-answer, .response-message-content, article, .markdown-body, .response-content'
  }
};

const contexts = new Map();
const locks = new Map();
const pages = new Map();

function profileDirectory(account) {
  return account?.profileDir || process.env.BROWSER_PROFILE_DIR || path.join(os.tmpdir(), 'freeeapi-browser-profile');
}

async function acquireLock(key) {
  const previous = locks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  locks.set(key, current);
  await previous;

  return () => {
    release();
    if (locks.get(key) === current) locks.delete(key);
  };
}

function browserExecutables() {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA;
    return [
      'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
      'C:\\Program Files\\Opera\\Opera\\opera.exe',
      local && `${local}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`,
      local && `${local}\\Programs\\Opera\\Opera\\opera.exe`
    ].filter(Boolean);
  }

  if (process.platform === 'darwin') {
    return [
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Opera.app/Contents/MacOS/Opera'
    ];
  }

  return [
    '/usr/bin/brave-browser',
    '/usr/bin/brave',
    '/usr/bin/opera'
  ];
}

export async function launchBrowserContext(profileDir, { headless = process.env.HEADLESS !== 'false', browser } = {}) {
  const { chromium } = await import('playwright');
  const options = { headless };

  if (browser === 'chrome' || browser === 'msedge') {
    return chromium.launchPersistentContext(profileDir, { ...options, channel: browser });
  }

  if (browser === 'brave' || browser === 'opera') {
    const executablePath = browserExecutables().find((candidate) => new RegExp(browser, 'i').test(candidate));
    if (!executablePath || !fs.existsSync(executablePath)) {
      throw new Error(`${browser === 'brave' ? 'Brave' : 'Opera'} is not installed`);
    }
    return chromium.launchPersistentContext(profileDir, { ...options, executablePath });
  }

  if (browser === 'chromium') {
    return chromium.launchPersistentContext(profileDir, options);
  }

  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launchPersistentContext(profileDir, { ...options, channel });
    } catch (error) {
      if (!/chrome|edge|executable|not found/i.test(error.message)) throw error;
    }
  }

  for (const executablePath of browserExecutables()) {
    if (!fs.existsSync(executablePath)) continue;
    try {
      return await chromium.launchPersistentContext(profileDir, { ...options, executablePath });
    } catch (error) {
      if (!/executable|not found|failed/i.test(error.message)) throw error;
    }
  }

  return chromium.launchPersistentContext(profileDir, options);
}

async function getContext(profileDir) {
  let context = contexts.get(profileDir);

  if (!context) {
    context = await launchBrowserContext(profileDir);
    context.setDefaultTimeout(10000);
    context.setDefaultNavigationTimeout(10000);
    contexts.set(profileDir, context);
  }

  return context;
}

async function discardContext(profileDir, context) {
  if (contexts.get(profileDir) === context) contexts.delete(profileDir);
  for (const key of pages.keys()) {
    if (key.startsWith(`${profileDir}::`)) pages.delete(key);
  }
  await context.close().catch(() => {});
}

async function isSignInRequired(page) {
  return page.evaluate(() => {
    const url = location.href;
    if (/accounts\.google\.com|\/login|\/signin|\/sign-in|\/auth/i.test(url)) return true;
    const text = document.body?.innerText || '';
    if (/sign in to (continue|use|chat)|log in to (continue|use|chat)|please sign in|please log in/i.test(text)) return true;
    return Boolean(document.querySelector('input[type="password"]'));
  });
}

async function openPage(provider, account) {
  const config = WEB_PROVIDERS[provider];
  if (!config) throw new Error(`Unsupported web provider: ${provider}`);

  const profileDir = profileDirectory(account);
  const context = await getContext(profileDir);

  try {
    const pageKey = `${profileDir}::${provider}`;
    let page = pages.get(pageKey);
    if (!page || page.isClosed()) {
      page = await context.newPage();
      pages.set(pageKey, page);
    }

    if (!page.url().startsWith(config.url)) {
      await page.goto(config.url, { waitUntil: 'domcontentloaded' });
    }

    if (await isSignInRequired(page)) {
      const error = new Error(`Sign in required for ${config.url}`);
      error.statusCode = 401;
      throw error;
    }

    return { context, page, config, profileDir };
  } catch (error) {
    await discardContext(profileDir, context);
    throw error;
  }
}

async function waitForSubmission(page, inputSelector, prompt) {
  try {
    await page.waitForFunction(
      ({ inputSelector, prompt }) => {
        const element = document.querySelector(inputSelector);
        const busy = /thinking|generating|writing a response/i.test(document.body?.innerText || '');
        if (busy) return true;
        if (!element) return true;
        const value = element.value || element.innerText || '';
        return value.trim() !== prompt.trim();
      },
      { inputSelector, prompt },
      { timeout: 3000 }
    );
    return true;
  } catch {
    return false;
  }
}

async function sendPrompt(page, config, prompt) {
  const input = page.locator(config.input).first();

  try {
    await input.waitFor({ state: 'visible', timeout: 10000 });
  } catch (error) {
    if (error.name === 'TimeoutError') {
      const authError = new Error(`Sign in required for ${config.url} or prompt input not found`);
      authError.statusCode = 401;
      throw authError;
    }
    throw error;
  }

  const previousResponses = await page.locator(config.response).allInnerTexts();
  await input.fill(prompt);
  await input.press('Enter');

  let submitted = await waitForSubmission(page, config.input, prompt);
  let sendAttempted = false;
  if (!submitted && (await responseCandidates(page, config, prompt)).length === 0) {
    const sendButton = page.locator(config.submit || 'button[aria-label*="send" i], button[data-testid*="send" i], button[type="submit"]').first();
    if (await sendButton.count() && await sendButton.isVisible()) {
      sendAttempted = true;
      await sendButton.click();
      submitted = await waitForSubmission(page, config.input, prompt);
    }
  }

  if (!submitted && !sendAttempted && (await responseCandidates(page, config, prompt)).length === 0) {
    const error = new Error('Prompt was not sent');
    error.statusCode = 502;
    throw error;
  }

  return previousResponses;
}

async function responseCandidates(page, config, prompt) {
  const responses = await page.locator(config.response).allInnerTexts();
  return responses
    .map((text) => text.trim())
    .filter((text) => text && text !== prompt);
}

async function isBusy(page) {
  return page.evaluate(() =>
    /thinking|generating|writing a response/i.test(document.body?.innerText || '')
  );
}

async function waitForResponse(page, config, prompt, previousResponses) {
  const deadline = Date.now() + 120000;
  const previousLast = previousResponses
    .map((text) => text.trim())
    .filter(Boolean)
    .at(-1) || '';
  let last = '';
  let lastChange = Date.now();
  let seenBusy = false;

  while (Date.now() < deadline) {
    if (await isSignInRequired(page)) {
      const error = new Error(`Sign in required for ${config.url}`);
      error.statusCode = 401;
      throw error;
    }

    const candidates = await responseCandidates(page, config, prompt);
    const current = candidates.at(-1) || '';
    const now = Date.now();
    const busy = await isBusy(page);
    if (busy) seenBusy = true;

    const changed = current !== previousLast;
    if (current && current !== last) {
      last = current;
      lastChange = now;
    }

    const stable = now - lastChange >= 1000;
    if (current && (changed || seenBusy) && stable && (!busy || now - lastChange >= 2000)) {
      return current;
    }
    await page.waitForTimeout(250);
  }

  throw new Error('Timed out waiting for the provider response');
}

export async function closeWebProviders() {
  const entries = [...contexts.values()];
  contexts.clear();
  pages.clear();
  await Promise.all(entries.map((context) => context.close().catch(() => {})));
}

export async function closeProviderContext(profileDir) {
  const context = contexts.get(profileDir);
  if (context) await discardContext(profileDir, context);
}

export async function askWebProvider(provider, prompt, { account } = {}) {
  const config = WEB_PROVIDERS[provider];
  if (!config) throw new Error(`Unsupported web provider: ${provider}`);

  const profileDir = profileDirectory(account);
  const release = await acquireLock(profileDir);
  let context;
  let page;

  try {
    const opened = await openPage(provider, account);
    context = opened.context;
    page = opened.page;
    const previousResponses = await sendPrompt(page, opened.config, prompt);
    return await waitForResponse(page, opened.config, prompt, previousResponses);
  } catch (error) {
    if (context) await discardContext(profileDir, context);
    if (error.name === 'TimeoutError') {
      const authError = new Error(`Could not automate ${provider}. Sign in to ${config.url} with the browser profile first.`);
      authError.statusCode = 401;
      throw authError;
    }
    throw error;
  } finally {
    release();
  }
}

export async function* streamWebProvider(provider, prompt, { account } = {}) {
  const config = WEB_PROVIDERS[provider];
  if (!config) throw new Error(`Unsupported web provider: ${provider}`);

  const profileDir = profileDirectory(account);
  const release = await acquireLock(profileDir);
  let context;
  let page;

  try {
    const opened = await openPage(provider, account);
    context = opened.context;
    page = opened.page;
    const previousResponses = await sendPrompt(page, opened.config, prompt);
    const deadline = Date.now() + 120000;
    const previousLast = previousResponses
      .map((text) => text.trim())
      .filter(Boolean)
      .at(-1) || '';
    let last = '';
    let lastChange = Date.now();
    let seenBusy = false;

    while (Date.now() < deadline) {
      if (await isSignInRequired(page)) {
        const error = new Error(`Sign in required for ${opened.config.url}`);
        error.statusCode = 401;
        throw error;
      }

      const candidates = await responseCandidates(page, opened.config, prompt);
      const current = candidates.at(-1) || '';
      const now = Date.now();
      const busy = await isBusy(page);
      if (busy) seenBusy = true;

      const changed = current !== previousLast;
      const shouldEmit = current && current !== last && (changed || (!busy && seenBusy));
      if (shouldEmit) {
        if (current.startsWith(last)) yield current.slice(last.length);
        else yield current;
        last = current;
        lastChange = now;
      }

      const stable = now - lastChange >= 1000;
      if (current && (changed || seenBusy) && stable && (!busy || now - lastChange >= 2000)) return;
      await page.waitForTimeout(250);
    }

    throw new Error('Timed out waiting for the provider response');
  } catch (error) {
    if (context) await discardContext(profileDir, context);
    if (error.name === 'TimeoutError') {
      const authError = new Error(`Could not automate ${provider}. Sign in to ${config.url} with the browser profile first.`);
      authError.statusCode = 401;
      throw authError;
    }
    throw error;
  } finally {
    release();
  }
}