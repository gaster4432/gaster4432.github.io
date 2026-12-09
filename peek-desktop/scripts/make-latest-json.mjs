#!/usr/bin/env node
// Regenerates latest.json and the two text manifests the shell installers
// read. Run after `npm run dist`, then commit the manifest files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const distDir = path.join(root, 'dist');
const tag = `peek-desktop-v${pkg.version}`;
const releaseBase = `https://github.com/gaster4432/gaster4432.github.io/releases/download/${tag}`;

function listDist() {
  try { return fs.readdirSync(distDir); } catch { return []; }
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function assetFor(name) {
  const file = path.join(distDir, name);
  return {
    name,
    url: `${releaseBase}/${encodeURIComponent(name)}`,
    sha256: sha256(file),
  };
}

function pick(pattern) {
  const name = listDist().find(n => pattern.test(n));
  return name ? assetFor(name) : null;
}

const windows = pick(/^Peek-Desktop-Setup\.exe$/i);
const linux = pick(/^Peek-Desktop-.*\.zip$/i);

const manifest = {
  version: pkg.version,
  tag,
  published: !!(windows || linux),
  windows: { x64: windows },
  linux: { x64: linux },
};

function textManifest(asset) {
  return [
    `version=${pkg.version}`,
    `file=${asset?.name ?? ''}`,
    `url=${asset?.url ?? ''}`,
    `sha256=${asset?.sha256 ?? ''}`,
    '',
  ].join('\n');
}

fs.writeFileSync(path.join(root, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'latest-windows.txt'), textManifest(windows));
fs.writeFileSync(path.join(root, 'latest-linux.txt'), textManifest(linux));

console.log(`Peek Desktop ${pkg.version}: ${windows ? 'windows ok' : 'no windows build'}, ${linux ? 'linux ok' : 'no linux build'}`);
if (!windows && !linux) console.log('No artifacts in dist/ - manifests say "not published yet".');
