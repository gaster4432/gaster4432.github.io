// Run: node --test peek-desktop/test/updater.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Updater, pickUpdate, ASSET_PREFIX, MANIFEST_URL } = require('../src/main/updater');

const asset = { name: 'Peek-Desktop-0.2.0-x64.zip', url: ASSET_PREFIX + 'v/app.zip', sha256: 'a'.repeat(64) };
const manifest = (version, extra) => ({ version, linux: { x64: { ...asset, ...extra } } });

test('only a newer build from the release page is accepted', () => {
  const pick = (m) => pickUpdate(m, '0.1.9', 'linux', 'x64');
  assert.strictEqual(pick(manifest('0.1.10')).version, '0.1.10');
  assert.strictEqual(pick(manifest('0.1.9')), null);
  assert.strictEqual(pick(manifest('0.1.8')), null);
  assert.strictEqual(pick(manifest('0.2.0', { url: 'https://example.com/app.zip' })), null);
  assert.strictEqual(pick(manifest('0.2.0', { sha256: '' })), null);
  assert.strictEqual(pick(manifest('0.2.0', { name: '../x' })), null);
});

function fixture(t, { corrupt = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'peek-update-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const installDir = path.join(root, 'peek-desktop');
  fs.mkdirSync(path.join(installDir, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(installDir, 'peek-desktop'), 'old');
  const next = path.join(root, 'next');
  fs.mkdirSync(next);
  fs.writeFileSync(path.join(next, 'peek-desktop'), 'new');
  const zip = path.join(root, 'next.zip');
  execFileSync('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1][:-4], "zip", sys.argv[2])', zip, next]);
  const bytes = fs.readFileSync(zip);
  const sha256 = corrupt ? 'b'.repeat(64) : crypto.createHash('sha256').update(bytes).digest('hex');
  const errors = [];
  const updater = new Updater({
    version: '0.1.0', platform: 'linux', arch: 'x64',
    execPath: path.join(installDir, 'peek-desktop'),
    downloadDir: path.join(root, 'downloads'),
    fetch: async (url) => (url === MANIFEST_URL
      ? new Response(JSON.stringify(manifest('0.2.0', { sha256 })))
      : new Response(bytes)),
    onError: (err) => errors.push(err.message),
  });
  const installed = () => fs.readFileSync(path.join(installDir, 'peek-desktop'), 'utf8');
  return { updater, installed, errors };
}

test('downloads, stages and swaps the Linux build', { skip: process.platform === 'win32' }, async (t) => {
  const { updater, installed, errors } = fixture(t);
  await updater.check();
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(updater.state.status, 'ready');
  assert.strictEqual(installed(), 'old', 'nothing changes until install');
  assert.ok(updater.install());
  assert.strictEqual(installed(), 'new');
  assert.strictEqual(updater.install(), false, 'installs only once');
});

test('a bad checksum leaves the install alone', { skip: process.platform === 'win32' }, async (t) => {
  const { updater, installed, errors } = fixture(t, { corrupt: true });
  await updater.check();
  assert.match(errors[0], /checksum/);
  assert.strictEqual(updater.install(), false);
  assert.strictEqual(installed(), 'old');
});
