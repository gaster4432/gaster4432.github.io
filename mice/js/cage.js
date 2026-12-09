// The 3D glass habitat: bedding, glass walls, toys, and its expandable size.

import * as THREE from 'three';

export const CAGE_MIN = { w: 8, d: 5 };
export const CAGE_MAX = { w: 22, d: 14 };
const WALL_H = 2.7;

function makeBeddingTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#8f6f45');
  grad.addColorStop(1, '#6f5533');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);
  const cols = ['#b08d58', '#c8a76f', '#84643c', '#d9bd8a', '#75582f', '#a17e4c'];
  for (let i = 0; i < 900; i++) {
    g.save();
    g.translate(Math.random() * 512, Math.random() * 512);
    g.rotate(Math.random() * Math.PI);
    g.fillStyle = cols[(Math.random() * cols.length) | 0];
    g.globalAlpha = 0.5 + Math.random() * 0.45;
    g.beginPath();
    g.ellipse(0, 0, 4 + Math.random() * 9, 1.4 + Math.random() * 1.8, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createCage(scene) {
  const group = new THREE.Group();
  scene.add(group);

  const beddingTexture = makeBeddingTexture();
  let size = { w: CAGE_MIN.w, d: CAGE_MIN.d };
  let propPoints = {};
  let wheelSpin = null;

  const mat = {
    glass: new THREE.MeshPhysicalMaterial({
      color: 0xbfe6ff, transparent: true, opacity: 0.055, roughness: 0.06,
      metalness: 0, side: THREE.DoubleSide, depthWrite: false
    }),
    edge: new THREE.LineBasicMaterial({ color: 0x9fc4d8, transparent: true, opacity: 0.32 }),
    tray: new THREE.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.7 }),
    wood: new THREE.MeshStandardMaterial({ color: 0xa67a4a, roughness: 0.85 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x7c5834, roughness: 0.85 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1c1510, roughness: 1 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x9fb4c2, roughness: 0.35, metalness: 0.6 }),
    wheel: new THREE.MeshStandardMaterial({ color: 0x7fb3c8, roughness: 0.45, metalness: 0.15 }),
    bowl: new THREE.MeshStandardMaterial({ color: 0xaebfc9, roughness: 0.5 }),
    bottle: new THREE.MeshStandardMaterial({
      color: 0xa8d8ec, transparent: true, opacity: 0.55, roughness: 0.15
    }),
    water: new THREE.MeshStandardMaterial({ color: 0x5fb7d8, roughness: 0.2, transparent: true, opacity: 0.7 }),
    hay: new THREE.MeshStandardMaterial({ color: 0xc2a06e, roughness: 1 }),
    seedA: new THREE.MeshStandardMaterial({ color: 0xc9a24d, roughness: 0.8 }),
    seedB: new THREE.MeshStandardMaterial({ color: 0x8a6a44, roughness: 0.8 })
  };

  function add(mesh, cast = false, receive = false) {
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    group.add(mesh);
    return mesh;
  }

  function box(w, h, d, material, x, y, z, cast = true) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    m.position.set(x, y, z);
    return add(m, cast, false);
  }

  function buildHouse(x, z) {
    const h = new THREE.Group();
    h.position.set(x, 0, z);
    group.add(h);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, 1.05), mat.wood);
    base.position.y = 0.4; base.castShadow = true; base.receiveShadow = true;
    h.add(base);
    for (const s of [-1, 1]) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.07, 1.16), mat.roof);
      roof.position.set(s * 0.4, 0.98, 0);
      roof.rotation.z = s * -0.62;
      roof.castShadow = true;
      h.add(roof);
    }
    const door = new THREE.Mesh(new THREE.CircleGeometry(0.27, 20), mat.dark);
    door.position.set(0, 0.3, 0.531);
    h.add(door);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(0.24, 20), new THREE.MeshBasicMaterial({ color: 0x090705 }));
    inner.position.set(0, 0.28, 0.535);
    h.add(inner);
    // little plank trim
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.05, 1.09), mat.roof);
    trim.position.y = 0.79; h.add(trim);
    return h;
  }

  function buildWheel(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    group.add(g);
    wheelSpin = new THREE.Group();
    wheelSpin.position.y = 0.95;
    g.add(wheelSpin);
    const R = 0.82;
    for (const s of [-1, 1]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.045, 8, 42), mat.wheel);
      rim.position.z = s * 0.15;
      rim.castShadow = true;
      wheelSpin.add(rim);
    }
    for (let i = 0; i < 8; i++) {
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, R * 2, 6), mat.metal);
      spoke.rotation.z = (i / 8) * Math.PI;
      wheelSpin.add(spoke);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.36, 10), mat.metal);
    hub.rotation.x = Math.PI / 2;
    wheelSpin.add(hub);
    // stand
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 0.42), mat.tray);
    back.position.y = 0.05; back.castShadow = true;
    g.add(back);
    for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.05, 0.3), mat.metal);
      leg.position.set(s * 0.55, 0.5, 0);
      leg.castShadow = true;
      g.add(leg);
    }
    return g;
  }

  function buildBowl(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    group.add(g);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.38, 0.22, 24), mat.bowl);
    bowl.position.y = 0.11;
    bowl.castShadow = true;
    g.add(bowl);
    for (let i = 0; i < 14; i++) {
      const seed = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 5), i % 2 ? mat.seedA : mat.seedB);
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.32;
      seed.position.set(Math.cos(a) * r, 0.21, Math.sin(a) * r);
      g.add(seed);
    }
    return g;
  }

  function buildBottle(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    group.add(g);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.95, 16), mat.bottle);
    body.position.y = 1.65; g.add(body);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.6, 16), mat.water);
    water.position.y = 1.48; g.add(water);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.12, 12), mat.metal);
    cap.position.y = 1.14; g.add(cap);
    const spout = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.22, 10), mat.metal);
    spout.rotation.x = Math.PI;
    spout.position.y = 0.98; g.add(spout);
    const holder = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.025, 6, 18), mat.metal);
    holder.rotation.x = Math.PI / 2;
    holder.position.y = 1.4; g.add(holder);
    return g;
  }

  function buildChewToys(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    group.add(g);
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.22), mat.wood);
    a.position.y = 0.11; a.rotation.y = 0.4; a.castShadow = true; g.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.2), mat.roof);
    b.position.set(0.18, 0.31, 0.06); b.rotation.y = -0.5; b.castShadow = true; g.add(b);
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), mat.hay);
    ball.position.set(-0.22, 0.16, 0.3); g.add(ball);
    return g;
  }

  function build(w, d) {
    // Dispose the previous habitat.
    group.traverse(o => {
      if (o.geometry) o.geometry.dispose();
    });
    group.clear();

    size = { w, d };
    const hw = w / 2, hd = d / 2;

    // Bedding
    beddingTexture.repeat.set(Math.max(1, w / 3), Math.max(1, d / 3));
    const bedding = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({ map: beddingTexture, roughness: 1 })
    );
    bedding.rotation.x = -Math.PI / 2;
    bedding.receiveShadow = true;
    group.add(bedding);

    // Tray + rim
    const tray = new THREE.Mesh(new THREE.BoxGeometry(w + 0.34, 0.3, d + 0.34), mat.tray);
    tray.position.y = -0.16;
    tray.receiveShadow = true;
    group.add(tray);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.46, 0.1, d + 0.46), mat.tray);
    rim.position.y = 0.03;
    group.add(rim);

    // Glass panes
    function pane(pw, ph, pd, x, y, z) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), mat.glass);
      m.position.set(x, y, z);
      m.renderOrder = 20;
      group.add(m);
    }
    pane(w, WALL_H, 0.03, 0, WALL_H / 2, hd);       // front
    pane(w, WALL_H, 0.03, 0, WALL_H / 2, -hd);      // back
    pane(0.03, WALL_H, d, -hw, WALL_H / 2, 0);      // left
    pane(0.03, WALL_H, d, hw, WALL_H / 2, 0);       // right

    // Glass edges
    const boxEdges = new THREE.BoxGeometry(w, WALL_H, d);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(boxEdges), mat.edge);
    edges.position.y = WALL_H / 2;
    group.add(edges);
    boxEdges.dispose();

    // Toys, laid out relative to the cage so they spread out as it grows.
    const houseX = -hw + Math.min(1.6, w * 0.2);
    const houseZ = -hd + Math.min(1.1, d * 0.24);
    buildHouse(houseX, houseZ);
    buildWheel(hw - Math.min(1.4, w * 0.18), -hd + Math.min(1.3, d * 0.28));
    buildBowl(hw - Math.min(1.7, w * 0.2), hd - Math.min(1.0, d * 0.22));
    buildBottle(Math.min(hw - 2.6, 0.6), -hd + 0.12);
    buildChewToys(-hw + Math.min(1.2, w * 0.16), hd - Math.min(1.0, d * 0.22));

    propPoints = {
      house: { x: houseX, z: houseZ, door: { x: houseX, z: houseZ + 0.75 } },
      wheel: { x: hw - Math.min(1.4, w * 0.18), z: -hd + Math.min(1.3, d * 0.28) },
      bowl: { x: hw - Math.min(1.7, w * 0.2), z: hd - Math.min(1.0, d * 0.22) },
      bottle: { x: Math.min(hw - 2.6, 0.6), z: -hd + 0.35 },
      center: { x: 0, z: 0 }
    };
  }

  build(CAGE_MIN.w, CAGE_MIN.d);

  return {
    group,
    get size() { return { ...size }; },
    get propPoints() { return propPoints; },
    get wheelSpin() { return wheelSpin; },
    setSize(w, d) {
      w = Math.max(CAGE_MIN.w, Math.min(CAGE_MAX.w, Math.round(w * 10) / 10));
      d = Math.max(CAGE_MIN.d, Math.min(CAGE_MAX.d, Math.round(d * 10) / 10));
      build(w, d);
      return { w, d };
    },
    expand(dw, dd) {
      return this.setSize(size.w + dw, size.d + dd);
    }
  };
}
