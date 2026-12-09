// Infinite Mice · 3D habitat. Boots the scene, runs the simulation loop and
// wires the hold-to-grow button, dragging, inspector, menu and save slots.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createScene } from './scene3d.js';
import { createCage, CAGE_MIN } from './cage.js';
import { createMouseRenderer } from './mouseMesh.js';
import {
  createAgent, formatSize, sizeLabel, START_LOG2, displaySize,
  updateAgent, wanderTarget, serializeAgent
} from './agent.js';
import { updateBehavior, say } from './behaviors.js';
import { createBrainPool } from './brain.js';
import { createInspector } from './inspector.js';
import { createMenu } from './menu.js';
import { loadSettings, saveSettings } from './store.js';

const MAX_MICE = 800;
const settings = loadSettings();

const canvas = document.getElementById('arena');
const holdBtn = document.getElementById('holdBtn');
const chargeFill = document.getElementById('chargeFill');
const holdReadout = document.getElementById('holdReadout');
const countPill = document.getElementById('countPill');
const biggestPill = document.getElementById('biggestPill');
const emptyHint = document.getElementById('emptyHint');
const thoughtLayer = document.getElementById('thoughtLayer');
const toastEl = document.getElementById('toast');
const liveMsg = document.getElementById('liveMsg');

const sceneApi = createScene(canvas);
const cage = createCage(sceneApi.scene);
const mouseRenderer = createMouseRenderer(sceneApi.scene);
let cageDims = { ...CAGE_MIN };
sceneApi.fitCamera(cageDims.w, cageDims.d);
mouseRenderer.setShadows(settings.shadows !== false);
if (settings.thoughts === false) thoughtLayer.style.display = 'none';

const mice = [];
let selected = null;
let frozen = false;
let soundOn = settings.sound !== false;
let pending = null;
let holding = false;
let holdStart = 0;
let activeHoldId = null;
let drag = null;
let tap = null;

const world = {
  get cageW() { return cageDims.w; },
  get cageD() { return cageDims.d; },
  get propPoints() { return cage.propPoints; },
  get frozen() { return frozen; }
};

// ─── Toast + hints ───
let toastTimer = 0;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2800);
}

function updateHint() {
  emptyHint.classList.toggle('gone', mice.length > 0 || !!pending);
}

function updateStats() {
  countPill.textContent = mice.length + (mice.length === 1 ? ' mouse' : ' mice') + ' in the cage';
  let biggest = 0;
  for (const m of mice) biggest = Math.max(biggest, m.sizeLog2);
  if (pending) biggest = Math.max(biggest, pending.sizeLog2);
  biggestPill.textContent = 'biggest: ' + (biggest > 0 ? formatSize(biggest) : '—');
}

// ─── Audio ───
let actx = null, riseOsc = null, riseGain = null;
function ensureAudio() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    return true;
  } catch (e) { return false; }
}
function startRise() {
  if (!soundOn || !ensureAudio()) return;
  stopRise(true);
  try {
    riseOsc = actx.createOscillator();
    riseGain = actx.createGain();
    riseOsc.type = 'triangle';
    riseOsc.frequency.value = 220;
    riseGain.gain.setValueAtTime(0.0001, actx.currentTime);
    riseGain.gain.exponentialRampToValueAtTime(0.03, actx.currentTime + 0.08);
    riseOsc.connect(riseGain);
    riseGain.connect(actx.destination);
    riseOsc.start();
  } catch (e) { riseOsc = null; }
}
function updateRise(log2) {
  if (!riseOsc || !actx) return;
  try {
    const f = Math.min(2400, Math.max(120, 200 * Math.pow(2, log2 / 6)));
    riseOsc.frequency.setTargetAtTime(f, actx.currentTime, 0.03);
  } catch (e) {}
}
function stopRise(immediate) {
  if (!riseOsc) return;
  try {
    const o = riseOsc, g = riseGain, t = actx.currentTime;
    g.gain.setTargetAtTime(0.0001, t, immediate ? 0.01 : 0.03);
    o.stop(t + 0.16);
  } catch (e) {}
  riseOsc = null;
  riseGain = null;
}
function playPop(log2) {
  if (!soundOn || !ensureAudio()) return;
  try {
    const size = Math.pow(2, log2);
    const f = Math.min(1400, Math.max(60, 700 * Math.pow(0.3 / Math.max(size, 0.05), 0.22)));
    const t = actx.currentTime;
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, f * 0.4), t + 0.12);
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    o.connect(g);
    g.connect(actx.destination);
    o.start(t);
    o.stop(t + 0.18);
  } catch (e) {}
}

