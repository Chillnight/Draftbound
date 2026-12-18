const { contextBridge, ipcRenderer } = require('electron');
const invoke = (method, args) => ipcRenderer.invoke('section:invoke', method, args);
contextBridge.exposeInMainWorld('manuscript', {
  initialize: () => invoke('init'),
  ready: () => invoke('ready'),
  read: (id, rootHash) => invoke('read', {id, rootHash}),
  commit: request => invoke('commit', request),
  formatAll: request => invoke('format', request),
  restoreRoot: request => invoke('restore', request),
  find: request => invoke('find', request),
  cancelFind: () => invoke('cancel-find'),
  action: (name, rootHash) => {
    if (!['export', 'snapshot', 'copy-all'].includes(name)) throw new Error('Invalid action');
    return invoke(name, {rootHash});
  },
  onProgress: callback => { ipcRenderer.on('section:progress', (_, progress) => callback(progress)); },
  onBudget: callback => { ipcRenderer.on('section:budget', (_, budget) => callback(budget)); },
  onClose: callback => { ipcRenderer.on('section:close', () => callback()); },
  closed: () => invoke('closed'),
});
