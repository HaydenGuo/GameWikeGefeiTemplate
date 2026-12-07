import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { ModelItem } from './ModelViewer.astro';

function disposeModel(model: THREE.Object3D) {
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      Object.values(material).forEach((value) => {
        if (value instanceof THREE.Texture) value.dispose();
      });
      material.dispose();
    });
  });
}

export async function initializeModelViewer(root: HTMLElement) {
  const models: ModelItem[] = JSON.parse(root.dataset.models || '[]');
  const labels: Record<string, string> = JSON.parse(root.dataset.labels || '{}');
  const canvas = root.querySelector<HTMLCanvasElement>('[data-model-canvas]')!;
  const stage = root.querySelector<HTMLElement>('[data-model-stage]')!;
  const poster = root.querySelector<HTMLImageElement>('[data-model-poster]')!;
  const status = root.querySelector<HTMLElement>('[data-model-status]')!;
  const retry = root.querySelector<HTMLButtonElement>('[data-model-retry]')!;
  const spin = root.querySelector<HTMLButtonElement>('[data-model-spin]')!;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, .1, 100);
  camera.position.set(0, .2, 5.5);
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  const controls = new OrbitControls(camera, canvas);
  canvas.style.touchAction = 'pan-y pinch-zoom';
  controls.enablePan = false;
  controls.enableZoom = false;
  controls.minDistance = 3;
  controls.maxDistance = 9;
  controls.minPolarAngle = .3;
  controls.maxPolarAngle = Math.PI - .3;
  scene.add(new THREE.HemisphereLight(0xc7ddff, 0x4c3655, 3));
  const key = new THREE.DirectionalLight(0xffe1ac, 6);
  key.position.set(3, 4, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x709bff, 5);
  rim.position.set(-3, 1, -2);
  scene.add(rim);
  const loader = new GLTFLoader();
  let model: THREE.Object3D | undefined;
  let selected = 0;
  let loadVersion = 0;
  let visible = false;
  let autoRotate = !reduced.matches;
  let contextLost = false;
  const render = () => { if (!contextLost) renderer.render(scene, camera); };
  const updateAnimation = () => {
    spin.setAttribute('aria-pressed', String(autoRotate));
    const running = visible && !document.hidden && autoRotate && !!model && root.dataset.modelState === 'ready' && !contextLost;
    root.toggleAttribute('data-model-running', running);
    let previous = 0;
    renderer.setAnimationLoop(running ? (time) => {
      if (model && previous) model.rotation.y += Math.min((time - previous) / 1000, .05) * .35;
      previous = time;
      render();
    } : null);
    render();
  };
  const reset = () => {
    controls.reset();
    camera.position.set(0, .2, 5.5);
    if (model) model.rotation.set(0, -.35, -.12);
    controls.update();
    render();
  };
  async function loadModel(index: number) {
    selected = index;
    const version = ++loadVersion;
    root.dataset.modelState = 'loading';
    updateAnimation();
    status.textContent = labels.loading;
    retry.hidden = true;
    poster.src = models[index].poster;
    poster.alt = models[index].name;
    root.querySelectorAll('[data-model-option]').forEach((button, position) => button.setAttribute('aria-pressed', String(index === position)));
    try {
      const gltf = await loader.loadAsync(models[index].src);
      if (version !== loadVersion) { disposeModel(gltf.scene); return; }
      if (model) { scene.remove(model); disposeModel(model); }
      model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const scale = 2.65 / Math.max(size.x, size.y, size.z, .001);
      model.position.copy(center.multiplyScalar(-scale));
      model.scale.setScalar(scale);
      const pivot = new THREE.Group();
      pivot.add(model);
      model = pivot;
      scene.add(model);
      reset();
      root.dataset.modelState = contextLost ? 'unavailable' : 'ready';
      status.textContent = contextLost ? labels.unavailable : '';
      updateAnimation();
    } catch {
      if (version !== loadVersion) return;
      root.dataset.modelState = 'error';
      status.textContent = labels.error;
      retry.hidden = false;
      updateAnimation();
    }
  }
  const resize = new ResizeObserver(() => {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(height, 1);
    camera.updateProjectionMatrix();
    render();
  });
  resize.observe(stage);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    updateAnimation();
  });
  visibility.observe(root);
  controls.addEventListener('change', render);
  controls.addEventListener('start', () => { autoRotate = false; updateAnimation(); });
  spin.addEventListener('click', () => { autoRotate = !autoRotate; updateAnimation(); });
  root.querySelector('[data-model-reset]')!.addEventListener('click', reset);
  retry.addEventListener('click', () => void loadModel(selected));
  root.querySelectorAll<HTMLButtonElement>('[data-model-option]').forEach((button, index) => button.addEventListener('click', () => void loadModel(index)));
  function zoom(direction: string) {
    camera.position.multiplyScalar(direction === 'in' ? .85 : 1.18).clampLength(3, 9);
    controls.update();
    render();
  }
  root.querySelectorAll<HTMLButtonElement>('[data-model-zoom]').forEach((button) => button.addEventListener('click', () => zoom(button.dataset.modelZoom!)));
  canvas.addEventListener('keydown', (event) => {
    const directions: Record<string, number> = { ArrowLeft: -.15, ArrowRight: .15, ArrowUp: -.15, ArrowDown: .15 };
    if (event.key in directions && model) {
      event.preventDefault();
      autoRotate = false;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') model.rotation.y += directions[event.key];
      else model.rotation.x += directions[event.key];
      updateAnimation();
    }
    if (event.key === '+' || event.key === '-') { event.preventDefault(); zoom(event.key === '+' ? 'in' : 'out'); }
    if (event.key === 'Home') { event.preventDefault(); reset(); }
  });
  reduced.addEventListener('change', () => { autoRotate = !reduced.matches; updateAnimation(); });
  document.addEventListener('visibilitychange', updateAnimation);
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
    root.dataset.modelState = 'unavailable';
    root.querySelectorAll<HTMLButtonElement>('.model-controls button').forEach((button) => { button.disabled = true; });
    status.textContent = labels.unavailable;
    updateAnimation();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    root.querySelectorAll<HTMLButtonElement>('.model-controls button').forEach((button) => { button.disabled = false; });
    root.dataset.modelState = model ? 'ready' : 'error';
    status.textContent = model ? '' : labels.error;
    updateAnimation();
  });
  await loadModel(0);
}
