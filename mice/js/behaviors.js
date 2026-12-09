// The mice's "AI-ish" brain: a utility-scored state machine driven by needs,
// personality and the toys in the habitat. No LLM, no network: each mouse
// scores what it wants to do and acts on it.

import { wanderTarget } from './agent.js';

const WANDER_THOUGHTS = ['exploring', 'sniff sniff', 'just vibing', 'checking the bedding', 'looking for crumbs'];
const ZOOM_THOUGHTS = ['ZOOMIES', 'gotta go fast', 'wheeeee', 'parkour!!'];

export function say(m, text, secs = 3.5) {
  m.thought = text;
  m.thoughtT = secs;
}

function think(m) {
  if (m.state === 'wander') say(m, WANDER_THOUGHTS[(Math.random() * WANDER_THOUGHTS.length) | 0], 2.5);
  else if (m.state === 'zoomies') say(m, ZOOM_THOUGHTS[(Math.random() * ZOOM_THOUGHTS.length) | 0], 2.5);
}

function goTo(m, x, z) {
  m.targetX = x;
  m.targetZ = z;
  m.hasTarget = true;
}

function arrived(m) {
  return Math.hypot(m.targetX - m.x, m.targetZ - m.z) < 0.12;
}

function choose(m, world) {
  const s = m.stats, p = m.personality;
  const options = [];
  if (m.renderSize < 1.4) {
    if (s.hunger < 0.45) options.push(['goEat', (0.45 - s.hunger) * (1 + p.appetite) * 2]);
    if (s.thirst < 0.45) options.push(['goDrink', (0.45 - s.thirst) * 2.2]);
    if (s.energy < 0.35) options.push(['goHouse', (0.35 - s.energy) * 2.6]);
  }
  if (s.energy > 0.45 && s.happiness < 0.88 && m.renderSize < 2.5) {
    options.push(['goWheel', (1 - s.happiness) * 1.1 + p.energy * 0.7]);
  }
  if (p.chaos > 0.6) options.push(['zoomies', (p.chaos - 0.6) * 1.3]);
  options.push(['wander', 0.32 + p.curiosity * 0.4]);
  options.push(['groom', 0.14 + (1 - p.chaos) * 0.2]);

  let total = 0;
  for (const o of options) total += o[1];
  let r = Math.random() * total;
  for (const o of options) {
    r -= o[1];
    if (r <= 0) return o[0];
  }
  return 'wander';
}

function enter(m, state, world) {
  m.state = state;
  m.stateT = 0;
  m.actionT = 0;
  m.hasTarget = false;
  m.usingWheel = false;
  const pp = world.propPoints;

  if (state === 'goEat') {
    goTo(m, pp.bowl.x - 0.55, pp.bowl.z);
    say(m, 'hungry… heading to the bowl', 4);
  } else if (state === 'goDrink') {
    goTo(m, pp.bottle.x + 0.35, pp.bottle.z + 0.25);
    say(m, 'thirsty… water bottle time', 4);
  } else if (state === 'goHouse') {
    goTo(m, pp.house.door.x, pp.house.door.z);
    say(m, 'sleepy… house time', 4);
  } else if (state === 'goWheel') {
    goTo(m, pp.wheel.x, pp.wheel.z + 0.65);
    say(m, 'the wheel calls me', 4);
  } else if (state === 'zoomies') {
    m.actionT = 3.5;
    say(m, ZOOM_THOUGHTS[0], 3);
    wanderTarget(m, world.cageW, world.cageD);
  } else if (state === 'groom') {
    m.actionT = 1.6 + Math.random() * 1.4;
    say(m, 'cleaning my whiskers', 2.5);
  } else {
    m.state = 'wander';
    wanderTarget(m, world.cageW, world.cageD);
    think(m);
  }
}