// ─── Brain ───
let menu = null;
let inspector = null;
const brain = createBrainPool(() => updateBrainStatus());
brain.setEnabled(settings.brain !== false);

function brainStatusShort() {
  if (brain.status === 'ready') return 'ONNX quadruped policy · ' + brain.instances + ' instances';
  if (brain.status === 'loading') return 'loading ONNX policy…';
  if (brain.status === 'failed') return 'unavailable · procedural gait';
  return brain.status;
}
function updateBrainStatus() {
  if (menu) {
    menu.setBrainStatus(
      brain.status === 'ready'
        ? 'AI model: ONNX quadruped policy loaded (165 KB). Each mouse runs its own instance of the policy.'
        : brain.status === 'failed'
          ? 'AI model: could not load (offline?). Mice fall back to the procedural gait.'
          : 'AI model: loading…'
    );
  }
  if (inspector && inspector.selected) inspector.refresh();
}

// ─── Mouse bookkeeping ───
function addMouse(m) {
  mice.push(m);
  brain.attach(m);
  mouseRenderer.invalidateColors();
  updateHint();
  updateStats();
}

function spawnAgent(opts) {
  if (mice.length >= MAX_MICE) {
    toast('the habitat is full (' + MAX_MICE + ' mice) — clear some first');
    return null;
  }
  const m = createAgent(opts);
  m.renderSize = displaySize(m);
  m.x = Math.max(-cageDims.w / 2 + 0.4, Math.min(cageDims.w / 2 - 0.4, m.x));
  m.z = Math.max(-cageDims.d / 2 + 0.4, Math.min(cageDims.d / 2 - 0.4, m.z));
  wanderTarget(m, cageDims.w, cageDims.d);
  addMouse(m);
  liveMsg.textContent = 'spawned ' + m.name;
  return m;
}

function removeMouse(m) {
  const i = mice.indexOf(m);
  if (i < 0) return;
  mice.splice(i, 1);
  brain.detach(m.id);
  if (selected === m) deselect();
  mouseRenderer.invalidateColors();
  updateHint();
  updateStats();
}

function clearAll(announce = true) {
  for (const m of mice) brain.detach(m.id);
  mice.length = 0;
  pending = null;
  holding = false;
  holdBtn.classList.remove('holding');
  holdReadout.classList.remove('show');
  chargeFill.style.width = '0%';
  deselect();
  mouseRenderer.invalidateColors();
  updateHint();
  updateStats();
  if (announce) toast('every mouse is gone');
}

function deselect() {
  selected = null;
  if (inspector) inspector.deselect();
}

function selectMouse(m) {
  selected = m;
  if (inspector) inspector.select(m);
}

// ─── Hold to grow ───
function spawnPointForHold() {
  return {
    x: (Math.random() - 0.5) * Math.max(0.5, cageDims.w - 2.5),
    z: cageDims.d / 2 - 1.2
  };
}

function startHold() {
  if (pending) return;
  holding = true;
  holdStart = performance.now();
  const p = spawnPointForHold();
  pending = createAgent({ sizeLog2: START_LOG2, x: p.x, z: p.z });
  pending.state = 'held';
  pending.held = true;
  pending.renderSize = displaySize(pending);
  holdBtn.classList.add('holding');
  holdReadout.classList.add('show');
  chargeFill.style.width = '0%';
  mouseRenderer.invalidateColors();
  updateHint();
  startRise();
}

