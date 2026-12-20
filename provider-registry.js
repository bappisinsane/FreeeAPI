import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const providersJsonPath = path.join(__dirname, 'providers.json');

function loadProviders() {
  try {
    const raw = fs.readFileSync(providersJsonPath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export const providersData = loadProviders();

export const PROVIDERS = providersData.map(p => p.id);

export const WEB_PROVIDERS = {};
for (const p of providersData) {
  WEB_PROVIDERS[p.id] = {
    url: p.url,
    input: p.input,
    response: p.response,
    submit: p.submit
  };
}

export function registerProvider(newProvider) {
  if (!newProvider.id || !newProvider.url || !newProvider.input || !newProvider.response) {
    throw new Error('Provider must have id, url, input, and response fields');
  }
  // Update in-memory
  const idx = providersData.findIndex(p => p.id === newProvider.id);
  if (idx === -1) {
    providersData.push(newProvider);
    PROVIDERS.push(newProvider.id);
  } else {
    providersData[idx] = newProvider;
  }
  WEB_PROVIDERS[newProvider.id] = {
    url: newProvider.url,
    input: newProvider.input,
    response: newProvider.response,
    submit: newProvider.submit
  };
  // Note: to persist changes to disk, call saveProviders() explicitly
}

export function getProviderLabel(id) {
  const p = providersData.find(p => p.id === id);
  return p ? p.label : id;
}