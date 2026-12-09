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

class InputBridge {
  constructor() {
    this.child = null;
    this.state = 'missing'; // missing | starting | ready | error | stopped
    this.backend = null;
    this.onMessage = null;
    this.onState = null;
  }

  setState(state, detail = '') {
    this.state = state;
    if (this.onState) this.onState({ state, backend: this.backend, detail });
  }

  start() {
    if (this.child) return true;
    const bin = helperPath();
    if (!bin) {
      this.setState('missing', 'input helper was not built; screen sharing still works');
      return false;
    }
    try {
      this.child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      this.setState('error', err.message);
      return false;
    }
    this.setState('starting');

    const rl = readline.createInterface({ input: this.child.stdout });
    rl.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.t === 'ready') {
        this.backend = msg.backend || msg.platform || 'native';
        this.setState('ready');
      } else if (msg.t === 'error') {
        this.setState('error', msg.message || 'input helper error');
      }
      if (this.onMessage) this.onMessage(msg);
    });

    this.child.stderr.on('data', (chunk) => {
      console.error('[input-helper]', chunk.toString().trim());
    });
    this.child.on('exit', (code) => {
      this.child = null;
      this.setState(code === 0 ? 'stopped' : 'error', `input helper exited (${code})`);
    });
    this.child.on('error', (err) => this.setState('error', err.message));
    return true;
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
    return this.send({ cmd: 'arm', token });
  }

  disarm() {
    return this.send({ cmd: 'disarm' });
  }

  // The token is added here, in main. The renderer never sees it.
  inject(token, event) {
    return this.send({ cmd: 'event', token, event });
  }

  quit() {
    this.send({ cmd: 'quit' });
    if (this.child) {
      try { this.child.stdin.end(); } catch {}
      const child = this.child;
      setTimeout(() => { try { child.kill(); } catch {} }, 1000).unref?.();
    }
  }
}

module.exports = { InputBridge, helperPath };