function endHold(commit) {
  if (!pending) return;
  stopRise(false);
  holdBtn.classList.remove('holding');
  holdReadout.classList.remove('show');
  chargeFill.style.width = '0%';
  const m = pending;
  pending = null;
  holding = false;
  activeHoldId = null;
  if (commit) {
    if (mice.length >= MAX_MICE) {
      toast('the habitat is full (' + MAX_MICE + ' mice) — clear some first');
    } else {
      m.held = false;
      m.state = 'wander';
      m.hasTarget = false;
      say(m, 'hello world', 3);
      wanderTarget(m, cageDims.w, cageDims.d);
      playPop(m.sizeLog2);
      addMouse(m);
      updateStats();
    }
  } else {
    mouseRenderer.invalidateColors();
    updateHint();
  }
}

holdBtn.addEventListener('pointerdown', e => {
  if (pending) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  activeHoldId = e.pointerId;
  try { holdBtn.setPointerCapture(e.pointerId); } catch (err) {}
  startHold();
});
holdBtn.addEventListener('pointerup', e => {
  if (activeHoldId !== null && e.pointerId !== activeHoldId) return;
  endHold(true);
});
holdBtn.addEventListener('pointercancel', e => {
  if (activeHoldId !== null && e.pointerId !== activeHoldId) return;
  endHold(true);
});
holdBtn.addEventListener('lostpointercapture', () => endHold(true));
holdBtn.addEventListener('contextmenu', e => e.preventDefault());

window.addEventListener('keydown', e => {
  if (e.code !== 'Space' || e.repeat) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (!document.getElementById('menuOverlay').hidden) return;
  e.preventDefault();
  activeHoldId = 'keyboard';
  startHold();
});
window.addEventListener('keyup', e => {
  if (e.code !== 'Space') return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  e.preventDefault();
  if (activeHoldId === 'keyboard') endHold(true);
});
window.addEventListener('blur', () => endHold(true));

// ─── Picking + dragging on the floor ───
// Picks in screen space, which is far more forgiving than the floor plane
// when the camera looks at the cage at an angle.
function nearestMouse(clientX, clientY) {
  let best = null, bestD = Infinity;
  for (const m of mice) {
    if (m.inHouse) continue;
    const p = sceneApi.project(m.x, Math.min(0.35, m.renderSize * 0.3), m.z);
    if (!p.visible) continue;
    const d = Math.hypot(p.x - clientX, p.y - clientY);
    const radius = Math.max(30, Math.min(420, m.renderSize * 70));
    if (d < radius && d < bestD) { best = m; bestD = d; }
  }
  return best;
}

canvas.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const p = sceneApi.floorPoint(e.clientX, e.clientY);
  if (!p) return;
  const m = nearestMouse(e.clientX, e.clientY);
  if (m) {
    e.stopImmediatePropagation();
    e.preventDefault();
    sceneApi.controls.enabled = false;
    drag = { m, startX: e.clientX, startY: e.clientY, moved: 0, pointerId: e.pointerId };
    m.carried = true;
    m.state = 'carried';
    m.hasTarget = false;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    canvas.style.cursor = 'grabbing';
    selectMouse(m);
  } else {
    tap = { x: e.clientX, y: e.clientY, moved: 0, pointerId: e.pointerId };
  }
}, { capture: true });

window.addEventListener('pointermove', e => {
  if (drag && e.pointerId === drag.pointerId) {
    drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY));
    const p = sceneApi.floorPoint(e.clientX, e.clientY);
    if (p) {
      drag.m.x = p.x;
      drag.m.z = p.z;
      drag.m.renderSize = displaySize(drag.m);
    }
    return;
  }
  if (tap && e.pointerId === tap.pointerId) {
    tap.moved = Math.max(tap.moved, Math.hypot(e.clientX - tap.x, e.clientY - tap.y));
    return;
  }
  if (!drag && !tap) {
    canvas.style.cursor = nearestMouse(e.clientX, e.clientY) ? 'grab' : 'default';
  }
}, { passive: true });

