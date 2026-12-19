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

async function waitForResponse(page, config, prompt, previousResponses) {
  const deadline = Date.now() + 120000;
  const previous = previousResponses.map((text) => text.trim());

  while (Date.now() < deadline) {
    const responses = await page.locator(config.response).allInnerTexts();
    const candidates = responses
      .map((text) => text.trim())
      .filter((text) => text && text !== prompt && !previous.includes(text));
    const busy = await page.evaluate(() =>
      /thinking|generating|writing a response/i.test(document.body?.innerText || '')
    );

    if (candidates.length > 0 && !busy) return candidates.at(-1);
    await page.waitForTimeout(1000);
  }

  throw new Error('Timed out waiting for the provider response');
}

export async function askWebProvider(provider, prompt) {
  const config = WEB_PROVIDERS[provider];
  if (!config) throw new Error(`Unsupported web provider: ${provider}`);

  const { chromium } = await import('playwright');
  const profileDir = process.env.BROWSER_PROFILE_DIR || path.join(os.tmpdir(), 'freeeapi-browser-profile');
  const context = await chromium.launchPersistentContext(profileDir, {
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

    return await waitForResponse(page, config, prompt, previousResponses);
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error(`Could not automate ${provider}. Sign in to ${config.url} with the browser profile first.`);
    }
    throw error;
  } finally {
    await context.close();
  }
}
