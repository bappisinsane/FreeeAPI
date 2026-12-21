const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

let apiServer;
let apiPort;
let apiAccounts;

async function getProviderLabels() {
  const { providersData } = await import('../provider-registry.js');
  const labels = {};
  for (const p of providersData) {
    labels[p.id] = p.label;
  }
  return labels;
}

function profilesRoot() {
  return path.join(app.getPath('userData'), 'profiles');
}

async function createApiServer() {
  process.env.HEADLESS = 'true';
  const { createRequestHandler } = await import('../server.js');
  const { PROVIDERS } = await import('../swarm.js');
  fs.mkdirSync(profilesRoot(), { recursive: true });
  apiAccounts = PROVIDERS.map((provider) => ({
    id: provider,
    provider,
    profileDir: path.join(profilesRoot(), provider)
  }));
  return http.createServer(createRequestHandler({ accounts: apiAccounts }));
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

async function startApiServer() {
  apiServer = await createApiServer();
  try {
    apiPort = await listen(apiServer, 1337);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    apiServer = await createApiServer();
    apiPort = await listen(apiServer, 0);
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    title: 'FreeeAPI Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  window.loadFile(path.join(__dirname, 'renderer.html'));
}

async function chooseBrowser() {
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: 'Choose browser',
    message: 'Which browser should be used for sign-in?',
    buttons: ['Auto', 'Chrome', 'Edge', 'Brave', 'Opera', 'Chromium', 'Cancel'],
    defaultId: 0,
    cancelId: 6
  });

  if (response === 6) throw new Error('Sign-in cancelled');
  return [undefined, 'chrome', 'msedge', 'brave', 'opera', 'chromium'][response];
}

async function signInProvider(provider) {
  const labels = await getProviderLabels();
  if (!labels[provider]) throw new Error(`Unknown provider: ${provider}`);
  const browser = await chooseBrowser();
  const { WEB_PROVIDERS, closeProviderContext, launchBrowserContext } = await import('../web-provider.js');
  const account = apiAccounts?.find((entry) => entry.provider === provider);
  const profileDir = account?.profileDir || path.join(profilesRoot(), provider);
  fs.mkdirSync(profileDir, { recursive: true });
  await closeProviderContext(profileDir);
  const context = await launchBrowserContext(profileDir, { headless: false, browser });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(WEB_PROVIDERS[provider].url, { waitUntil: 'domcontentloaded' });

  await new Promise((resolve) => {
    let finished = false;
    const finish = () => {
      if (!finished) {
        finished = true;
        resolve();
      }
    };
    context.on('close', finish);
    page.on('close', () => {
      context.close().catch(() => {}).finally(finish);
    });
  });
}

function registerIpc() {
  ipcMain.handle('providers:list', async () => {
    const labels = await getProviderLabels();
    return Object.entries(labels).map(([id, label]) => ({ id, label }));
  });

  ipcMain.handle('provider:sign-in', async (event, provider) => {
    try {
      await signInProvider(provider);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('provider:use-profile', async (event, provider) => {
    try {
      const labels = await getProviderLabels();
      if (!labels[provider]) throw new Error(`Unknown provider: ${provider}`);
      if (!apiAccounts) throw new Error('API server is not available');

      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: `Select ${labels[provider]} browser profile folder`,
        properties: ['openDirectory'],
        buttonLabel: 'Use this profile'
      });
      if (canceled || filePaths.length === 0) return { ok: false, error: 'No profile folder selected' };

      const profileDir = filePaths[0];
      if (!fs.statSync(profileDir).isDirectory()) throw new Error('Selected path is not a folder');

      const account = apiAccounts.find((entry) => entry.provider === provider);
      if (!account) throw new Error(`No account configured for ${provider}`);

      const { closeProviderContext } = await import('../web-provider.js');
      const profileDirs = new Set([account.profileDir, profileDir]);
      for (const dir of profileDirs) {
        if (dir) await closeProviderContext(dir);
      }

      account.profileDir = profileDir;
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('provider:open-default-browser', async (event, provider) => {
    const { WEB_PROVIDERS } = await import('../web-provider.js');
    const config = WEB_PROVIDERS[provider];
    if (!config) return { ok: false, error: 'Unknown provider' };
    try {
      await shell.openExternal(config.url);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('api:url', () => apiPort ? `http://127.0.0.1:${apiPort}` : 'Unavailable');

  ipcMain.handle('api:chat', async (event, { provider, prompt }) => {
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.API_KEY) headers.Authorization = `Bearer ${process.env.API_KEY}`;
    const response = await fetch(`http://127.0.0.1:${apiPort}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: provider, messages: [{ role: 'user', content: prompt }] })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `Request failed (${response.status})`);
    return data.choices[0].message.content;
  });
}

app.whenReady().then(async () => {
  registerIpc();
  try {
    await startApiServer();
  } catch (error) {
    dialog.showErrorBox('FreeeAPI', `Could not start the API server: ${error.message}`);
  }
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (apiServer === null) return;
  event.preventDefault();
  (async () => {
    if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
    const { closeWebProviders } = await import('../web-provider.js');
    await closeWebProviders();
    apiServer = null;
    app.quit();
  })();
});