function dropInteraction(m) {
  const pp = cage.propPoints;
  const near = (p, r) => Math.hypot(m.x - p.x, m.z - p.z) < r + m.renderSize * 0.4;
  if (near(pp.bowl, 0.9)) { m.state = 'eat'; m.actionT = 5; m.hasTarget = false; say(m, 'found a snack', 2.5); }
  else if (near(pp.house.door, 0.9) && m.renderSize < 1.4) { m.state = 'sleep'; m.actionT = 10; m.inHouse = true; say(m, 'going in for a nap', 2.5); }
  else if (near(pp.wheel, 1.0)) { m.state = 'wheel'; m.actionT = 6; m.hasTarget = false; say(m, 'let me run', 2.5); }
  else { m.state = 'wander'; wanderTarget(m, cageDims.w, cageDims.d); say(m, 'wheee! put me down', 2); }
}

window.addEventListener('pointerup', e => {
  if (drag && e.pointerId === drag.pointerId) {
    const m = drag.m;
    m.carried = false;
    sceneApi.controls.enabled = true;
    canvas.style.cursor = 'default';
    if (drag.moved < 6) {
      m.state = 'wander';
      wanderTarget(m, cageDims.w, cageDims.d);
      selectMouse(m);
    } else {
      dropInteraction(m);
    }
    drag = null;
    return;
  }
  if (tap && e.pointerId === tap.pointerId) {
    if (tap.moved < 6 && !frozen) {
      const p = sceneApi.floorPoint(e.clientX, e.clientY);
      if (p && mice.length < MAX_MICE) {
        const m = spawnAgent({
          x: p.x, z: p.z,
          sizeLog2: Math.log2(0.22 + Math.random() * 0.1)
        });
        if (m) { say(m, 'hi!', 2); playPop(m.sizeLog2); }
      }
    }
    tap = null;
  }
});

// ─── Inspector ───
inspector = createInspector({
  onRemove: m => removeMouse(m),
  onDuplicate: m => {
    const copy = spawnAgent({
      name: m.name + ' copy',
      paletteIndex: m.paletteIndex,
      personality: { ...m.personality },
      stats: { ...m.stats },
      sizeLog2: m.sizeLog2,
      x: m.x + 0.5,
      z: m.z + 0.5
    });
    if (copy) selectMouse(copy);
  },
  onCall: m => {
    m.state = 'wander';
    m.hasTarget = true;
    m.targetX = 0;
    m.targetZ = 0;
    m.cooldown = 4;
  },
  onChanged: () => {
    mouseRenderer.invalidateColors();
    updateStats();
  },
  brainLine: m => {
    if (!settings.brain || brain.status !== 'ready') return 'procedural gait';
    return 'ONNX policy · instance ' + m.id;
  }
});

// ─── Menu + saves ───
function buildSave(name) {
  return {
    version: 2,
    name,
    savedAt: new Date().toISOString(),
    cage: { ...cageDims },
    settings: { brain: settings.brain !== false },
    mice: mice.map(serializeAgent)
  };
}

function loadSave(data, name) {
  clearAll(false);
  cageDims = cage.setSize(data.cage.w || CAGE_MIN.w, data.cage.d || CAGE_MIN.d);
  sceneApi.fitCamera(cageDims.w, cageDims.d);
  if (data.settings && data.settings.brain != null) {
    settings.brain = !!data.settings.brain;
    brain.setEnabled(settings.brain);
    document.getElementById('setBrain').checked = settings.brain;
  }
  for (const s of data.mice.slice(0, MAX_MICE)) {
    const m = createAgent({
      name: s.name,
      paletteIndex: s.paletteIndex,
      personality: s.personality,
      stats: s.stats,
      sizeLog2: s.sizeLog2,
      x: s.x,
      z: s.z
    });
    m.x = Math.max(-cageDims.w / 2 + 0.4, Math.min(cageDims.w / 2 - 0.4, m.x || 0));
    m.z = Math.max(-cageDims.d / 2 + 0.4, Math.min(cageDims.d / 2 - 0.4, m.z || 0));
    m.renderSize = displaySize(m);
    wanderTarget(m, cageDims.w, cageDims.d);
    addMouse(m);
  }
  mouseRenderer.invalidateColors();
  updateHint();
  updateStats();
  toast('loaded “' + name + '” · ' + mice.length + ' mice');
}

function resetHabitat() {
  clearAll(false);
  cageDims = cage.setSize(CAGE_MIN.w, CAGE_MIN.d);
  sceneApi.fitCamera(cageDims.w, cageDims.d);
  toast('habitat reset');
}

