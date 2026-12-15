// VR 眼鏡實驗室 - calibration grid, 3D test scene and camera passthrough for a DIY phone headset
import * as THREE from 'three';
import {
  DEFAULTS, PHONE_PRESETS, SLIDERS, screenLayout, cameraTanHalf, VERTEX_SHADER, FRAGMENT_SHADER,
} from './optics.js?v=1215-1705';

const $ = (id) => document.getElementById(id);
const STORE = 'vr-headset-params';

// ---------- settings ----------
let params = { ...DEFAULTS };
const PARAMS_VERSION = 2; // version 2 changed the default camera width, so older saved camera width is dropped
try {
  const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
  if (saved.v !== PARAMS_VERSION) delete saved.camFov;
  delete saved.v;
  Object.assign(params, saved);
} catch { /* ignore bad data */ }
function save() { localStorage.setItem(STORE, JSON.stringify({ ...params, v: PARAMS_VERSION })); }

let mode = 0;

// ---------- renderer and the two eye pictures ----------
const renderer = new THREE.WebGLRenderer({ antialias: false });
// 畫質：螢幕最後一道只需要跟眼睛畫面（1024）差不多細，超過的像素只是多算
const QUALITY = {
  std: { dpr: 2, eye: 1024, samples: 4 },
  eco: { dpr: 1.4, eye: 768, samples: 0 },
};
let quality = QUALITY[localStorage.getItem('vr-quality')] ? localStorage.getItem('vr-quality') : 'std';
renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[quality].dpr));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const makeTarget = () => {
  const Q = QUALITY[quality];
  const rt = new THREE.WebGLRenderTarget(Q.eye, Q.eye, { samples: Q.samples });
  rt.texture.minFilter = THREE.LinearFilter;
  return rt;
};
let rtL = makeTarget();
let rtR = makeTarget();
const EYE_RES = 1024;
// a second, lighter pair for HUD and messages (objects on layer 1), drawn over everything including the hand
const makeUiTarget = () => { const rt = new THREE.WebGLRenderTarget(EYE_RES / 2, EYE_RES / 2); rt.texture.minFilter = THREE.LinearFilter; return rt; };
const uiL = makeUiTarget();
const uiR = makeUiTarget();
const UI_LAYER = 1;

// the 3D world
const scene = new THREE.Scene();
const head = new THREE.Object3D();
head.position.set(0, 1.6, 0);
scene.add(head);
const eyeL = new THREE.PerspectiveCamera(90, 1, 0.05, 100);
const eyeR = new THREE.PerspectiveCamera(90, 1, 0.05, 100);
head.add(eyeL, eyeR);

scene.add(new THREE.HemisphereLight(0xbfd0ff, 0x302040, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(2, 5, 3);
scene.add(sun);

// room only shown in the 3D test scene
const room = new THREE.Group();
room.add(new THREE.GridHelper(30, 30, 0x6677ff, 0x333a66));
const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: 0x151830 }));
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.01;
room.add(floor);
for (let i = 0; i < 12; i++) {
  const a = (i / 12) * Math.PI * 2;
  const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3, 0.4),
    new THREE.MeshStandardMaterial({ color: i % 3 === 0 ? 0xff7a59 : 0x8899ff }));
  pillar.position.set(Math.cos(a) * 6, 1.5, Math.sin(a) * 6);
  room.add(pillar);
}
scene.add(room);

// floating things shown in both the 3D scene and over the camera picture
const things = new THREE.Group();
const cube = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshStandardMaterial({ color: 0x4cc9ff, emissive: 0x113355 }));
cube.position.set(0, 1.6, -2);
const ball = new THREE.Mesh(new THREE.SphereGeometry(0.25, 32, 16), new THREE.MeshStandardMaterial({ color: 0xffb703, emissive: 0x442200 }));
ball.position.set(-1.2, 1.4, -2.5);
const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.06, 16, 48), new THREE.MeshStandardMaterial({ color: 0xff4fa3, emissive: 0x330818 }));
ring.position.set(1.2, 1.8, -2.5);
things.add(cube, ball, ring);
scene.add(things);

