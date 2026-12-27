'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  app, BrowserWindow, ipcMain, dialog, globalShortcut, Menu, Tray, nativeImage, screen, net,
} = require('electron');

const { loadSettings, saveSettings } = require('./settings');
const { ConsentGate } = require('./consent');
const { InputBridge } = require('./input-bridge');
const capture = require('./capture');
const { Updater } = require('./updater');

const KILL_HOTKEY = 'CommandOrControl+Alt+Shift+Q';

// A smoke run must not collide with an installed Peek Desktop that is open
// (single-instance lock and cache live in the same %APPDATA% folder).
if (process.env.PEEK_SMOKE === '1') {
  const smokeDir = path.join(os.tmpdir(), `peek-desktop-smoke-${process.pid}`);
  app.setPath('userData', smokeDir);
  app.setPath('cache', path.join(smokeDir, 'cache'));
}

let mainWindow = null;
let tray = null;
let updater = null;
const consent = new ConsentGate();
const input = new InputBridge();

// Pointer moves are coalesced to at most ~100 Hz before crossing the helper
// boundary. The renderer already throttles to one per animation frame; this
// stops high-refresh displays from flooding the input queue.
let pendingPointer = null;
let pointerTimer = null;
function injectControlEvent(safe) {
  if (!consent.granted) return;
  if (safe.t !== 'mouse') {
    input.inject(consent.token, safe);
    return;
  }
  pendingPointer = safe;
  if (pointerTimer) return;
  pointerTimer = setTimeout(() => {
    pointerTimer = null;
    const next = pendingPointer;
    pendingPointer = null;
    if (next && consent.granted) input.inject(consent.token, next);
  }, 10);
}

