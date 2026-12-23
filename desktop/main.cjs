const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const http = require('node:http');
const os = require('node:os');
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

function defaultBrowserProfiles() {
  const home = os.homedir();
  const local = process.env.LOCALAPPDATA;
  const appData = process.env.APPDATA;
  const profiles = [];

  if (process.platform === 'win32') {
    if (local) {
      profiles.push(
        { name: 'Chrome', path: path.join(local, 'Google', 'Chrome', 'User Data', 'Default') },
        { name: 'Edge', path: path.join(local, 'Microsoft', 'Edge', 'User Data', 'Default') },
        { name: 'Brave', path: path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default') }
      );
    }
    if (appData) {
      profiles.push({ name: 'Opera', path: path.join(appData, 'Opera Software', 'Opera Stable') });
    }
  } else if (process.platform === 'darwin') {
    profiles.push(
      { name: 'Chrome', path: path.join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'Default') },
      { name: 'Edge', path: path.join(home, 'Library', 'Application Support', 'Microsoft Edge', 'Default') },
      { name: 'Brave', path: path.join(home, 'Library', 'Application Support', 'BraveSoftware', 'Brave-Browser', 'Default') },
      { name: 'Opera', path: path.join(home, 'Library', 'Application Support', 'com.operasoftware.Opera', 'Opera Stable') }
    );
  } else {
    profiles.push(
      { name: 'Chrome', path: path.join(home, '.config', 'google-chrome', 'Default') },
      { name: 'Edge', path: path.join(home, '.config', 'microsoft-edge', 'Default') },
      { name: 'Brave', path: path.join(home, '.config', 'BraveSoftware', 'Brave-Browser', 'Default') },
      { name: 'Opera', path: path.join(home, '.config', 'opera', 'Opera Stable') }
    );
  }

  return profiles.filter((profile) => fs.existsSync(profile.path) && fs.statSync(profile.path).isDirectory());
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

      const profiles = defaultBrowserProfiles();
      if (profiles.length === 0) {
        return { ok: false, error: 'No supported browser profile found automatically. Use Sign in instead.' };
      }

      const { response } = await dialog.showMessageBox({
        title: 'Use existing browser profile',
        message: 'Choose a browser profile to use:',
        buttons: [...profiles.map((profile) => profile.name), 'Cancel'],
        defaultId: 0,
        cancelId: profiles.length
      });
      if (response === profiles.length) return { ok: false, error: 'No profile selected' };

      const profileDir = profiles[response].path;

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