// ---------- final pass: lens correction onto the screen ----------
const video = $('cam');
const videoTex = new THREE.VideoTexture(video);
videoTex.colorSpace = THREE.SRGBColorSpace;
const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
blank.needsUpdate = true;

const uniforms = {
  leftTex: { value: rtL.texture }, rightTex: { value: rtR.texture }, videoTex: { value: blank },
  uiLeft: { value: uiL.texture }, uiRight: { value: uiR.texture }, useUi: { value: 0 },
  // the player's hands (vision.js): 21 points each in camera-picture coordinates, drawn by the shader
  handPts: { value: Array.from({ length: 42 }, () => new THREE.Vector2()) },
  handBox: { value: [new THREE.Vector4(), new THREE.Vector4()] },
  handWid: { value: [new THREE.Vector2(), new THREE.Vector2()] },
  handCount: { value: 0 }, camAspect: { value: 4 / 3 },
  handCol: { value: [new THREE.Vector3(-1, 0, 0), new THREE.Vector3(-1, 0, 0)] }, videoTexel: { value: new THREE.Vector2(1 / 1280, 1 / 960) },
  screenPx: { value: new THREE.Vector2() }, pxPerMmDev: { value: 1 },
  lensL: { value: new THREE.Vector2() }, lensR: { value: new THREE.Vector2() },
  screenToLens: { value: 39 }, k1: { value: 0 }, k2: { value: 0 }, tanMax: { value: 1 },
  mode: { value: 0 }, videoReady: { value: 0 },
  camTanHalf: { value: new THREE.Vector2(0.6, 0.35) }, camShift: { value: new THREE.Vector2() },
  showCenters: { value: 1 },
};
const quadScene = new THREE.Scene();
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2),
  new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER, depthTest: false, depthWrite: false })));

let arScale = 1;
function applyParams() {
  const dpr = renderer.getPixelRatio();
  const L = screenLayout(params, window.innerWidth, window.innerHeight, dpr);
  uniforms.screenPx.value.set(...L.screenPx);
  uniforms.pxPerMmDev.value = L.pxPerMmDev;
  uniforms.lensL.value.set(...L.lensL);
  uniforms.lensR.value.set(...L.lensR);
  uniforms.screenToLens.value = params.screenToLens;
  uniforms.k1.value = params.k1;
  uniforms.k2.value = params.k2;
  uniforms.tanMax.value = L.tanMax;
  uniforms.showCenters.value = params.showCenters ? 1 : 0;
  uniforms.camTanHalf.value.set(...cameraTanHalf(params, video.videoWidth, video.videoHeight));
  uniforms.camShift.value.set(params.camShiftX, params.camShiftY);
  // each eye camera covers exactly the picture area, and sits half the lens distance to the side
  // in camera mode the camera picture is spread wider than the camera really sees (camFov vs realCamFov),
  // so the 3D world is magnified by the same amount: virtual things then keep real size and stay put
  arScale = mode === 2 ? Math.tan(THREE.MathUtils.degToRad(params.camFov / 2)) / Math.tan(THREE.MathUtils.degToRad(params.realCamFov / 2)) : 1;
  const fovDeg = THREE.MathUtils.radToDeg(2 * Math.atan(L.tanMax / arScale));
  const ipd = params.interLens / 1000;
  for (const [cam, side] of [[eyeL, -1], [eyeR, 1]]) {
    cam.fov = fovDeg;
    cam.position.set((side * ipd) / 2, 0, 0);
    cam.updateProjectionMatrix();
  }
  $('ruler').style.width = `${50 * params.pxPerMm}px`;
  const upright = window.innerHeight > window.innerWidth;
  $('fitHint').textContent = upright ? '請把手機橫放（直放時畫面已縮小，不是眼鏡的真實尺寸）'
    : L.fitted ? '畫面空間不夠，已縮小顯示，不是眼鏡的真實尺寸' : '';
  $('fitHint').style.display = L.fitted ? 'block' : 'none';
}

function setMode(m) {
  mode = m;
  uniforms.mode.value = m;
  room.visible = m === 1;
  scene.background = m === 1 ? new THREE.Color(0x0a0c1a) : null;
  document.querySelectorAll('#modeBtns button').forEach((b) => b.classList.toggle('on', Number(b.dataset.mode) === m));
  document.querySelectorAll('.cam-only').forEach((el) => { el.style.display = m === 2 ? '' : 'none'; });
  if (m === 2) startCamera();
  applyParams();
}

