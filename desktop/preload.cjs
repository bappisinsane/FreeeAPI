const { contextBridge, ipcRenderer, shell } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', {
  listProviders: () => ipcRenderer.invoke('providers:list'),
  signIn: (provider) => ipcRenderer.invoke('provider:sign-in', provider),
  getApiUrl: () => ipcRenderer.invoke('api:url'),
  chat: (provider, prompt) => ipcRenderer.invoke('api:chat', { provider, prompt }),
  openProviderUrl: (provider) => ipcRenderer.invoke('provider:open-default-browser', provider)
});