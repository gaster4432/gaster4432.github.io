'use strict';
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('peekDesktop', {
  info: () => ipcRenderer.invoke('app:info'),
  diagnostics: () => ipcRenderer.invoke('app:diagnostics'),

  listSources: () => ipcRenderer.invoke('capture:list-sources'),
  chooseSource: (id) => ipcRenderer.invoke('capture:choose-source', id),
  clearSource: () => ipcRenderer.invoke('capture:clear-source'),
  selectedSource: () => ipcRenderer.invoke('capture:selected'),

  requestConsent: () => ipcRenderer.invoke('consent:request'),
  revokeConsent: () => ipcRenderer.send('consent:revoke'),
  consentState: () => ipcRenderer.invoke('consent:state'),
  controlEvent: (event) => ipcRenderer.send('control:event', event),
  logError: (scope, message) => ipcRenderer.send('app:log-error', scope, message),

  updateState: () => ipcRenderer.invoke('update:state'),
  restartToUpdate: () => ipcRenderer.send('update:restart'),
  onUpdateState: (cb) => subscribe('update:state', cb),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  onConsentChanged: (cb) => subscribe('consent:changed', cb),
  onHelperState: (cb) => subscribe('control:helper-state', cb),
  onRevokeToGuest: (cb) => subscribe('control:revoke-to-guest', cb),
});