// ---------- back camera ----------
let camStarting = false;
async function startCamera() {
  if (video.srcObject || camStarting) return;
  camStarting = true;
  try {
    const stream = DEMO.fakeCam ? fakeCameraStream() : await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 }, aspectRatio: { ideal: 4 / 3 } },
    });
    video.srcObject = stream;
    await video.play();
    uniforms.videoTex.value = videoTex;
    uniforms.videoReady.value = 1;
    video.addEventListener('resize', applyParams);
    applyParams();
  } catch (err) {
    console.warn(err);
    // camera blocked (for example inside the claude.ai preview page): show the drawn camera picture instead
    if (!DEMO.fakeCam) {
      DEMO.fakeCam = true;
      camStarting = false;
      toast('這裡拿不到相機，先用模擬畫面', 3000);
      return startCamera();
    }
    toast('打不開相機');
  } finally {
    camStarting = false;
  }
}

// ---------- demo mode (for screenshots on a computer) ----------
// Open with #calib, #scene or #camera-demo to skip the start screen. #camera-demo uses a drawn,
// fake camera picture instead of the real camera, so it works where there is no camera.
const DEMO = { mode: { calib: 0, scene: 1, 'camera-demo': 2 }[location.hash.slice(1)], fakeCam: location.hash === '#camera-demo' };
function fakeCameraStream() {
  const c = document.createElement('canvas');
  c.width = 1280; c.height = 720;
  const g = c.getContext('2d');
  const draw = (time) => {
    const s = Math.sin(time / 700);
    g.fillStyle = '#d9cbb3'; g.fillRect(0, 0, 1280, 470);            // wall
    g.fillStyle = '#8a6a4a'; g.fillRect(0, 470, 1280, 250);          // wooden floor
    g.fillStyle = '#9fd3ff'; g.fillRect(860, 90, 300, 220);          // window
    g.strokeStyle = '#f4efe6'; g.lineWidth = 12; g.strokeRect(860, 90, 300, 220);
    g.beginPath(); g.moveTo(1010, 90); g.lineTo(1010, 310); g.stroke();
    g.fillStyle = '#3d7a4a'; g.beginPath(); g.ellipse(170, 400, 70, 110, 0, 0, Math.PI * 2); g.fill(); // plant
    g.fillStyle = '#7a4b2a'; g.fillRect(140, 480, 60, 80);
    const x = 620 + s * 20;                                             // a person in front of you
    g.fillStyle = '#2f4f8f'; g.fillRect(x - 70, 330, 140, 230);       // body
    g.fillStyle = '#26324f'; g.fillRect(x - 60, 560, 50, 150); g.fillRect(x + 10, 560, 50, 150);
    g.strokeStyle = '#2f4f8f'; g.lineWidth = 34; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - 60, 350); g.lineTo(x - 150, 250 + s * 15); g.stroke(); // waving arm
    g.beginPath(); g.moveTo(x + 60, 350); g.lineTo(x + 110, 470); g.stroke();
    g.fillStyle = '#f1c9a5'; g.beginPath(); g.arc(x, 270, 60, 0, Math.PI * 2); g.fill(); // head
    g.fillStyle = '#222'; g.fillRect(x - 58, 245, 116, 40);           // their headset
    g.fillStyle = '#fff'; g.fillRect(x - 24, 247, 48, 36);            // marker on it
    g.fillStyle = '#000'; g.fillRect(x - 18, 253, 12, 12); g.fillRect(x + 4, 265, 12, 12); g.fillRect(x - 6, 271, 8, 8);
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(20, 20, 300, 56);
    g.fillStyle = '#fff'; g.font = 'bold 32px sans-serif'; g.fillText('模擬相機畫面', 40, 60);
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  return c.captureStream(30);
}

// ---------- head tracking (gyroscope) ----------
const deviceQ = new THREE.Quaternion();
let gyroActive = false;
let yawOffset = 0;
let needRecenter = true;
const zee = new THREE.Vector3(0, 0, 1);
const qScreenFix = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const tmpEuler = new THREE.Euler();
const tmpQ = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);

