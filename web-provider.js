import os from 'node:os';
import path from 'node:path';

export const WEB_PROVIDERS = {
  openai: {
    url: 'https://chatgpt.com/',
    input: 'textarea, [contenteditable="true"]',
    response: 'article'
  },
  kimi: {
    url: 'https://www.kimi.com/',
    input: 'textarea, [contenteditable="true"]',
    response: 'article, .cm-gap'
  },
  google: {
    url: 'https://gemini.google.com/',
    input: 'textarea, [contenteditable="true"]',
    response: 'message-content, .model-response-text'
  }
};

function profileDirectory(account) {
  return account?.profileDir || process.env.BROWSER_PROFILE_DIR || path.join(os.tmpdir(), 'freeeapi-browser-profile');
}

async function preparePage(provider, prompt, account) {
  const config = WEB_PROVIDERS[provider];
  if (!config) throw new Error(`Unsupported web provider: ${provider}`);

  const { chromium } = await import('playwright');
  const context = await chromium.launchPersistentContext(profileDirectory(account), {
    headless: process.env.HEADLESS !== 'false'
  });

  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(config.url, { waitUntil: 'domcontentloaded' });

    const input = page.locator(config.input).first();
    await input.waitFor({ state: 'visible', timeout: 120000 });

    const previousResponses = await page.locator(config.response).allInnerTexts();
    await input.fill(prompt);
    await input.press('Enter');

    return { context, page, config, previousResponses };
  } catch (error) {
    await context.close();
    if (error.name === 'TimeoutError') {
      throw new Error(`Could not automate ${provider}. Sign in to ${config.url} with the browser profile first.`);
    }
    throw error;
  }
}

async function responseCandidates(page, config, prompt, previousResponses) {
  const responses = await page.locator(config.response).allInnerTexts();
  const previous = previousResponses.map((text) => text.trim());

  return responses
    .map((text) => text.trim())
    .filter((text) => text && text !== prompt && !previous.includes(text));
}

async function isBusy(page) {
  return page.evaluate(() =>
    /thinking|generating|writing a response/i.test(document.body?.innerText || '')
  );
}

async function waitForResponse(page, config, prompt, previousResponses) {
  const deadline = Date.now() + 120000;

  while (Date.now() < deadline) {
    const candidates = await responseCandidates(page, config, prompt, previousResponses);
    const busy = await isBusy(page);

    if (candidates.length > 0 && !busy) return candidates.at(-1);
    await page.waitForTimeout(1000);
  }

  throw new Error('Timed out waiting for the provider response');
}

export async function askWebProvider(provider, prompt, { account } = {}) {
  const { context, page, config, previousResponses } = await preparePage(provider, prompt, account);

  try {
    return await waitForResponse(page, config, prompt, previousResponses);
  } finally {
    await context.close();
  }
}

export async function* streamWebProvider(provider, prompt, { account } = {}) {
  const { context, page, config, previousResponses } = await preparePage(provider, prompt, account);

  try {
    const deadline = Date.now() + 120000;
    let last = '';

    while (Date.now() < deadline) {
      const candidates = await responseCandidates(page, config, prompt, previousResponses);
      const current = candidates.at(-1) || '';
      const busy = await isBusy(page);

      if (current && current !== last) {
        if (current.startsWith(last)) yield current.slice(last.length);
        else yield current;
        last = current;
      }

      if (current && !busy) return;
      await page.waitForTimeout(500);
    }

    throw new Error('Timed out waiting for the provider response');
  } finally {
    await context.close();
  }
}
