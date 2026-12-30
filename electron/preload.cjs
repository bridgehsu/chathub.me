const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const result = await ipcRenderer.invoke(channel, ...args);
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

contextBridge.exposeInMainWorld('chathub', {
  listPlatforms: () => ipcRenderer.invoke('platforms:list'),
  listGroups: () => ipcRenderer.invoke('groups:list'),
  addGroup: (platformId, name) => call('groups:add', platformId, name),
  renameGroup: (id, name) => call('groups:rename', id, name),
  deleteGroup: (id) => call('groups:delete', id),
  listAccounts: () => ipcRenderer.invoke('accounts:list'),
  addAccount: (platformId, label, note, options) => call('accounts:add', platformId, label, note, options),
  updateAccount: (id, patch) => call('accounts:update', id, patch),
  deleteAccount: (id, partition) => ipcRenderer.invoke('accounts:delete', id, partition),
  testProxy: (platformId, proxy, accountId) => call('proxy:test', platformId, proxy, accountId),
});
