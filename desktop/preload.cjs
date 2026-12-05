'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petDesktop', {
  serverUrl: process.env.PET_SERVER_URL || 'http://127.0.0.1:17342',
  setIgnore: (ignore) => ipcRenderer.send('pet:set-ignore', !!ignore),
  dragStart: () => ipcRenderer.send('pet:drag-start'),
  dragDelta: (dx, dy) => ipcRenderer.send('pet:drag-delta', { dx: Math.round(dx), dy: Math.round(dy) }),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  openContextMenu: () => ipcRenderer.send('pet:open-context-menu'),
  onDesktopCommand: (cb) => {
    const handler = (_e, cmd) => cb(cmd);
    ipcRenderer.on('pet:command', handler);
    return () => ipcRenderer.removeListener('pet:command', handler);
  },
  onCursorPoint: (cb) => {
    const handler = (_e, pt) => cb(pt);
    ipcRenderer.on('pet:cursor', handler);
    return () => ipcRenderer.removeListener('pet:cursor', handler);
  },
});