menu = createMenu({
  getSettings: () => settings,
  getCageLabel: () => cageDims.w + ' × ' + cageDims.d,
  getSaveData: name => buildSave(name),
  onLoadSave: (data, name) => loadSave(data, name),
  onExpand: (dw, dd) => {
    cageDims = cage.expand(dw, dd);
    sceneApi.fitCamera(cageDims.w, cageDims.d);
    toast('cage expanded to ' + cageDims.w + ' × ' + cageDims.d);
  },
  onShrink: () => {
    cageDims = cage.setSize(CAGE_MIN.w, CAGE_MIN.d);
    sceneApi.fitCamera(cageDims.w, cageDims.d);
    toast('cage shrunk back to ' + CAGE_MIN.w + ' × ' + CAGE_MIN.d);
  },
  onReset: () => resetHabitat(),
  onSetting: (key, value) => {
    settings[key] = value;
    saveSettings(settings);
    if (key === 'brain') brain.setEnabled(value);
    if (key === 'shadows') mouseRenderer.setShadows(value);
    if (key === 'thoughts') {
      thoughtLayer.style.display = value ? '' : 'none';
      if (!value) for (const d of thoughtPool) d.style.display = 'none';
    }
  },
  toast
});

// ─── The animated GLB used for the selected mouse ───
let spotlight = null;
let spotlightClips = [];
let spotlightMixer = null;
let spotlightAction = null;
let spotlightBaseLen = 0.1;
let spotlightBaseY = 0;
let spotlightReady = false;

new GLTFLoader().load('assets/house-mouse.glb', gltf => {
  const model = gltf.scene;
  model.traverse(o => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; }
  });
  const box = new THREE.Box3().setFromObject(model);
  const s = new THREE.Vector3();
  box.getSize(s);
  spotlightBaseLen = Math.max(s.x, s.z) || 0.1;
  spotlightBaseY = box.min.y;
  spotlight = new THREE.Group();
  spotlight.add(model);
  spotlight.visible = false;
  sceneApi.scene.add(spotlight);
  spotlightClips = gltf.animations || [];
  spotlightMixer = new THREE.AnimationMixer(model);
  spotlightReady = true;
}, undefined, err => console.warn('mouse model unavailable:', err));

function setSpotlightClip(name) {
  if (!spotlightMixer) return;
  const clip = THREE.AnimationClip.findByName(spotlightClips, name);
  if (!clip) return;
  if (spotlightAction && spotlightAction.getClip() === clip) return;
  const next = spotlightMixer.clipAction(clip);
  next.reset().play();
  if (spotlightAction) spotlightAction.crossFadeTo(next, 0.25, false);
  spotlightAction = next;
}

function updateSpotlight(dt) {
  if (!spotlightReady) return;
  if (!selected || selected.inHouse) {
    spotlight.visible = false;
    return;
  }
  const m = selected;
  spotlight.visible = true;
  const sc = Math.max(0.001, m.renderSize / spotlightBaseLen);
  spotlight.position.set(m.x, -spotlightBaseY * sc, m.z);
  spotlight.scale.setScalar(sc);
  spotlight.rotation.y = Math.PI / 2 + m.heading;
  if (m.state === 'eat' || m.state === 'drink' || m.state === 'groom') setSpotlightClip('Sniff');
  else if (m.state === 'wheel' || m.state === 'zoomies') setSpotlightClip('Run');
  else if (m.state === 'sleep') setSpotlightClip('Sit');
  else if (m.moving) setSpotlightClip('Walk');
  else setSpotlightClip('Idle');
  if (spotlightMixer) spotlightMixer.update(dt);
}

