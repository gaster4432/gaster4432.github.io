// Renders every mouse as one set of InstancedMeshes: ~20 instances per mouse
// across 14 draw calls total, so the habitat scales to hundreds of mice.
// Each mouse's 12 leg joints are read from m.legs, which the procedural gait
// or the ONNX brain fills in.

import * as THREE from 'three';

const MAX_MICE = 800;

const GEO = {
  sphere: new THREE.SphereGeometry(1, 12, 9),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 8),
  cone: new THREE.ConeGeometry(1, 1, 8),
  circle: new THREE.CircleGeometry(1, 18)
};

const matBody = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
const matEye = new THREE.MeshStandardMaterial({ color: 0x1b1d24, roughness: 0.35 });
const matNose = new THREE.MeshStandardMaterial({ color: 0xe98ba3, roughness: 0.6 });
const matShadow = new THREE.MeshBasicMaterial({ color: 0x120c06, transparent: true, opacity: 0.24, depthWrite: false });

function makeInst(geo, material, per, { colored = false, shadow = false } = {}) {
  const mesh = new THREE.InstancedMesh(geo, material, MAX_MICE * per);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = shadow ? 1 : 2;
  if (colored) {
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_MICE * per; i++) mesh.setColorAt(i, white);
    if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  return mesh;
}

