// The experimental "gait brain": a real pre-trained quadruped locomotion
// policy (Unitree Go1, 48 observation inputs → 12 joint actions) exported to
// ONNX, 165 KB. Each mouse owns an independent instance state (observations,
// previous action, joints); all instances are batched through one ONNX
// session so the policy can drive every mouse at once.

import * as ort from 'onnxruntime-web';

const OBS = 48;
const ACT = 12;
const STEP = 0.1;      // run the policy 10x per second
const MAX_BATCH = 160;

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';

export function createBrainPool(onStatus) {
  let session = null;
  let status = 'loading';
  let enabled = true;
  let accumulator = 0;
  let running = false;
  const byId = new Map();

  function setStatus(s) {
    status = s;
    if (onStatus) onStatus(s);
  }

  async function load() {
    try {
      const url = new URL('../assets/go1_flat.onnx', import.meta.url).href;
      session = await ort.InferenceSession.create(url, { executionProviders: ['wasm'] });
      // Validate the graph with a zeroed observation before trusting it.
      const warm = await session.run({ obs: new ort.Tensor('float32', new Float32Array(OBS), [1, OBS]) });
      const out = warm.actions || Object.values(warm)[0];
      if (!out || out.data.length !== ACT) throw new Error('unexpected policy output');
      setStatus('ready');
    } catch (e) {
      console.warn('Gait brain unavailable, using procedural gait:', e);
      session = null;
      setStatus('failed');
    }
  }

  function attach(m) {
    byId.set(m.id, {
      obs: new Float32Array(OBS),
      prev: new Float32Array(ACT),
      lastJoints: new Float32Array(ACT),
      cmdFwd: 0,
      cmdTurn: 0
    });
    m.brain = byId.get(m.id);
  }

  function detach(id) {
    byId.delete(id);
  }

  function setEnabled(on) {
    enabled = !!on;
  }

  function fillObs(m, inst) {
    const o = inst.obs;
    const fwd = m.moving ? 0.7 : 0;
    const turn = m.turnRate || 0;
    o[0] = fwd * 2; o[1] = 0; o[2] = 0;            // base linear velocity
    o[3] = 0; o[4] = 0; o[5] = turn * 0.25;         // base angular velocity
    o[6] = 0; o[7] = -1; o[8] = 0;                  // projected gravity (flat floor)
    o[9] = inst.cmdFwd * 2; o[10] = 0; o[11] = inst.cmdTurn * 0.25; // commands
    for (let k = 0; k < 12; k++) {
      o[12 + k] = Math.max(-2, Math.min(2, m.legs[k]));             // joint pos
      o[24 + k] = Math.max(-4, Math.min(4, (m.legs[k] - inst.lastJoints[k]) * 8)); // joint vel
      o[36 + k] = Math.max(-2, Math.min(2, inst.prev[k]));          // previous action
    }
  }

  function commandFor(m, inst) {
    if (m.carried || m.inHouse) { inst.cmdFwd = 0; inst.cmdTurn = 0; return; }
    if (m.state === 'wheel') { inst.cmdFwd = 1.0; inst.cmdTurn = 0.15; return; }
    if (m.state === 'eat' || m.state === 'drink' || m.state === 'sleep' || m.state === 'groom') {
      inst.cmdFwd = 0; inst.cmdTurn = 0; return;
    }
    if (m.moving) {
      inst.cmdFwd = 0.55;
      inst.cmdTurn = Math.sin(m.phase * 0.31) * 0.2;
    } else {
      inst.cmdFwd = 0;
      inst.cmdTurn = 0;
    }
  }

  async function runBatch(batch, dt) {
    running = true;
    try {
      const data = new Float32Array(batch.length * OBS);
      for (let i = 0; i < batch.length; i++) {
        const { m, inst } = batch[i];
        commandFor(m, inst);
        fillObs(m, inst);
        data.set(inst.obs, i * OBS);
      }
      const tensor = new ort.Tensor('float32', data, [batch.length, OBS]);
      const results = await session.run({ obs: tensor });
      const out = results.actions || Object.values(results)[0];
      if (!out) return;
      const actions = out.data;
      for (let i = 0; i < batch.length; i++) {
        const { m, inst } = batch[i];
        const t = Math.min(1, dt * 9);
        for (let k = 0; k < 12; k++) {
          const a = actions[i * ACT + k];
          const target = Math.max(-1.15, Math.min(1.15, (Number.isFinite(a) ? a : 0) * 0.4));
          // The policy writes its own joint layer; the procedural walk cycle
          // in agent.js blends it into the visible gait.
          m.aiLegs[k] += (target - m.aiLegs[k]) * t;
          inst.prev[k] = target;
          inst.lastJoints[k] = m.legs[k];
        }
      }
    } catch (e) {
      console.warn('Gait brain inference failed:', e);
      setStatus('failed');
      session = null;
    } finally {
      running = false;
    }
  }

  function update(mice, dt) {
    const available = enabled && session && status === 'ready';
    for (const m of mice) {
      if (!m.brain) attach(m);
      m.brainActive = !!(available && !m.carried && !m.inHouse && !m.held);
    }
    if (!available || running) return;
    accumulator += dt;
    if (accumulator < STEP) return;
    const batchDt = accumulator;
    accumulator = 0;
    const batch = [];
    for (const m of mice) {
      if (m.brainActive && m.brain && batch.length < MAX_BATCH) batch.push({ m, inst: m.brain });
    }
    if (batch.length) runBatch(batch, batchDt);
  }

  load();

  return {
    update,
    attach,
    detach,
    setEnabled,
    get enabled() { return enabled; },
    get status() { return status; },
    get instances() { return byId.size; }
  };
}
