'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const DEFAULTS = Object.freeze({
  signalServer: 'https://peek-signal.duckdns.org:6513',
  shareAudio: false,
  lowBandwidth: true, // screen content is mostly static; cap it by default
  autoAllowControl: false, // never default to true; consent is per session
});

let cache = null;

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    cache = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

function saveSettings(patch) {
  cache = { ...loadSettings(), ...(patch || {}) };
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(cache, null, 2));
  } catch (err) {
    console.error('[settings] could not save:', err.message);
  }
  return cache;
}

module.exports = { DEFAULTS, loadSettings, saveSettings };
