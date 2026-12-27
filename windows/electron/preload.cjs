const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('b24', {
  getSession: () => ipcRenderer.invoke('b24:getSession'),
  login: (domain) => ipcRenderer.invoke('b24:login', domain),
  logout: () => ipcRenderer.invoke('b24:logout'),
  rest: (method, params = {}, httpMethod = 'POST') =>
    ipcRenderer.invoke('b24:rest', { method, params, httpMethod }),
  openExternal: (url) => ipcRenderer.invoke('b24:openExternal', url)
});