function screenAngle() {
  const a = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (window.orientation || 0);
  return THREE.MathUtils.degToRad(a);
}
function onDeviceOrientation(e) {
  if (e.alpha === null) return;
  gyroActive = true;
  const d2r = THREE.MathUtils.degToRad;
  tmpEuler.set(d2r(e.beta), d2r(e.alpha), -d2r(e.gamma), 'YXZ');
  deviceQ.setFromEuler(tmpEuler).multiply(qScreenFix).multiply(tmpQ.setFromAxisAngle(zee, -screenAngle()));
  if (needRecenter) recenter();
}
function recenter() {
  needRecenter = false;
  yawOffset = gyroActive ? -new THREE.Euler().setFromQuaternion(deviceQ, 'YXZ').y : 0;
}
async function askMotionPermission() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') return false;
    }
    window.addEventListener('deviceorientation', onDeviceOrientation);
    return true;
  } catch { return false; }
}
// without a gyroscope (on a computer) you can drag to look around
let drag = null; let dragYaw = 0; let dragPitch = 0; let moved = false;
let pressT = 0;
renderer.domElement.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; moved = false; pressT = performance.now(); });
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
  if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
  if (!gyroActive && moved) {
    dragYaw -= dx * 0.005;
    dragPitch = THREE.MathUtils.clamp(dragPitch - dy * 0.005, -1.3, 1.3);
    drag = { x: e.clientX, y: e.clientY };
  }
});
renderer.domElement.addEventListener('pointerup', () => {
  if (drag && !moved) {
    // a long press always opens settings; a short tap does too unless the game uses taps
    const long = performance.now() - pressT > 600;
    if (long || LAB.tapOpensPanel !== false) togglePanel();
    if (!long) LAB.onTap.forEach((f) => f());
  }
  drag = null;
});
function updateHead() {
  if (gyroActive) {
    head.quaternion.setFromAxisAngle(up, yawOffset).multiply(deviceQ);
  } else {
    head.quaternion.setFromEuler(new THREE.Euler(dragPitch, dragYaw, 0, 'YXZ'));
  }
}

// ---------- settings panel ----------
function togglePanel(force) {
  const p = $('panel');
  const show = force !== undefined ? force : p.style.display !== 'block';
  p.style.display = show ? 'block' : 'none';
  $('tapHint').style.display = show ? 'none' : 'block';
}
function toast(text, ms = 2500) {
  const t = $('toast');
  t.textContent = text;
  t.style.display = 'block';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.style.display = 'none'; }, ms);
}
function buildPanel() {
  const sel = $('preset');
  sel.innerHTML = '<option value="">（選一個）</option>' + PHONE_PRESETS.map((p, i) => `<option value="${i}">${p.label}</option>`).join('');
  sel.addEventListener('change', () => {
    if (sel.value === '') return;
    params.pxPerMm = PHONE_PRESETS[Number(sel.value)].pxPerMm;
    syncSliders(); applyParams(); save();
  });
  const box = $('sliders');
  box.innerHTML = '';
  for (const s of SLIDERS) {
    const row = document.createElement('div');
    row.className = 'row' + (s.camera ? ' cam-only' : '');
    row.innerHTML = `<label><span>${s.label}</span><span id="v_${s.key}"></span></label>
      <input type="range" id="s_${s.key}" min="${s.min}" max="${s.max}" step="${s.step}">`;
    box.appendChild(row);
    row.querySelector('input').addEventListener('input', (e) => {
      params[s.key] = Number(e.target.value);
      $(`v_${s.key}`).textContent = params[s.key];
      applyParams(); save();
    });
  }
  syncSliders();
  document.querySelectorAll('#modeBtns button').forEach((b) => b.addEventListener('click', () => setMode(Number(b.dataset.mode))));
  $('btnCenters').addEventListener('click', () => { params.showCenters = !params.showCenters; syncSliders(); applyParams(); save(); });
  $('btnRecenter').addEventListener('click', () => { recenter(); dragYaw = 0; dragPitch = 0; toast('已對準正前方', 1200); });
  $('btnReset').addEventListener('click', () => {
    if (!confirm('把所有設定改回預設值？')) return;
    params = { ...DEFAULTS }; syncSliders(); applyParams(); save();
  });
  $('btnCopy').addEventListener('click', async () => {
    const text = JSON.stringify(params, null, 2);
    try { await navigator.clipboard.writeText(text); toast('設定已複製，可以貼給別人或存起來'); } catch { prompt('複製下面的設定：', text); }
  });
  $('btnClose').addEventListener('click', () => togglePanel(false));
}
function syncSliders() {
  for (const s of SLIDERS) {
    $(`s_${s.key}`).value = params[s.key];
    $(`v_${s.key}`).textContent = params[s.key];
  }
  $('btnCenters').classList.toggle('on', !!params.showCenters);
}

