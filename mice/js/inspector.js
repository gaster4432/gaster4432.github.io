// The selected-mouse panel: stats, fur color, personality and actions.

import { PALETTES, setPalette, formatSize, sizeLabel } from './agent.js';
import { petMouse, feedMouse, say } from './behaviors.js';

const STATE_LABELS = {
  wander: 'wandering around',
  goEat: 'heading to the food bowl',
  eat: 'eating',
  goDrink: 'heading to the water bottle',
  drink: 'drinking',
  goHouse: 'heading into the house',
  sleep: 'napping inside the house',
  goWheel: 'heading to the wheel',
  wheel: 'running on the wheel',
  zoomies: 'having zoomies',
  groom: 'grooming',
  held: 'being grown right now',
  carried: 'being carried'
};

export function createInspector({ onRemove, onDuplicate, onCall, onChanged, brainLine }) {
  const el = document.getElementById('inspector');
  const nameEl = document.getElementById('inspName');
  const sizeEl = document.getElementById('inspSize');
  const stateEl = document.getElementById('inspState');
  const thoughtEl = document.getElementById('inspThought');
  const brainEl = document.getElementById('brainStatus');
  const swatchWrap = document.getElementById('swatches');
  const bars = {
    hunger: [document.getElementById('barHunger'), document.getElementById('valHunger')],
    thirst: [document.getElementById('barThirst'), document.getElementById('valThirst')],
    energy: [document.getElementById('barEnergy'), document.getElementById('valEnergy')],
    happiness: [document.getElementById('barHappy'), document.getElementById('valHappy')]
  };
  const sliders = {
    curiosity: document.getElementById('perCuriosity'),
    energy: document.getElementById('perEnergy'),
    appetite: document.getElementById('perAppetite'),
    boldness: document.getElementById('perBoldness'),
    chaos: document.getElementById('perChaos')
  };

  let current = null;

  function renderSwatches() {
    swatchWrap.innerHTML = '';
    PALETTES.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (current && current.paletteIndex === i ? ' active' : '');
      b.title = p.name;
      b.style.background = `linear-gradient(135deg, ${p.fur} 55%, ${p.belly} 55%)`;
      b.setAttribute('aria-label', p.name + ' fur');
      b.addEventListener('click', () => {
        if (!current) return;
        setPalette(current, i);
        renderSwatches();
        if (onChanged) onChanged();
      });
      swatchWrap.appendChild(b);
    });
  }

  function select(m) {
    current = m;
    el.hidden = false;
    nameEl.value = m.name;
    for (const k in sliders) sliders[k].value = String(m.personality[k]);
    renderSwatches();
    refresh();
  }

  function deselect() {
    current = null;
    el.hidden = true;
  }

  function setBar(key, value) {
    const [bar, label] = bars[key];
    bar.style.width = Math.round(value * 100) + '%';
    label.textContent = Math.round(value * 100);
  }

  function refresh() {
    if (!current) return;
    sizeEl.textContent = formatSize(current.sizeLog2) + ' · ' + sizeLabel(current.sizeLog2);
    setBar('hunger', current.stats.hunger);
    setBar('thirst', current.stats.thirst);
    setBar('energy', current.stats.energy);
    setBar('happiness', current.stats.happiness);
    stateEl.textContent = STATE_LABELS[current.state] || current.state;
    thoughtEl.textContent = current.thought ? '“' + current.thought + '”' : '';
    brainEl.textContent = brainLine ? brainLine(current) : '';
    if (document.activeElement !== nameEl) nameEl.value = current.name;
  }

  nameEl.addEventListener('input', () => {
    if (!current) return;
    current.name = nameEl.value.slice(0, 28) || 'mouse';
    if (onChanged) onChanged();
  });

  for (const key in sliders) {
    sliders[key].addEventListener('input', () => {
      if (!current) return;
      current.personality[key] = parseFloat(sliders[key].value);
    });
  }

  document.getElementById('inspClose').addEventListener('click', () => {
    deselect();
    if (onChanged) onChanged();
  });
  document.getElementById('actPet').addEventListener('click', () => { if (current) { petMouse(current); refresh(); } });
  document.getElementById('actFeed').addEventListener('click', () => { if (current) { feedMouse(current); refresh(); } });
  document.getElementById('actCall').addEventListener('click', () => {
    if (!current) return;
    say(current, 'coming!', 3);
    if (onCall) onCall(current);
  });
  document.getElementById('actDuplicate').addEventListener('click', () => {
    if (current && onDuplicate) onDuplicate(current);
  });
  document.getElementById('actRemove').addEventListener('click', () => {
    if (current && onRemove) onRemove(current);
  });

  return {
    select,
    deselect,
    refresh,
    get selected() { return current; }
  };
}