export function createMouseRenderer(scene) {
  const group = new THREE.Group();
  group.name = 'mice';
  scene.add(group);

  const P = {
    body: makeInst(GEO.sphere, matBody, 1, { colored: true }),
    belly: makeInst(GEO.sphere, matBody, 1, { colored: true }),
    head: makeInst(GEO.sphere, matBody, 1, { colored: true }),
    snout: makeInst(GEO.cone, matBody, 1, { colored: true }),
    earOuter: makeInst(GEO.sphere, matBody, 2, { colored: true }),
    earInner: makeInst(GEO.sphere, matBody, 2, { colored: true }),
    eye: makeInst(GEO.sphere, matEye, 2),
    nose: makeInst(GEO.sphere, matNose, 1),
    tail1: makeInst(GEO.cyl, matBody, 1, { colored: true }),
    tail2: makeInst(GEO.cyl, matBody, 1, { colored: true }),
    legUpper: makeInst(GEO.cyl, matBody, 4, { colored: true }),
    legLower: makeInst(GEO.cyl, matBody, 4, { colored: true }),
    foot: makeInst(GEO.sphere, matBody, 4, { colored: true }),
    shadow: makeInst(GEO.circle, matShadow, 1, { shadow: true })
  };
  for (const key in P) group.add(P[key]);

  // Reusable math objects.
  const _base = new THREE.Matrix4();
  const _acc = new THREE.Matrix4();
  const _tmp = new THREE.Matrix4();
  const _out = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();

  function compose(px, py, pz, rx, ry, rz, sx, sy, sz) {
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _p.set(px, py, pz);
    _s.set(sx, sy, sz);
    return _m2.compose(_p, _q, _s);
  }
  const _m2 = new THREE.Matrix4();

  // Chain of transforms starting from the mouse base matrix.
  function chain(base, steps) {
    _acc.copy(base);
    for (const st of steps) {
      if (st[0] === 't') compose(st[1], st[2], st[3], 0, 0, 0, 1, 1, 1);
      else if (st[0] === 'r') compose(0, 0, 0, st[1], st[2], st[3], 1, 1, 1);
      else compose(0, 0, 0, 0, 0, 0, st[1], st[2], st[3]);
      _acc.multiply(_m2);
    }
    return _acc;
  }

  function put(part, index, matrix) {
    part.setMatrixAt(index, matrix);
  }

  let lastCount = -1;
  let colorsDirty = true;

  function syncColors(mice) {
    if (!colorsDirty) return;
    colorsDirty = false;
    const c = new THREE.Color();
    for (let i = 0; i < mice.length; i++) {
      const pal = mice[i].palette;
      const set = (part, per, hex) => {
        c.set(hex);
        for (let k = 0; k < per; k++) part.setColorAt(i * per + k, c);
      };
      set(P.body, 1, pal.fur);
      set(P.head, 1, pal.fur);
      set(P.earOuter, 2, pal.fur);
      set(P.legUpper, 4, pal.fur);
      set(P.belly, 1, pal.belly);
      set(P.snout, 1, pal.belly);
      set(P.legLower, 4, pal.belly);
      set(P.earInner, 2, pal.earIn);
      set(P.tail1, 1, pal.tail);
      set(P.tail2, 1, pal.tail);
      set(P.foot, 4, pal.earIn);
    }
    for (const key in P) {
      if (P[key].instanceColor) P[key].instanceColor.needsUpdate = true;
    }
  }

  function sync(mice, opts) {
    const selectedId = opts.selectedId;
    const hiddenSet = opts.hidden || new Set();
    syncColors(mice);

    for (let i = 0; i < mice.length; i++) {
      const m = mice[i];
      const off = m.id === selectedId || hiddenSet.has(m.id) || m.inHouse;
      const size = m.renderSize;
      const idx = k => i + k; // helper for readable indexing

      if (off) {
        _base.makeScale(0, 0, 0);
      } else {
        _e.set(0, m.heading, 0);
        _q.setFromEuler(_e);
        _p.set(m.x, 0, m.z);
        _s.set(size, size, size);
        _base.compose(_p, _q, _s);
      }

      const bob = off ? 0 : Math.abs(Math.sin(m.phase)) * 0.018 + (m.state === 'sleep' ? -0.03 : 0);
      const dip = off ? 0 : (m.headDip || 0);

      // Core body
      put(P.body, idx(0), (() => { compose(0, 0.33 + bob, 0, 0, 0, 0, 0.42, 0.28, 0.25); _out.multiplyMatrices(_base, _m2); return _out; })());
      put(P.belly, idx(0), (() => { compose(0.02, 0.25 + bob, 0, 0, 0, 0, 0.35, 0.17, 0.22); _out.multiplyMatrices(_base, _m2); return _out; })());
      put(P.head, idx(0), (() => { compose(0.36, 0.4 + bob - dip * 0.12, 0, 0, 0, 0.06, 0.195, 0.18, 0.165); _out.multiplyMatrices(_base, _m2); return _out; })());

      // Snout (cone points +X)
      put(P.snout, idx(0), (() => { compose(0.55, 0.35 + bob - dip * 0.16, 0, 0, 0, -Math.PI / 2, 0.07, 0.15, 0.07); _out.multiplyMatrices(_base, _m2); return _out; })());
      put(P.nose, idx(0), (() => { compose(0.7, 0.34 + bob - dip * 0.18, 0, 0, 0, 0, 0.035, 0.032, 0.032); _out.multiplyMatrices(_base, _m2); return _out; })());

      // Ears + eyes + ... mirrored on z
      for (let s = 0; s < 2; s++) {
        const side = s === 0 ? 1 : -1;
        put(P.earOuter, i * 2 + s, (() => { compose(0.3, 0.53 + bob, side * 0.12, 0.15, 0, side * 0.25, 0.085, 0.1, 0.04); _out.multiplyMatrices(_base, _m2); return _out; })());
        put(P.earInner, i * 2 + s, (() => { compose(0.3, 0.53 + bob, side * 0.145, 0.15, 0, side * 0.25, 0.05, 0.06, 0.02); _out.multiplyMatrices(_base, _m2); return _out; })());
        put(P.eye, i * 2 + s, (() => { compose(0.47, 0.44 + bob - dip * 0.14, side * 0.105, 0, 0, 0, 0.028, 0.028, 0.028); _out.multiplyMatrices(_base, _m2); return _out; })());
      }

      // Tail: two segments in the side plane with a wag.
      const wag = Math.sin(m.wag) * 0.35;
      const p0x = -0.34, p0y = 0.3 + bob;
      const a1 = Math.PI + 0.3 + wag * 0.4;
      const l1 = 0.34;
      const p1x = p0x + Math.cos(a1) * l1, p1y = p0y + Math.sin(a1) * l1;
      const a2 = a1 + 0.55 + wag * 0.5;
      const l2 = 0.28;
      const p2x = p1x + Math.cos(a2) * l2, p2y = p1y + Math.sin(a2) * l2;
      put(P.tail1, idx(0), (() => { compose((p0x + p1x) / 2, (p0y + p1y) / 2, 0, 0, 0, a1 - Math.PI / 2, 0.018, l1, 0.018); _out.multiplyMatrices(_base, _m2); return _out; })());
      put(P.tail2, idx(0), (() => { compose((p1x + p2x) / 2, (p1y + p2y) / 2, 0, 0, 0, a2 - Math.PI / 2, 0.014, l2, 0.014); _out.multiplyMatrices(_base, _m2); return _out; })());

      // Legs: 4 legs x [swing, spread, knee] from m.legs.
      for (let k = 0; k < 4; k++) {
        const hipX = k < 2 ? 0.22 : -0.2;
        const hipZ = (k % 2 === 0 ? 1 : -1) * 0.115;
        const swing = off ? 0 : m.legs[k * 3];
        const spread = off ? 0 : m.legs[k * 3 + 1];
        const knee = off ? 0 : m.legs[k * 3 + 2];
        const hipY = 0.24;
        const upper = chain(_base, [
          ['t', hipX, hipY, hipZ], ['r', spread, 0, swing], ['t', 0, -0.1, 0], ['s', 0.035, 0.2, 0.035]
        ]);
        put(P.legUpper, i * 4 + k, upper);
        const lower = chain(_base, [
          ['t', hipX, hipY, hipZ], ['r', spread, 0, swing], ['t', 0, -0.2, 0], ['r', 0, 0, knee], ['t', 0, -0.09, 0], ['s', 0.028, 0.18, 0.028]
        ]);
        put(P.legLower, i * 4 + k, lower);
        const foot = chain(_base, [
          ['t', hipX, hipY, hipZ], ['r', spread, 0, swing], ['t', 0, -0.2, 0], ['r', 0, 0, knee], ['t', 0, -0.18, 0], ['s', 0.045, 0.022, 0.032]
        ]);
        put(P.foot, i * 4 + k, foot);
      }

      // Blob shadow in world space.
      if (off) _out.makeScale(0, 0, 0);
      else {
        compose(m.x, 0.008, m.z, -Math.PI / 2, 0, 0, Math.max(0.05, size * 0.42), Math.max(0.05, size * 0.42), 1);
        _out.copy(_m2);
      }
      put(P.shadow, i, _out);
    }

    for (const key in P) {
      const per = key === 'earOuter' || key === 'earInner' || key === 'eye' ? 2
        : key === 'legUpper' || key === 'legLower' || key === 'foot' ? 4 : 1;
      P[key].count = mice.length * per;
      P[key].instanceMatrix.needsUpdate = true;
    }
    lastCount = mice.length;
  }

  return {
    group,
    sync,
    invalidateColors() { colorsDirty = true; },
    setShadows(on) { P.shadow.visible = !!on; },
    get lastCount() { return lastCount; }
  };
}
