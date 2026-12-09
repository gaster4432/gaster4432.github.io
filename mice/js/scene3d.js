// Renderer, camera, lights and pointer→floor helpers.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 1, 0.05, 4000);
  camera.position.set(0, 6.4, 9.6);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.9, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minPolarAngle = Math.PI * 0.12;
  controls.minDistance = 2.4;
  controls.maxDistance = 46;

  const hemi = new THREE.HemisphereLight(0xcfe2f2, 0x3c3022, 1.0);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xffffff, 0.28);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(0xfff2e0, 1.6);
  sun.position.set(6, 13, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0008;
  scene.add(sun);
  scene.add(sun.target);

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPoint = new THREE.Vector3();

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // Pointer → point on the cage floor (y = 0). Returns null if the ray misses.
  function floorPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    return raycaster.ray.intersectPlane(floorPlane, hitPoint) ? hitPoint.clone() : null;
  }

  const projectVec = new THREE.Vector3();
  function project(x, y, z) {
    projectVec.set(x, y, z).project(camera);
    return {
      x: (projectVec.x * 0.5 + 0.5) * window.innerWidth,
      y: (-projectVec.y * 0.5 + 0.5) * window.innerHeight,
      visible: projectVec.z < 1
    };
  }

  function fitCamera(cageW, cageD) {
    const span = Math.max(cageW, cageD);
    controls.maxDistance = Math.max(18, span * 4.2);
    controls.minDistance = Math.max(2, span * 0.35);
    controls.target.set(0, 0.8, 0);
    sun.position.set(cageW * 0.7, Math.max(12, span * 1.6), cageD * 0.8);
    sun.target.position.set(0, 0, 0);
    const sc = sun.shadow.camera;
    sc.left = -span; sc.right = span;
    sc.top = span; sc.bottom = -span;
    sc.near = 0.5; sc.far = span * 6 + 30;
    sc.updateProjectionMatrix();
  }

  resize();
  window.addEventListener('resize', resize);

  return { renderer, scene, camera, controls, sun, resize, floorPoint, project, fitCamera, floorPlane };
}
