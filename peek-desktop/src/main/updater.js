'use strict';
// Self-update: read the website's release manifest, download the new build,
// check its SHA-256 and install it. Windows runs the NSIS installer silently;
// Linux swaps the app folder. No Electron imports, so it runs under node:test.
//
// The checksum and the manifest come from the same owner, so this protects
// against damaged downloads, not against a compromised repository.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');

const MANIFEST_URL = 'https://gaster4432.github.io/peek-desktop/latest.json';
const ASSET_PREFIX = 'https://github.com/gaster4432/gaster4432.github.io/releases/download/';

function isNewer(candidate, current) {
  const parse = (v) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null);
  const a = parse(String(candidate));
  const b = parse(String(current));
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// Returns the asset to install, or null when there is nothing newer.
function pickUpdate(manifest, currentVersion, platform, arch) {
  if (!manifest || !isNewer(manifest.version, currentVersion)) return null;
  const asset = manifest[platform === 'win32' ? 'windows' : 'linux']?.[arch];
  if (!asset) return null;
  if (typeof asset.url !== 'string' || !asset.url.startsWith(ASSET_PREFIX) || asset.url.includes('..')) return null;
  if (!/^[0-9a-f]{64}$/i.test(String(asset.sha256))) return null;
  if (!/^[\w.-]+$/.test(String(asset.name))) return null;
  return { version: manifest.version, name: asset.name, url: asset.url, sha256: asset.sha256.toLowerCase() };
}

async function download(fetch, asset, dir) {
  await fs.promises.rm(dir, { recursive: true, force: true });
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, asset.name);
  const res = await fetch(asset.url, { signal: AbortSignal.timeout(15 * 60 * 1000) });
  if (!res.ok) throw new Error('download failed: HTTP ' + res.status);
  const hash = crypto.createHash('sha256');
  const out = await fs.promises.open(file, 'w');
  try {
    for await (const chunk of res.body) {
      hash.update(chunk);
      await out.write(chunk);
    }
  } finally {
    await out.close();
  }
  if (hash.digest('hex') !== asset.sha256) {
    await fs.promises.rm(file, { force: true });
    throw new Error('checksum mismatch, update discarded');
  }
  return file;
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    execFile(command, args, (err) => (err ? reject(err) : resolve()));
  });
}

async function extractZip(zip, dest) {
  const tools = [
    ['unzip', ['-q', zip, '-d', dest]],
    ['bsdtar', ['-xf', zip, '-C', dest]],
    ['python3', ['-m', 'zipfile', '-e', zip, dest]],
  ];
  for (const [command, args] of tools) {
    try {
      await run(command, args);
      return;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  throw new Error('need unzip, bsdtar or python3 to unpack the update');
}

// Unpack next to the install, so installing later is only two renames.
async function stageLinux(zip, installDir) {
  const staged = installDir + '.new';
  await fs.promises.rm(staged, { recursive: true, force: true });
  await fs.promises.mkdir(staged);
  await extractZip(zip, staged);
  if (!fs.existsSync(path.join(staged, 'peek-desktop'))) throw new Error('the update has no peek-desktop executable');
  for (const name of ['peek-desktop', 'chrome-sandbox', 'chrome_crashpad_handler', 'resources/input-helper/peek-input-helper']) {
    const file = path.join(staged, name);
    if (fs.existsSync(file)) await fs.promises.chmod(file, 0o755);
  }
  return staged;
}

function swapLinux(staged, installDir) {
  const old = installDir + '.old';
  fs.rmSync(old, { recursive: true, force: true });
  fs.renameSync(installDir, old);
  try {
    fs.renameSync(staged, installDir);
  } catch (err) {
    fs.renameSync(old, installDir);
    throw err;
  }
}

// Only replace a folder that is clearly a per-user Peek install. A distro or
// hand-made layout is left alone.
function canSelfUpdate(platform, execPath) {
  if (platform === 'win32') return true;
  if (platform !== 'linux') return false;
  const dir = path.dirname(execPath);
  if (path.basename(execPath) !== 'peek-desktop' || !fs.existsSync(path.join(dir, 'resources'))) return false;
  if (!path.basename(dir).toLowerCase().includes('peek') && !path.basename(dir).includes('linux-unpacked')) return false;
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    fs.accessSync(path.dirname(dir), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

class Updater {
  constructor({ version, platform, arch, execPath, downloadDir, fetch, onState, onError }) {
    Object.assign(this, { version, platform, arch, execPath, downloadDir, fetch });
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this.state = { status: 'idle' };
    this.ready = null; // { version, file } once an update can be installed
    this.busy = false;
    this.installed = false;
  }

  setState(state) {
    this.state = state;
    this.onState(state);
  }

  async check() {
    if (this.busy || this.ready || !canSelfUpdate(this.platform, this.execPath)) return;
    this.busy = true;
    try {
      const res = await this.fetch(MANIFEST_URL, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('update check failed: HTTP ' + res.status);
      const asset = pickUpdate(await res.json(), this.version, this.platform, this.arch);
      if (!asset) return;
      this.setState({ status: 'downloading', version: asset.version });
      let file = await download(this.fetch, asset, this.downloadDir);
      if (this.platform === 'linux') file = await stageLinux(file, path.dirname(this.execPath));
      this.ready = { version: asset.version, file };
      this.setState({ status: 'ready', version: asset.version });
    } catch (err) {
      // The next check retries. A failed update must never stop the app.
      this.setState({ status: 'idle' });
      this.onError(err);
    } finally {
      this.busy = false;
    }
  }

  // Synchronous so it can run while the app is quitting. Returns true when
  // an install was carried out or started.
  install({ relaunch = false } = {}) {
    if (!this.ready || this.installed) return false;
    try {
      if (this.platform === 'win32') {
        const args = ['/S', '--updated'];
        if (relaunch) args.push('--force-run');
        const child = spawn(this.ready.file, args, { detached: true, stdio: 'ignore' });
        child.on('error', (err) => this.onError(err));
        child.unref();
      } else {
        swapLinux(this.ready.file, path.dirname(this.execPath));
        if (relaunch) {
          spawn(this.execPath, [], { detached: true, stdio: 'ignore' }).unref();
        }
      }
      this.installed = true;
      return true;
    } catch (err) {
      this.onError(err);
      return false;
    }
  }

  // Leftovers from the previous update.
  cleanUp() {
    if (this.platform !== 'linux' || !canSelfUpdate(this.platform, this.execPath)) return;
    const dir = path.dirname(this.execPath);
    for (const suffix of ['.old', '.new']) {
      fs.rm(dir + suffix, { recursive: true, force: true }, () => {});
    }
  }
}

module.exports = { Updater, isNewer, pickUpdate, canSelfUpdate, MANIFEST_URL, ASSET_PREFIX };