export function updateBehavior(m, dt, world, frozen) {
  m.stateT += dt;
  m.cooldown -= dt;
  if (m.cooldown < 0) m.cooldown = 0;

  if (m.carried) return;

  switch (m.state) {
    case 'wander': {
      if (!m.hasTarget || arrived(m)) {
        if (m.cooldown <= 0 && Math.random() < dt * 0.55) {
          m.cooldown = 2.5 + Math.random() * 3;
          enter(m, choose(m, world), world);
        } else {
          wanderTarget(m, world.cageW, world.cageD);
          if (Math.random() < dt * 0.4) think(m);
        }
      }
      break;
    }
    case 'goEat':
      if (arrived(m)) { m.state = 'eat'; m.actionT = 6 + Math.random() * 5; m.hasTarget = false; say(m, 'nom nom nom', 4); }
      break;
    case 'eat':
      m.stats.hunger = Math.min(1, m.stats.hunger + dt * 0.1);
      m.stats.happiness = Math.min(1, m.stats.happiness + dt * 0.02);
      m.actionT -= dt;
      if (m.actionT <= 0) { m.state = 'wander'; m.cooldown = 5 + Math.random() * 5; wanderTarget(m, world.cageW, world.cageD); say(m, 'that hit the spot', 2.5); }
      break;
    case 'goDrink':
      if (arrived(m)) { m.state = 'drink'; m.actionT = 3.5 + Math.random() * 2; m.hasTarget = false; say(m, 'glug glug', 3); }
      break;
    case 'drink':
      m.stats.thirst = Math.min(1, m.stats.thirst + dt * 0.16);
      m.actionT -= dt;
      if (m.actionT <= 0) { m.state = 'wander'; m.cooldown = 4 + Math.random() * 4; wanderTarget(m, world.cageW, world.cageD); }
      break;
    case 'goHouse':
      if (arrived(m)) {
        m.state = 'sleep';
        m.actionT = 12 + Math.random() * 12;
        m.hasTarget = false;
        m.inHouse = true;
        say(m, 'napping in the house 💤', 3);
      }
      break;
    case 'sleep':
      m.stats.energy = Math.min(1, m.stats.energy + dt * 0.11);
      m.stats.happiness = Math.min(1, m.stats.happiness + dt * 0.015);
      m.actionT -= dt;
      if (m.actionT <= 0) {
        m.inHouse = false;
        m.x = world.propPoints.house.door.x;
        m.z = world.propPoints.house.door.z;
        m.state = 'wander';
        m.cooldown = 4 + Math.random() * 4;
        wanderTarget(m, world.cageW, world.cageD);
        say(m, 'nap acquired. ready to nibble', 2.5);
      }
      break;
    case 'goWheel':
      if (arrived(m)) { m.state = 'wheel'; m.actionT = 6 + Math.random() * 5; m.hasTarget = false; say(m, 'wheee!', 3); }
      break;
    case 'wheel':
      m.usingWheel = true;
      m.stats.energy = Math.max(0, m.stats.energy - dt * 0.035);
      m.stats.happiness = Math.min(1, m.stats.happiness + dt * 0.06);
      m.actionT -= dt;
      if (m.actionT <= 0) { m.usingWheel = false; m.state = 'wander'; m.cooldown = 4 + Math.random() * 4; wanderTarget(m, world.cageW, world.cageD); }
      break;
    case 'zoomies':
      m.actionT -= dt;
      if (!m.hasTarget || arrived(m)) wanderTarget(m, world.cageW, world.cageD);
      if (m.actionT <= 0) { m.state = 'wander'; m.cooldown = 5 + Math.random() * 4; wanderTarget(m, world.cageW, world.cageD); }
      break;
    case 'groom':
      m.actionT -= dt;
      if (m.actionT <= 0) { m.state = 'wander'; m.cooldown = 2 + Math.random() * 2; wanderTarget(m, world.cageW, world.cageD); }
      break;
    default:
      m.state = 'wander';
  }

  // Movement itself is handled by updateAgent(), which knows every state.
}

export function petMouse(m) {
  m.stats.happiness = Math.min(1, m.stats.happiness + 0.22);
  m.stats.energy = Math.min(1, m.stats.energy + 0.03);
  say(m, 'that’s the spot', 3);
  m.wag += Math.PI;
}

export function feedMouse(m) {
  m.stats.hunger = Math.min(1, m.stats.hunger + 0.35);
  m.stats.thirst = Math.max(0, m.stats.thirst - 0.05);
  say(m, 'a snack! thank you', 3);
}
