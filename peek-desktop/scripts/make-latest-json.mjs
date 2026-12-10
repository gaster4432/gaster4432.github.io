#!/usr/bin/env node
// Regenerates latest.json and the two text manifests the shell installers
// read. Run after `npm run dist`, then commit the manifest files.
//
//   node scripts/make-latest-json.mjs                  hash local dist/ artifacts
//   node scripts/make-latest-json.mjs --from-release   use GitHub's asset digests
//
// --from-release needs the `gh` CLI logged in, and is the right choice when
// the assets are already on a release and you do not want to download them.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const distDir = path.join(root, 'dist');
const fromRelease = process.argv.includes('--from-release');

// The release workflow builds a version that is not committed back to
// package.json, so it passes --version explicitly.
const versionFlag = process.argv.indexOf('--version');
const version = versionFlag > -1 && process.argv[versionFlag + 1]
  ? process.argv[versionFlag + 1]
  : pkg.version;
const tag = `peek-desktop-v${version}`;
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

function releaseAssets() {
  const gh = process.platform === 'win32' ? 'gh.exe' : 'gh';
  let raw;
  try {
    raw = execFileSync(gh, ['release', 'view', tag, '--json', 'assets'], { encoding: 'utf8' });
  } catch (err) {
    console.error(`Could not read release ${tag} with gh: ${err.message}`);
    console.error('Is the release published and is gh logged in?');
    process.exit(1);
  }
  return JSON.parse(raw).assets.map(a => ({
    name: a.name,
    url: a.url,
    sha256: String(a.digest || '').replace(/^sha256:/, ''),
  }));
}

const online = fromRelease ? releaseAssets() : null;

function pick(pattern) {
  if (online) {
    const found = online.find(a => pattern.test(a.name));
    if (!found) return null;
    if (!found.sha256) {
      console.error(`Release asset ${found.name} has no sha256 digest; GitHub did not report one.`);
      process.exit(1);
    }
    return { name: found.name, url: found.url, sha256: found.sha256 };
  }
  const name = listDist().find(n => pattern.test(n));
  return name ? assetFor(name) : null;
}

const windows = pick(/^Peek-Desktop-Setup\.exe$/i);
const linux = pick(/^Peek-Desktop-.*\.zip$/i);

const manifest = {
  version,
  tag,
  published: !!(windows || linux),
  windows: { x64: windows },
  linux: { x64: linux },
};

function textManifest(asset) {
  return [
    `version=${version}`,
    `file=${asset?.name ?? ''}`,
    `url=${asset?.url ?? ''}`,
    `sha256=${asset?.sha256 ?? ''}`,
    '',
  ].join('\n');
}

fs.writeFileSync(path.join(root, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'latest-windows.txt'), textManifest(windows));
fs.writeFileSync(path.join(root, 'latest-linux.txt'), textManifest(linux));

console.log(`Peek Desktop ${version}: ${windows ? 'windows ok' : 'no windows build'}, ${linux ? 'linux ok' : 'no linux build'}`);
if (!windows && !linux) console.log('No artifacts found - manifests say "not published yet".');
