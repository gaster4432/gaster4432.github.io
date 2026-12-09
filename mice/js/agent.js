// The mouse agent: appearance, personality, stats, movement and gait.

export const PALETTES = [
  { name: 'gray', fur: '#9aa3ab', belly: '#d3d8de', earIn: '#e8a7b8', tail: '#cfa0ab' },
  { name: 'brown', fur: '#a97c50', belly: '#d8bb92', earIn: '#e3a48f', tail: '#bd9271' },
  { name: 'cream', fur: '#e8dcc3', belly: '#fff4e0', earIn: '#efaebc', tail: '#dfc2ae' },
  { name: 'white', fur: '#eef0f2', belly: '#ffffff', earIn: '#f0b3c2', tail: '#e5b7c2' },
  { name: 'black', fur: '#55555f', belly: '#7c7c88', earIn: '#d995a8', tail: '#8a6f78' },
  { name: 'ginger', fur: '#d99a5b', belly: '#f2c38b', earIn: '#eeb09a', tail: '#cf9a71' }
];

const NAMES = [
  'Nibbles', 'Pip', 'Mochi', 'Bean', 'Pepper', 'Waffles', 'Miso', 'Squeak',
  'Cheese Thief', 'Tiny Greg', 'Sir Nibbs', 'Crumbs', 'Pickle', 'Noodle',
  'Biscuit', 'Sprocket', 'Fuzz', 'Gizmo', 'Olive', 'Tater'
];

export const START_LOG2 = Math.log2(0.3); // 0.3 world units long at the instant you press

let nextId = 1;

export function randomName() {
  return NAMES[(Math.random() * NAMES.length) | 0];
}

export function createAgent(overrides = {}) {
  const paletteIndex = overrides.paletteIndex != null
    ? overrides.paletteIndex
    : (Math.random() * PALETTES.length) | 0;
  const m = {
    id: 'm' + (nextId++),
    name: overrides.name || randomName(),
    paletteIndex,
    palette: PALETTES[paletteIndex],
    personality: Object.assign(
      { curiosity: 0.5, energy: 0.5, appetite: 0.5, boldness: 0.5, chaos: 0.5 },
      overrides.personality || {}
    ),
    stats: Object.assign(
      { hunger: 0.8, thirst: 0.8, energy: 0.8, happiness: 0.8 },
      overrides.stats || {}
    ),
    sizeLog2: overrides.sizeLog2 != null ? overrides.sizeLog2 : START_LOG2,
    x: overrides.x || 0,
    z: overrides.z || 0,
    heading: Math.random() * Math.PI * 2,
    targetX: 0,
    targetZ: 0,
    hasTarget: false,
    renderSize: 0.3,
    moving: false,
    state: 'wander',
    stateT: 0,
    actionT: 0,
    cooldown: Math.random() * 2,
    thought: '',
    thoughtT: 0,
    inHouse: false,
    carried: false,
    phase: Math.random() * Math.PI * 2,
    wag: Math.random() * Math.PI * 2,
    legs: new Float32Array(12),
    aiLegs: new Float32Array(12),
    headDip: 0,
    brain: null,
    brainActive: false,
    age: 0,
    bornAt: Date.now()
  };
  m.targetX = m.x;
  m.targetZ = m.z;
  return m;
}

export function setPalette(m, index) {
  m.paletteIndex = index;
  m.palette = PALETTES[index];
}

export function setSize(m, log2) {
  m.sizeLog2 = log2;
}

export function displaySize(m) {
  const px = Math.pow(2, m.sizeLog2);
  return Math.min(Math.max(px, 0.12), 4000);
}

export function formatSize(log2Size) {
  if (!Number.isFinite(log2Size)) return '—';
  const px = Math.pow(2, log2Size);
  if (px < 0.01) return (px * 1000).toFixed(1) + ' mm';
  if (px < 1) return (px * 100).toFixed(0) + ' cm';
  if (px < 1000) return px.toFixed(px < 10 ? 2 : 1) + ' m';
  if (px < 1e6) return (px / 1000).toFixed(1) + ' km wide';
  const e10 = log2Size * Math.log10(2);
  const exp = Math.floor(e10);
  const mantissa = Math.pow(10, e10 - exp);
  return mantissa.toFixed(2) + 'e' + exp + ' m wide';
}

export function sizeLabel(log2Size) {
  const m = Math.pow(2, log2Size);
  if (m < 0.15) return 'dust-speck mouse';
  if (m < 0.45) return 'tiny mouse';
  if (m < 0.9) return 'mouse';
  if (m < 1.8) return 'big mouse';
  if (m < 3.5) return 'HUGE mouse';
  if (m < 8) return 'cage-filling mouse';
  if (m < 20) return 'ABSOLUTE UNIT';
  return 'infinitely big mouse';
}

function lerpAngle(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return a + d * t;
}

export function clampToCage(m, cageW, cageD) {
  const ext = m.renderSize * 0.45;
  const loX = Math.min(-cageW / 2 + ext, cageW / 2 - ext);
  const hiX = Math.max(-cageW / 2 + ext, cageW / 2 - ext);
  const loZ = Math.min(-cageD / 2 + ext, cageD / 2 - ext);
  const hiZ = Math.max(-cageD / 2 + ext, cageD / 2 - ext);
  m.x = Math.max(loX, Math.min(hiX, m.x));
  m.z = Math.max(loZ, Math.min(hiZ, m.z));
}

