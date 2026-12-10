'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { app } = require('electron');

function helperName() {
  return process.platform === 'win32' ? 'peek-input-helper.exe' : 'peek-input-helper';
}

// Packaged builds get the helper through electron-builder's extraResources.
// In development it is wherever `cargo build --release` put it.
function helperPath() {
  const exe = helperName();
  if (app.isPackaged) {
    const packaged = path.join(process.resourcesPath, 'input-helper', exe);
    return fs.existsSync(packaged) ? packaged : null;
  }
  const dev = path.join(app.getAppPath(), 'native', 'input-helper', 'target', 'release', exe);
  return fs.existsSync(dev) ? dev : null;
}

const MAX_RESTARTS = 5;
const RESTART_WINDOW_MS = 60000;

class InputBridge {
  constructor() {
    this.child = null;
    this.state = 'missing'; // missing | starting | ready | restarting | error | stopped
    this.backend = null;
    this.onMessage = null;
    this.onState = null;
    this.onFatal = null;

    this.desiredToken = null;   // re-armed after a restart while consent holds
    this.restartTimer = null;
    this.restartAttempts = 0;
    this.restartWindowStart = 0;
    this.quitting = false;
  }

  setState(state, detail = '') {
    this.state = state;
    if (this.onState) this.onState({ state, backend: this.backend, detail });
  }

  start() {
    if (this.child) return true;
    if (this.quitting) return false;
    const bin = helperPath();
    if (!bin) {
      this.setState('missing', 'input helper was not built; screen sharing still works');
      return false;
    }
    try {
      this.child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      this.setState('error', err.message);
      this.scheduleRestart(err.message);
      return false;
    }
    this.setState('starting');

    const rl = readline.createInterface({ input: this.child.stdout });
    rl.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.t === 'ready') {
        this.backend = msg.backend || msg.platform || 'native';
        this.restartAttempts = 0;
        this.restartWindowStart = 0;
        this.setState('ready');
        // Consent may have survived the restart: put the token back.
        if (this.desiredToken) this.send({ cmd: 'arm', token: this.desiredToken });
      } else if (msg.t === 'error') {
        this.setState('error', msg.message || 'input helper error');
      }
      if (this.onMessage) this.onMessage(msg);
    });

    this.child.stderr.on('data', (chunk) => {
      console.error('[input-helper]', chunk.toString().trim());
    });
    this.child.on('error', (err) => {
      this.setState('error', err.message);
    });
    this.child.on('exit', (code) => {
      this.child = null;
      if (this.quitting) {
        this.setState('stopped');
        return;
      }
      this.scheduleRestart(`input helper exited (${code})`);
    });
    return true;
  }

  // Bounded exponential restart. After MAX_RESTARTS in one minute we stop,
  // report it, and let main decide to revoke control.
  scheduleRestart(reason) {
    if (this.quitting) return;
    const now = Date.now();
    if (!this.restartWindowStart || now - this.restartWindowStart > RESTART_WINDOW_MS) {
      this.restartWindowStart = now;
      this.restartAttempts = 0;
    }
    this.restartAttempts += 1;
    if (this.restartAttempts > MAX_RESTARTS) {
      this.setState('error', `input helper keeps failing: ${reason}`);
      if (this.onFatal) this.onFatal(reason);
      return;
    }
    const delay = Math.min(500 * 2 ** (this.restartAttempts - 1), 5000);
    this.setState('restarting', `${reason}; retry ${this.restartAttempts}/${MAX_RESTARTS} in ${delay}ms`);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.quitting) return;
      this.start();
    }, delay);
  }

  send(message) {
    if (!this.child || !this.child.stdin.writable) return false;
    try {
      this.child.stdin.write(JSON.stringify(message) + '\n');
      return true;
    } catch {
      return false;
    }
  }

  arm(token) {
    this.desiredToken = token;
    return this.send({ cmd: 'arm', token });
  }

  disarm() {
    this.desiredToken = null;
    return this.send({ cmd: 'disarm' });
  }

  // The token is added here, in main. The renderer never sees it.
  inject(token, event) {
    return this.send({ cmd: 'event', token, event });
  }

  quit() {
    this.quitting = true;
    this.desiredToken = null;
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    this.send({ cmd: 'quit' });
    if (this.child) {
      try { this.child.stdin.end(); } catch {}
      const child = this.child;
      setTimeout(() => { try { child.kill(); } catch {} }, 1000).unref?.();
    }
  }
}

module.exports = { InputBridge, helperPath };
