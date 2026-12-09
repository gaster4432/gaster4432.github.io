// Habitat menu: named save slots, cage expansion, settings and credits.

import { loadSaves, writeSaves, formatSaveDate, downloadSave, readSaveFile } from './store.js';

export function createMenu(handlers) {
  const overlay = document.getElementById('menuOverlay');
  const openBtn = document.getElementById('menuBtn');
  const closeBtn = document.getElementById('menuClose');
  const saveName = document.getElementById('saveName');
  const saveBtn = document.getElementById('saveBtn');
  const saveList = document.getElementById('saveList');
  const cageLabel = document.getElementById('cageSizeLabel');
  const brainStatus = document.getElementById('brainLoadStatus');
  const settings = handlers.getSettings ? handlers.getSettings() : {};

  let lastFocus = null;

  function open() {
    lastFocus = document.activeElement;
    overlay.hidden = false;
    openBtn.setAttribute('aria-expanded', 'true');
    renderSaves();
    updateCageLabel();
    const first = overlay.querySelector('.tab.active');
    if (first) first.focus();
  }

  function close() {
    overlay.hidden = true;
    openBtn.setAttribute('aria-expanded', 'false');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function updateCageLabel() {
    cageLabel.textContent = handlers.getCageLabel();
  }

  function renderSaves() {
    const saves = loadSaves();
    const names = Object.keys(saves).sort((a, b) => String(saves[b].savedAt || '').localeCompare(String(saves[a].savedAt || '')));
    saveList.innerHTML = '';
    if (!names.length) {
      const p = document.createElement('div');
      p.className = 'save-empty';
      p.textContent = 'No saves yet. Name your habitat above and hit Save.';
      saveList.appendChild(p);
      return;
    }
    for (const name of names) {
      const data = saves[name];
      const item = document.createElement('div');
      item.className = 'save-item';
      const meta = document.createElement('div');
      meta.className = 'save-meta';
      const title = document.createElement('div');
      title.className = 'save-title';
      title.textContent = name;
      const sub = document.createElement('div');
      sub.className = 'save-sub';
      sub.textContent = `${formatSaveDate(data.savedAt)} · ${data.mice.length} mouse${data.mice.length === 1 ? '' : 's'} · cage ${data.cage.w} × ${data.cage.d}`;
      meta.append(title, sub);
      const load = document.createElement('button');
      load.className = 'mini-btn';
      load.textContent = 'Load';
      load.addEventListener('click', () => {
        handlers.onLoadSave(data, name);
        close();
      });
      const del = document.createElement('button');
      del.className = 'mini-btn danger';
      del.textContent = 'Delete';
      del.addEventListener('click', () => {
        const all = loadSaves();
        delete all[name];
        writeSaves(all);
        renderSaves();
        handlers.toast('deleted “' + name + '”');
      });
      item.append(meta, load, del);
      saveList.appendChild(item);
    }
  }

  saveBtn.addEventListener('click', () => {
    const name = saveName.value.trim();
    if (!name) {
      saveName.focus();
      handlers.toast('name your save first');
      return;
    }
    const data = handlers.getSaveData(name);
    const saves = loadSaves();
    const overwriting = !!saves[name];
    saves[name] = data;
    if (!writeSaves(saves)) {
      handlers.toast('could not save (browser storage full?)');
      return;
    }
    saveName.value = '';
    renderSaves();
    handlers.toast(overwriting ? 'overwrote “' + name + '”' : 'saved as “' + name + '”');
  });

  saveName.addEventListener('keydown', e => {
    if (e.key === 'Enter') saveBtn.click();
  });

  document.getElementById('exportBtn').addEventListener('click', () => {
    const name = saveName.value.trim() || 'habitat';
    downloadSave(name, handlers.getSaveData(name));
    handlers.toast('exported “' + name + '” as a file');
  });

  document.getElementById('importFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = await readSaveFile(file);
      const name = (data.name || file.name.replace(/\.json$/i, '') || 'imported').slice(0, 40);
      const saves = loadSaves();
      saves[name] = Object.assign({}, data, { name, savedAt: data.savedAt || new Date().toISOString() });
      writeSaves(saves);
      renderSaves();
      handlers.toast('imported “' + name + '”');
    } catch (err) {
      handlers.toast('that file is not a habitat save');
    }
  });

  document.getElementById('expandW').addEventListener('click', () => { handlers.onExpand(2, 0); updateCageLabel(); });
  document.getElementById('expandD').addEventListener('click', () => { handlers.onExpand(0, 2); updateCageLabel(); });
  document.getElementById('shrinkBtn').addEventListener('click', () => { handlers.onShrink(); updateCageLabel(); });
  document.getElementById('resetHabitat').addEventListener('click', () => {
    handlers.onReset();
    updateCageLabel();
    close();
  });

  const settingInputs = {
    brain: document.getElementById('setBrain'),
    thoughts: document.getElementById('setThoughts'),
    shadows: document.getElementById('setShadows')
  };
  for (const key in settingInputs) {
    if (settings[key] != null) settingInputs[key].checked = !!settings[key];
    settingInputs[key].addEventListener('change', () => handlers.onSetting(key, settingInputs[key].checked));
  }

  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => {
        t.classList.toggle('active', t === tab);
        t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
      });
      document.querySelectorAll('.tab-panel').forEach(p => {
        p.classList.toggle('active', p.id === 'panel-' + tab.dataset.tab);
      });
    });
  });

  openBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(); });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !overlay.hidden) close();
  });

  return {
    open,
    close,
    renderSaves,
    setBrainStatus(text) { brainStatus.textContent = text; }
  };
}