// ─── Thought bubbles (DOM labels projected from 3D) ───
const thoughtPool = [];
function updateThoughts(list) {
  if (settings.thoughts === false) return;
  const shown = [];
  const ordered = selected && list.includes(selected) ? [selected, ...list.filter(x => x !== selected)] : list;
  for (const m of ordered) {
    if (!m.thought) continue;
    if (shown.length >= 14) break;
    const p = sceneApi.project(m.x, Math.max(0.5, m.renderSize * 0.5), m.z);
    if (!p.visible) continue;
    shown.push({ m, p });
  }
  while (thoughtPool.length < shown.length) {
    const d = document.createElement('div');
    d.className = 'thought';
    thoughtLayer.appendChild(d);
    thoughtPool.push(d);
  }
  thoughtPool.forEach((d, i) => {
    if (i < shown.length) {
      d.style.display = 'block';
      d.style.left = shown[i].p.x + 'px';
      d.style.top = shown[i].p.y + 'px';
      d.textContent = shown[i].m.thought;
    } else {
      d.style.display = 'none';
    }
  });
}

// ─── Freeze / sound / clear / home ───
const freezeBtn = document.getElementById('freezeBtn');
freezeBtn.addEventListener('click', () => {
  frozen = !frozen;
  freezeBtn.textContent = frozen ? '▶️ Move' : '❄️ Freeze';
  freezeBtn.setAttribute('aria-pressed', frozen ? 'true' : 'false');
});
const soundBtn = document.getElementById('soundBtn');
soundBtn.addEventListener('click', () => {
  soundOn = !soundOn;
  soundBtn.textContent = soundOn ? '🔊' : '🔇';
  soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
  settings.sound = soundOn;
  saveSettings(settings);
  if (!soundOn) stopRise(true);
});
document.getElementById('clearBtn').addEventListener('click', () => clearAll());
document.getElementById('homeBtn').addEventListener('click', () => { location.href = '/'; });

// ─── Simulation loop ───
let last = performance.now();
let uiTimer = 0;
let statsTimer = 0;
let frameCount = 0;
let lastFrameError = null;

// The loop is guarded so one bad frame can never freeze the whole habitat.
function frame(now) {
  frameCount++;
  try {
    tick(now);
  } catch (err) {
    lastFrameError = String(err && err.stack || err);
    console.error('mice frame error:', err);
  }
  requestAnimationFrame(frame);
}

function tick(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  if (pending && holding) {
    const t = (now - holdStart) / 1000;
    pending.sizeLog2 = START_LOG2 + 1.75 * t; // doubles every ~0.57s, no cap
    pending.renderSize = displaySize(pending);
    holdReadout.textContent = formatSize(pending.sizeLog2) + ' · ' + sizeLabel(pending.sizeLog2) + ' — let go to keep it!';
    chargeFill.style.width = Math.min(100, ((pending.sizeLog2 - START_LOG2) / 26) * 100) + '%';
    updateRise(pending.sizeLog2);
    statsTimer += dt;
    if (statsTimer > 0.15) { statsTimer = 0; updateStats(); }
  }

  if (!frozen) {
    for (const m of mice) {
      updateBehavior(m, dt, world, frozen);
      updateAgent(m, dt, world);
    }
    brain.update(mice, dt);
  }

  const renderList = pending ? mice.concat(pending) : mice;
  mouseRenderer.sync(renderList, { selectedId: spotlightReady && selected ? selected.id : null });

  if (cage.wheelSpin) {
    let spin = false;
    for (const m of mice) if (m.usingWheel) { spin = true; break; }
    if (spin) cage.wheelSpin.rotation.z -= dt * 9;
  }

  updateSpotlight(dt);
  updateThoughts(renderList);

  uiTimer += dt;
  if (uiTimer > 0.2) {
    uiTimer = 0;
    if (inspector.selected) inspector.refresh();
  }

  sceneApi.controls.update();
  sceneApi.renderer.render(sceneApi.scene, sceneApi.camera);
}

updateStats();
updateHint();
requestAnimationFrame(frame);

// Debug/test handle (used by the automated checks, harmless in production).
window.__mice = {
  get mice() { return mice; },
  get selected() { return selected; },
  get cage() { return cageDims; },
  get brainStatus() { return brain.status; },
  spawnAgent, removeMouse, clearAll, loadSave, buildSave, selectMouse, deselect,
  world,
  get frames() { return frameCount; },
  get lastError() { return lastFrameError; },
  get spotlightClip() { return spotlightAction ? spotlightAction.getClip().name : null; },
  scene: sceneApi.scene,
  camera: sceneApi.camera,
  renderer: sceneApi.renderer
};