// ---------- start ----------
async function start(m) {
  const ok = await askMotionPermission();
  if (!ok) toast('沒有拿到動作感應：轉頭畫面不會跟著動（電腦上可以用拖曳）', 3500);
  $('start').style.display = 'none';
  try { await navigator.wakeLock?.request('screen'); } catch { /* not important */ }
  setMode(m);
  onResize();
}
$('goCalib').addEventListener('click', () => start(0));
$('goPass').addEventListener('click', () => start(2));
$('goScene').addEventListener('click', () => start(1));

function onResize() {
  renderer.setSize(window.innerWidth, window.innerHeight);
  applyParams();
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 300));

buildPanel();
setMode(0);
applyParams();
if (DEMO.mode !== undefined) {
  $('start').style.display = 'none';
  $('tapHint').style.display = 'none';
  setMode(DEMO.mode);
  onResize();
}

// ---------- loop ----------
// ---------- hooks for the game module (game.js) ----------
const LAB = window.__lab = {
  THREE, scene, head, things, video, renderer, toast, setMode, start, togglePanel, uniforms,
  onFrame: [], onTap: [],
  get mode() { return mode; },
  get arScale() { return arScale; },
  UI_LAYER,
  useUiLayer() { uniforms.useUi.value = 1; },
  perf: { fps: 0, cpu: 0 },
  get quality() { return quality; },
  setQuality(q) {
    if (!QUALITY[q] || q === quality) return;
    quality = q; localStorage.setItem('vr-quality', q);
    rtL.dispose(); rtR.dispose(); rtL = makeTarget(); rtR = makeTarget();
    uniforms.leftTex.value = rtL.texture; uniforms.rightTex.value = rtR.texture;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[q].dpr));
    onResize();
  },
};

const clock = new THREE.Clock();
let fpsN = 0, fpsT = performance.now();
function frame() {
  const c0 = performance.now();
  fpsN++;
  if (c0 - fpsT > 1000) { LAB.perf.fps = fpsN * 1000 / (c0 - fpsT); fpsN = 0; fpsT = c0; }
  const t = clock.getElapsedTime();
  updateHead();
  cube.rotation.set(t * 0.6, t * 0.8, 0);
  ring.rotation.y = t;
  ball.position.y = 1.4 + Math.sin(t * 1.5) * 0.1;
  const dt = Math.min(0.1, t - (frame.last ?? t)); frame.last = t;
  LAB.onFrame.forEach((f) => f(t, dt));
  if (mode !== 0) {
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(rtL); renderer.clear(); renderer.render(scene, eyeL);
    renderer.setRenderTarget(rtR); renderer.clear(); renderer.render(scene, eyeR);
    if (uniforms.useUi.value) {
      for (const cam of [eyeL, eyeR]) cam.layers.set(UI_LAYER);
      renderer.setRenderTarget(uiL); renderer.clear(); renderer.render(scene, eyeL);
      renderer.setRenderTarget(uiR); renderer.clear(); renderer.render(scene, eyeR);
      for (const cam of [eyeL, eyeR]) cam.layers.set(0);
    }
    renderer.setRenderTarget(null);
  }
  renderer.render(quadScene, quadCam);
  const c1 = performance.now() - c0; // JavaScript time on this thread for this frame
  LAB.perf.cpu = LAB.perf.cpu ? LAB.perf.cpu * 0.95 + c1 * 0.05 : c1;
  requestAnimationFrame(frame);
}
frame();
window.__headsetReady = true;
