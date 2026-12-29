const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('b24', {
  getSession: () => ipcRenderer.invoke('b24:getSession'),
  login: (domain) => ipcRenderer.invoke('b24:login', domain),
  logout: () => ipcRenderer.invoke('b24:logout'),
  rest: (method, params = {}, httpMethod = 'POST') =>
    ipcRenderer.invoke('b24:rest', { method, params, httpMethod }),
  uploadDiskFile: (payload) => ipcRenderer.invoke('b24:uploadDiskFile', payload),
  openExternal: (url) => ipcRenderer.invoke('b24:openExternal', url),
  notify: (title, body) => ipcRenderer.invoke('b24:notify', { title, body })
});
