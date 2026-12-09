// Named save slots + global settings for the mouse habitat.
// Nothing is loaded automatically: on a fresh visit the habitat is empty
// until you pick a save from the menu.

const SAVES_KEY = 'infiniteMice.saves.v2';
const SETTINGS_KEY = 'infiniteMice.settings.v1';

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch (e) {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    return false; // storage full / disabled
  }
}

export function loadSaves() {
  const saves = readJSON(SAVES_KEY, {});
  // Drop anything that isn't a well-formed save.
  for (const name of Object.keys(saves)) {
    const s = saves[name];
    if (!s || !Array.isArray(s.mice) || !s.cage) delete saves[name];
  }
  return saves;
}

export function writeSaves(saves) {
  return writeJSON(SAVES_KEY, saves);
}

export function loadSettings() {
  return Object.assign({ brain: true, thoughts: true, shadows: true, sound: true }, readJSON(SETTINGS_KEY, {}));
}

export function saveSettings(settings) {
  return writeJSON(SETTINGS_KEY, settings);
}

export function formatSaveDate(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'unknown date';
  const diff = Date.now() - d.getTime();
  if (diff < 60e3) return 'just now';
  if (diff < 3600e3) return Math.floor(diff / 60e3) + 'm ago';
  if (diff < 86400e3) return Math.floor(diff / 3600e3) + 'h ago';
  if (diff < 7 * 86400e3) return Math.floor(diff / 86400e3) + 'd ago';
  return d.toLocaleDateString();
}

export function downloadSave(name, data) {
  const safe = String(name).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'habitat';
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'infinite-mice-' + safe + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function readSaveFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        if (!data || !Array.isArray(data.mice) || !data.cage) throw new Error('not a habitat save');
        resolve(data);
      } catch (e) {
        reject(e);
      }
    };
    reader.onerror = () => reject(reader.error || new Error('could not read file'));
    reader.readAsText(file);
  });
}