// Wayland needs the hint; harmless elsewhere. PipeWire capture is the
// default on Wayland in current Electron, the feature flag keeps older
// builds working.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
if (process.platform === 'linux') {
  const existing = app.commandLine.getSwitchValue('enable-features');
  const features = new Set([...existing.split(',').filter(Boolean),
    'WebRTCPipeWireCapturer', 'WaylandWindowDecorations']);
  app.commandLine.appendSwitch('enable-features', [...features].join(','));
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function isWayland() {
  return process.platform === 'linux' &&
    String(process.env.XDG_SESSION_TYPE || '').toLowerCase() === 'wayland';
}

function updateTray() {
  if (!tray) return;
  const granted = consent.granted;
  tray.setToolTip(granted ? 'Peek Desktop — remote control ACTIVE' : 'Peek Desktop');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Peek Desktop', click: () => mainWindow?.show() },
    {
      label: granted ? 'Stop remote control' : 'Remote control is off',
      enabled: granted,
      click: () => revokeControl('tray'),
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function revokeControl(reason = 'host') {
  pendingPointer = null;
  if (pointerTimer) { clearTimeout(pointerTimer); pointerTimer = null; }
  if (!consent.granted) return;
  consent.revoke(reason);
  input.disarm();
  sendToRenderer('consent:changed', { granted: false, reason });
  sendToRenderer('control:revoke-to-guest', { reason });
  updateTray();
}

function grantControl(mode = 'session') {
  if (input.state !== 'ready') {
    return { granted: false, reason: 'input helper is not ready' };
  }
  const state = consent.grant(mode);
  if (!input.arm(consent.token)) {
    consent.revoke('helper-unavailable');
    return { granted: false, reason: 'could not arm the input helper' };
  }
  sendToRenderer('consent:changed', state);
  updateTray();
  return state;
}

// Map the guest's normalised pointer position into the shared display's
// pixel space (for enigo) and into the whole virtual desktop (for uinput).
// With the Wayland system picker we do not know which display was shared,
// so the primary display is used. Mixed-DPI multi-monitor setups are best
// effort in v1; the chosen display's own scale factor is what we use.
function mapPointer(nx, ny) {
  const info = capture.selectedInfo();
  const display = info?.display || screen.getPrimaryDisplay();
  if (!display) return null;
  const b = display.bounds;
  const sf = display.scaleFactor || 1;
  const displays = screen.getAllDisplays();
  const minX = Math.min(...displays.map(d => d.bounds.x));
  const minY = Math.min(...displays.map(d => d.bounds.y));
  const maxX = Math.max(...displays.map(d => d.bounds.x + d.bounds.width));
  const maxY = Math.max(...displays.map(d => d.bounds.y + d.bounds.height));
  const vw = Math.max(1, maxX - minX);
  const vh = Math.max(1, maxY - minY);
  const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
  return {
    x: Math.round((b.x + nx * b.width) * sf),
    y: Math.round((b.y + ny * b.height) * sf),
    nx: clamp01((b.x - minX + nx * b.width) / vw),
    ny: clamp01((b.y - minY + ny * b.height) / vh),
  };
}

function sanitizeForHelper(ev) {
  if (!ev || typeof ev !== 'object') return null;
  switch (ev.t) {
    case 'mouse': {
      const nx = Number(ev.x), ny = Number(ev.y);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
      const p = mapPointer(nx, ny);
      return p ? { t: 'mouse', x: p.x, y: p.y, nx: p.nx, ny: p.ny } : null;
    }
    case 'button':
      if (![0, 1, 2].includes(ev.b) || typeof ev.down !== 'boolean') return null;
      return { t: 'button', b: ev.b, down: ev.down };
    case 'wheel':
      if (!Number.isFinite(ev.dy)) return null;
      return { t: 'wheel', dy: Math.max(-2400, Math.min(2400, ev.dy)) };
    case 'key':
      if (typeof ev.code !== 'string' || typeof ev.down !== 'boolean') return null;
      return { t: 'key', code: ev.code.slice(0, 32), key: String(ev.key || '').slice(0, 8), down: ev.down };
    default:
      return null;
  }
}

// Keep the last errors in memory so the Diagnostics panel can show what
// actually failed, even when the toast is gone by the time the user looks.
const recentErrors = [];
function logError(scope, message) {
  recentErrors.push({
    at: new Date().toISOString(),
    scope: String(scope || 'app').slice(0, 40),
    message: String(message || '').slice(0, 500),
  });
  if (recentErrors.length > 20) recentErrors.shift();
}

function portalInfo() {
  if (process.platform !== 'linux') return null;
  const candidates = [
    '/usr/lib/xdg-desktop-portal',
    '/usr/libexec/xdg-desktop-portal',
    '/usr/bin/xdg-desktop-portal',
  ];
  const installed = candidates.some(p => fs.existsSync(p));
  let serviceRunning = false;
  try {
    execFileSync('busctl', ['--user', 'status', 'org.freedesktop.portal.Desktop'], { stdio: 'ignore' });
    serviceRunning = true;
  } catch {}
  let backends = [];
  try {
    backends = fs.readdirSync('/usr/share/xdg-desktop-portal/portals')
      .filter(f => f.endsWith('.portal'));
  } catch {}
  return { installed, serviceRunning, backends };
}

// Everything needed to tell "the code is wrong" apart from "this machine
// has no portal / no uinput permission". The UI shows this verbatim.
function diagnostics() {
  let uinput = { exists: false, writable: false };
  if (process.platform === 'linux') {
    uinput.exists = fs.existsSync('/dev/uinput');
    if (uinput.exists) {
      try { fs.accessSync('/dev/uinput', fs.constants.W_OK); uinput.writable = true; } catch {}
    }
  }
  return {
    app: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    kernel: os.release(),
    sessionType: process.env.XDG_SESSION_TYPE || '',
    desktop: process.env.XDG_CURRENT_DESKTOP || '',
    displayServerWayland: isWayland(),
    displays: {
      wayland: !!process.env.WAYLAND_DISPLAY,
      x11: !!process.env.DISPLAY,
    },
    uinput,
    portal: portalInfo(),
    helper: { state: input.state, backend: input.backend },
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    signalServer: loadSettings().signalServer,
    sharedSource: capture.selectedInfo(),
    recentErrors,
  };
}

function installIpc() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    wayland: isWayland(),
    signalServer: loadSettings().signalServer,
    control: { state: input.state, backend: input.backend },
  }));

  ipcMain.handle('app:diagnostics', () => diagnostics());
  ipcMain.on('app:log-error', (_e, scope, message) => logError(scope, message));

  ipcMain.handle('capture:list-sources', () => capture.listSources());
  ipcMain.handle('capture:choose-source', (_e, id) => capture.chooseSource(String(id)));
  ipcMain.handle('capture:clear-source', () => { capture.clearSource(); return true; });
  ipcMain.handle('capture:selected', () => capture.selectedInfo());

  ipcMain.handle('consent:request', async () => {
    if (consent.granted) return { granted: true, mode: consent.state().mode };
    if (input.state === 'missing') {
      return { granted: false, reason: 'input helper is not installed in this build' };
    }
    const source = capture.selectedInfo();
    if (source && !source.controllable) {
      return { granted: false, reason: 'only full-screen shares can be controlled' };
    }
    if (input.state !== 'ready') input.start();
    const detail = source
      ? 'Only allow someone you trust. You can stop control at any time with the red banner, the tray menu, or Ctrl+Alt+Shift+Q.'
      : 'You are using the system screen picker, so control maps to your primary display. Only allow this if you shared a full screen. Only allow someone you trust. You can stop control at any time with the red banner, the tray menu, or Ctrl+Alt+Shift+Q.';
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Deny', 'Allow control'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Remote control request',
      message: 'The person viewing your screen wants to control your mouse and keyboard.',
      detail,
    });
    if (response !== 1) return { granted: false, reason: 'host-declined' };
    return grantControl('session');
  });

  ipcMain.on('consent:revoke', () => revokeControl('host'));
  ipcMain.handle('consent:state', () => consent.state());

  ipcMain.on('control:event', (_e, ev) => {
    if (!consent.granted) return;
    const safe = sanitizeForHelper(ev);
    if (safe) injectControlEvent(safe);
  });

  ipcMain.handle('update:state', () => updater?.state || { status: 'idle' });
  ipcMain.on('update:restart', () => {
    if (consent.granted || !updater?.install({ relaunch: true })) return;
    // Lets the relaunched app take the lock while this one is still exiting.
    app.releaseSingleInstanceLock();
    app.quit();
  });

  ipcMain.handle('settings:get', () => loadSettings());
  ipcMain.handle('settings:set', (_e, patch) => saveSettings(patch));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#0b0d12',
    title: 'Peek Desktop',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  if (!app.isPackaged || process.env.PEEK_SMOKE === '1') {
    mainWindow.webContents.on('console-message', (...args) => {
      console.error('[renderer]', ...args.slice(1));
    });
  }

  // Headless-ish smoke test for CI/local checking: launch, verify the
  // preload and renderer modules loaded, then quit.
  if (process.env.PEEK_SMOKE === '1') {
    mainWindow.webContents.once('did-finish-load', async () => {
      const result = await mainWindow.webContents.executeJavaScript(
        `(async () => {
          if (!window.peekDesktop || !window.PeekDesktop || !window.PeekDesktop.PeekConnection) return '';
          // [hidden] must actually hide things even when a class sets display.
          const banner = document.getElementById('controlBanner');
          if (!banner || getComputedStyle(banner).display !== 'none') return '';
          // The native input helper should come up ready (it may be a moment).
          for (let i = 0; i < 50; i++) {
            const d = await window.peekDesktop.diagnostics();
            if (d && d.platform && d.helper && d.helper.state === 'ready') return d.platform;
            await new Promise(r => setTimeout(r, 100));
          }
          return '';
        })()`,
      ).catch(() => '');
      console.log(result ? 'PEEK_SMOKE_OK' : 'PEEK_SMOKE_FAIL');
      setTimeout(() => app.quit(), 300);
    });
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

function startUpdater() {
  // Development runs and the CI smoke test never update themselves.
  if (!app.isPackaged || process.env.PEEK_SMOKE === '1') return;
  updater = new Updater({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    execPath: process.execPath,
    downloadDir: path.join(app.getPath('userData'), 'updates'),
    fetch: (url, options) => net.fetch(url, options),
    onState: (state) => sendToRenderer('update:state', state),
    onError: (err) => logError('update', err.message),
  });
  updater.cleanUp();
  updater.check();
  setInterval(() => updater.check(), 6 * 60 * 60 * 1000).unref?.();
}

function createTray() {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const iconPath = path.join(__dirname, '..', '..', 'build', iconFile);
  let image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) image = nativeImage.createEmpty();
  tray = new Tray(image);
  updateTray();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    capture.installDisplayMediaHandler();
    installIpc();
    createWindow();
    // A missing tray (headless CI, no status notifier) must never take the
    // whole app down.
    try { createTray(); } catch (err) { console.warn('[main] tray unavailable:', err.message); }

    consent.on('changed', (state) => {
      sendToRenderer('consent:changed', state);
      updateTray();
    });
    input.onState = (state) => sendToRenderer('control:helper-state', state);
    input.onFatal = (reason) => {
      logError('input-helper', 'gave up restarting: ' + reason);
      revokeControl('input-helper-failed');
    };
    input.onMessage = (msg) => {
      if (msg.t === 'error') {
        // The helper exits after a fatal error and the bridge restarts it
        // with the same consent. Only give up (onFatal) if that keeps failing.
        logError('input-helper', msg.message);
      } else if (msg.t === 'warn') {
        logError('input-helper-warning', msg.message);
      }
    };
    input.start();
    startUpdater();

    // On Wayland global shortcuts often need the desktop portal; if this
    // fails the tray menu and the in-app button are still there.
    const kill = globalShortcut.register(KILL_HOTKEY, () => revokeControl('hotkey'));
    if (!kill) console.warn(`[main] could not register ${KILL_HOTKEY}; use the tray/in-app stop button`);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else mainWindow?.show();
    });
  });

  // Closing the window quits the app. It must not keep running in the
  // background just because a tray icon exists.
  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', () => {
    revokeControl('quit');
    input.quit();
    globalShortcut.unregisterAll();
  });

  app.on('will-quit', () => {
    updater?.install();
    tray?.destroy();
    tray = null;
    // Closing the app must end the process. Electron's own teardown can leave
    // it running with no window or tray, so end it here. Everything worth
    // keeping is already written, and the input helper releases all keys when
    // its stdin closes. The smoke test needs a clean exit code.
    if (process.env.PEEK_SMOKE !== '1') process.kill(process.pid, 'SIGKILL');
  });
}
