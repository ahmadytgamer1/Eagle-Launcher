const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('eagleAPI', {
  minimize: () => ipcRenderer.send('win-minimize'),
  maximize: () => ipcRenderer.send('win-maximize'),
  close: () => ipcRenderer.send('win-close'),
  openGameDir: () => ipcRenderer.invoke('open-game-dir'),
  loadSettings: () => ipcRenderer.invoke('load-settings'),
  saveSettings: (data) => ipcRenderer.invoke('save-settings', data),
  launchMinecraft: (payload) => ipcRenderer.invoke('launch-minecraft', payload),
  onLaunchProgress: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on('launch-progress', listener);
    return () => ipcRenderer.removeListener('launch-progress', listener);
  },
  onLaunchClosed: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on('launch-closed', listener);
    return () => ipcRenderer.removeListener('launch-closed', listener);
  },
});
