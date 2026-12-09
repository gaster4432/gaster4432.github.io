'use strict';
// Runs test/integration.html in a hidden Electron window against a real
// local peek-node instance. Exit code 0 = PASS.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');

process.env.PORT = process.env.PEEK_TEST_PORT || '25790';
process.env.HOST = '127.0.0.1';

app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  try {
    await import(pathToFileURL(path.join(__dirname, '..', '..', 'peek-node', 'server.js')).href);
  } catch (err) {
    console.error('FAIL could not start signaling server:', err.message);
    app.exit(1);
    return;
  }

  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.webContents.on('console-message', (...args) => {
    const message = args.find(a => typeof a === 'string' && a.length) || '';
    if (message) console.log('[renderer]', message);
  });

  await win.loadFile(path.join(__dirname, '..', 'test', 'integration.html'));

  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const result = await win.webContents.executeJavaScript('window.__result || null').catch(() => null);
    if (result) {
      console.log(result);
      app.exit(0);
      return;
    }
    const error = await win.webContents.executeJavaScript('window.__error || null').catch(() => null);
    if (error) {
      console.error('FAIL', error);
      app.exit(1);
      return;
    }
    await sleep(400);
  }
  console.error('FAIL timed out waiting for the control round-trip');
  app.exit(1);
});