export function updateNeeds(m, dt) {
  const p = m.personality;
  m.stats.hunger -= dt * 0.0075 * (0.7 + p.appetite * 0.7);
  m.stats.thirst -= dt * 0.0092;
  m.stats.energy -= dt * 0.0045 * (0.8 + p.energy * 0.5);
  const avg = (m.stats.hunger + m.stats.thirst + m.stats.energy) / 3;
  m.stats.happiness += (avg - m.stats.happiness) * dt * 0.06;
  for (const k in m.stats) m.stats[k] = Math.max(0, Math.min(1, m.stats[k]));
  m.age += dt;
}

export function moveToward(m, dt, tx, tz, speed) {
  const dx = tx - m.x;
  const dz = tz - m.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.04) {
    m.moving = false;
    return true;
  }
  const step = Math.min(dist, speed * dt);
  const nx = dx / dist, nz = dz / dist;
  m.x += nx * step;
  m.z += nz * step;
  const desired = Math.atan2(-nz, nx);
  m.heading = lerpAngle(m.heading, desired, Math.min(1, dt * 7));
  m.moving = true;
  return step >= dist;
}

export function walkSpeed(m) {
  return 0.42 + 0.55 * Math.sqrt(Math.max(0.05, Math.min(m.renderSize, 8)));
}

export function wanderTarget(m, cageW, cageD) {
  const margin = Math.min(cageW, cageD) * 0.12 + m.renderSize * 0.5;
  m.targetX = (Math.random() - 0.5) * Math.max(0.2, cageW - margin * 2);
  m.targetZ = (Math.random() - 0.5) * Math.max(0.2, cageD - margin * 2);
  m.hasTarget = true;
}

const clamp1 = v => Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0));

// The walk cycle always runs. When the ONNX brain is active it *modulates*
// the cycle (extra swing/lift/knee per leg) instead of replacing it, so the
// mice keep walking even if the policy outputs settle to a constant pose.
export function updateGait(m, dt, frozen) {
  const stride = m.moving && !frozen ? 1 : 0;
  if (stride) {
    m.phase += dt * (7 + 5 / Math.max(0.2, m.renderSize));
  }
  for (let k = 0; k < 4; k++) {
    const off = (k === 0 || k === 3) ? 0 : Math.PI; // trot: diagonal pairs
    const ph = m.phase + off;
    let swing = Math.sin(ph) * 0.5 * stride;
    let spread = 0;
    let knee = Math.max(0, Math.sin(ph + 1.1)) * 0.45 * stride;
    if (m.brainActive) {
      swing = swing * 0.74 + clamp1(m.aiLegs[k * 3]) * 0.3;
      spread = clamp1(m.aiLegs[k * 3 + 1]) * 0.22;
      knee = knee * 0.74 + clamp1(m.aiLegs[k * 3 + 2]) * 0.26;
    }
    m.legs[k * 3] += (swing - m.legs[k * 3]) * Math.min(1, dt * 14);
    m.legs[k * 3 + 1] += (spread - m.legs[k * 3 + 1]) * Math.min(1, dt * 10);
    m.legs[k * 3 + 2] += (knee - m.legs[k * 3 + 2]) * Math.min(1, dt * 14);
  }
  m.wag += dt * (2 + stride * 4);
}

export function updateAgent(m, dt, world) {
  if (m.carried) {
    m.moving = false;
  } else {
    updateNeeds(m, dt);
  }
  m.renderSize = displaySize(m);
  // Locomotion lives here and only here, so `moving` is always accurate
  // and no state gets moved twice in one frame.
  m.moving = false;
  if (!m.carried && !m.inHouse && m.hasTarget) {
    const s = m.state;
    if (s === 'wander' || s === 'zoomies' || s === 'goEat' || s === 'goDrink' || s === 'goHouse' || s === 'goWheel') {
      const mul = s === 'zoomies' ? 2.4 : (s === 'wander' ? 1 : 1.15);
      moveToward(m, dt, m.targetX, m.targetZ, walkSpeed(m) * mul);
    }
  }
  updateGait(m, dt, world.frozen);
  clampToCage(m, world.cageW, world.cageD);
  m.headDip += (((m.state === 'eat' || m.state === 'drink') ? 0.9 : (m.state === 'sleep' ? 0.5 : 0)) - m.headDip) * Math.min(1, dt * 5);
  if (m.thoughtT > 0) {
    m.thoughtT -= dt;
    if (m.thoughtT <= 0) m.thought = '';
  }
}

export function serializeAgent(m) {
  return {
    name: m.name,
    paletteIndex: m.paletteIndex,
    personality: { ...m.personality },
    stats: {
      hunger: Math.round(m.stats.hunger * 1000) / 1000,
      thirst: Math.round(m.stats.thirst * 1000) / 1000,
      energy: Math.round(m.stats.energy * 1000) / 1000,
      happiness: Math.round(m.stats.happiness * 1000) / 1000
    },
    sizeLog2: m.sizeLog2,
    x: m.x,
    z: m.z
  };
}
