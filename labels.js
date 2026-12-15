// RPG 風格標籤：相機看到食物、物品或會動的東西時，在它上面浮一個名牌。
// 物體辨識用 MediaPipe Object Detector（COCO 80 類，含常見食物）；會動的東西用前後畫面相減找出來。
// 全部在手機上跑，不上傳畫面。名稱和說明都可以在下面的 ITEMS 改。
const LAB = window.__lab;
const { THREE, scene, head, video, uniforms } = LAB;

// rarity: 0 普通 1 優良 2 稀有 3 史詩 4 傳說
const RARITY = [
  { name: '普通', color: '#d8dde6' }, { name: '優良', color: '#6be675' }, { name: '稀有', color: '#5aa8ff' },
  { name: '史詩', color: '#c77dff' }, { name: '傳說', color: '#ffb02e' },
];
// 每一行：[圖示, 名稱, 類別, 稀有度, 說明, 收集效果]
// 收集效果：hp 補體力、mp 補魔力、xp 加經驗；null 代表不能收集。改這裡就能改效果。
const ITEMS = {
  // 食物：補體力
  banana: ['🍌', '黃金香蕉', '食材', 1, '體力 +8', { hp: 8 }],
  apple: ['🍎', '紅玉蘋果', '食材', 1, '體力 +6', { hp: 6 }],
  orange: ['🍊', '太陽橘', '食材', 1, '魔力 +6', { mp: 6 }],
  broccoli: ['🥦', '森林花椰', '食材', 0, '體力 +4', { hp: 4 }],
  carrot: ['🥕', '大地蘿蔔', '食材', 0, '體力 +4', { hp: 4 }],
  sandwich: ['🥪', '旅人三明治', '料理', 2, '體力 +15', { hp: 15 }],
  'hot dog': ['🌭', '烈火熱狗', '料理', 2, '體力 +10', { hp: 10 }],
  pizza: ['🍕', '王國披薩', '料理', 3, '體力 +20', { hp: 20 }],
  donut: ['🍩', '幸運甜甜圈', '甜點', 2, '體力 +7', { hp: 7 }],
  cake: ['🍰', '慶典蛋糕', '甜點', 3, '體力魔力 +12', { hp: 12, mp: 12 }],
  // 飲料：補魔力
  bottle: ['🧪', '神秘藥水', '道具', 2, '魔力 +15', { mp: 15 }],
  cup: ['☕', '魔力飲', '道具', 1, '魔力 +10', { mp: 10 }],
  'wine glass': ['🍷', '精靈酒杯', '道具', 3, '魔力 +8', { mp: 8 }],
  bowl: ['🥣', '冒險者的碗', '道具', 0, '經驗 +2', { xp: 2 }],
  fork: ['🍴', '銀叉', '裝備', 0, '經驗 +1', { xp: 1 }],
  knife: ['🔪', '短刃', '裝備', 1, '經驗 +3', { xp: 3 }],
  spoon: ['🥄', '湯匙', '裝備', 0, '經驗 +1', { xp: 1 }],
  // 其他物品：加經驗
  'cell phone': ['📱', '通訊水晶', '道具', 2, '經驗 +5', { xp: 5 }],
  book: ['📖', '古老魔法書', '道具', 3, '魔力 +10', { mp: 10 }],
  laptop: ['💻', '魔導終端', '道具', 3, '經驗 +8', { xp: 8 }],
  keyboard: ['⌨️', '符文鍵盤', '道具', 1, '經驗 +2', { xp: 2 }],
  mouse: ['🖱️', '小使魔', '道具', 1, '經驗 +2', { xp: 2 }],
  remote: ['🎛️', '遙控符咒', '道具', 1, '經驗 +2', { xp: 2 }],
  clock: ['⏳', '時之沙漏', '道具', 2, '經驗 +4', { xp: 4 }],
  'potted plant': ['🌿', '藥草', '素材', 1, '體力 +5', { hp: 5 }],
  scissors: ['✂️', '雙刃剪', '裝備', 1, '經驗 +2', { xp: 2 }],
  'teddy bear': ['🧸', '守護熊', '夥伴', 3, '體力 +10', { hp: 10 }],
  vase: ['🏺', '古代寶瓶', '寶物', 2, '經驗 +6', { xp: 6 }],
  backpack: ['🎒', '冒險背包', '裝備', 1, '經驗 +3', { xp: 3 }],
  umbrella: ['☂️', '風之傘', '裝備', 1, '經驗 +2', { xp: 2 }],
  // 生物
  person: ['🧑', '冒險者', 'NPC', 0, '', null],
  cat: ['🐱', '野生貓咪', '生物', 2, '摸摸 魔力 +5', { mp: 5 }],
  dog: ['🐶', '忠犬', '生物', 2, '摸摸 體力 +5', { hp: 5 }],
  bird: ['🐦', '飛鳥', '生物', 1, '', null],
};
const COLLECT_SECS = 1.5;   // 紅點對準名牌多久就收集
const RESPAWN_SECS = 30;    // 同一種東西收集後多久才能再收
const AIM_DEG = 7;          // 紅點離名牌多近才算對準
const MOVING = ['❓', '未知的移動物體', '移動中', 1, '', null];
const MAX_LABELS = 3;     // at most this many tags at once
const MIN_SCORE = 0.55;   // how sure the detector must be (person needs more, see below)
const LABEL_DIST = 2.0; // meters in front of the head where tags float

const state = {
  enabled: localStorage.getItem('vr-labels') !== 'off',
  loading: false, det: null, failed: false,
  interval: 0.6, nextDet: 0, nextMotion: 0,
  labels: [],
};
const now = () => performance.now() / 1000;

// ---------- image position -> direction from the head (same mapping as the camera shader) ----------
function imageToHeadDir(u, v) {
  const th = uniforms.camTanHalf.value, sh = uniforms.camShift.value;
  const k = LAB.arScale || 1; // the 3D view is magnified like the camera picture
  const tx = ((u - 0.5) * 2 * th.x - sh.x) / k;
  const ty = ((0.5 - v) * 2 * th.y - sh.y) / k;
  return new THREE.Vector3(tx, ty, -1).normalize();
}
function anchorWorld(u, v, q) {
  const dir = imageToHeadDir(u, v).applyQuaternion(q);
  return head.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, LABEL_DIST);
}

// ---------- name plate drawn on a canvas ----------
function drawPlate(canvas, info, moving, spent) {
  const [icon, name, tag, rarity, note] = info;
  const r = spent ? { name: '', color: '#6b7389' } : RARITY[rarity];
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  const bh = H - 26;
  g.fillStyle = 'rgba(12,14,28,0.92)';
  g.beginPath(); g.roundRect(4, 4, W - 8, bh - 4, 18); g.fill();
  g.lineWidth = 4; g.strokeStyle = r.color; g.stroke();
  g.fillStyle = 'rgba(12,14,28,0.92)';
  g.beginPath(); g.moveTo(W / 2 - 16, bh - 1); g.lineTo(W / 2 + 16, bh - 1); g.lineTo(W / 2, H - 2); g.closePath(); g.fill();
  g.strokeStyle = r.color; g.beginPath(); g.moveTo(W / 2 - 16, bh); g.lineTo(W / 2, H - 2); g.lineTo(W / 2 + 16, bh); g.stroke();
  g.textBaseline = 'middle';
  g.font = '700 50px -apple-system, "PingFang TC", sans-serif';
  g.fillStyle = r.color;
  g.fillText(`${icon} ${name}`, 24, 46);
  g.font = '500 32px -apple-system, "PingFang TC", sans-serif';
  g.fillStyle = '#aab6d0';
  const sub = spent ? '已收集，稍後再生' : [`［${tag}］`, r.name, note, moving && tag !== '移動中' ? '⚡移動中' : ''].filter(Boolean).join('  ');
  g.fillText(sub, 24, 100);
}

function makeLabel(key, info) {
  const canvas = document.createElement('canvas'); canvas.width = 560; canvas.height = 150;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, opacity: 0 }));
  sprite.center.set(0.5, 0); // bottom tip sits on the object
  const h = 0.13; sprite.scale.set(h * canvas.width / canvas.height, h, 1);
  sprite.renderOrder = 8;
  scene.add(sprite);
  const L = { key, info, canvas, tex, sprite, target: new THREE.Vector3(), seen: 0, moving: false, drawnMoving: null, born: now() };
  return L;
}
function setLabel(L, pos, moving) {
  if (!L.seen) L.sprite.position.copy(pos);
  L.target.copy(pos); L.seen = now();
  L.moving = moving;
  const spent = isSpent(L.key);
  if (L.drawnMoving !== moving || L.drawnSpent !== spent) { drawPlate(L.canvas, L.info, moving, spent); L.tex.needsUpdate = true; L.drawnMoving = moving; L.drawnSpent = spent; }
}
function removeLabel(L) {
  scene.remove(L.sprite); L.sprite.material.dispose(); L.tex.dispose();
}

// match a new sighting to an existing tag of the same kind close by, otherwise make a new one
function place(key, info, pos, moving, used) {
  let best = null, bestD = 0.6;
  for (const L of state.labels) {
    if (L.key !== key || used.has(L)) continue;
    const d = L.target.distanceTo(pos);
    if (d < bestD) { best = L; bestD = d; }
  }
  if (!best) {
    if (state.labels.length >= MAX_LABELS) {
      const oldest = state.labels.reduce((a, b) => (a.seen < b.seen ? a : b));
      if (now() - oldest.seen < 0.4) return;
      removeLabel(oldest); state.labels.splice(state.labels.indexOf(oldest), 1);
    }
    best = makeLabel(key, info); state.labels.push(best);
  }
  used.add(best);
  setLabel(best, pos, moving);
}

// ---------- motion: compare small grey frames ----------
const MW = 64, MH = 48;
const mCanvas = document.createElement('canvas'); mCanvas.width = MW; mCanvas.height = MH;
const mCtx = mCanvas.getContext('2d', { willReadFrequently: true });
let prevGrey = null, prevQ = new THREE.Quaternion(), blobs = [];
function motionTick() {
  if (video.readyState < 2 || !video.videoWidth) return;
  const q = head.quaternion.clone();
  const turned = prevQ.angleTo(q) > THREE.MathUtils.degToRad(1.5); // head moved: everything looks like it moves
  prevQ = q;
  mCtx.drawImage(video, 0, 0, MW, MH);
  const px = mCtx.getImageData(0, 0, MW, MH).data;
  const grey = new Uint8Array(MW * MH);
  for (let i = 0; i < MW * MH; i++) grey[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10;
  const old = prevGrey; prevGrey = grey;
  if (!old || turned) { blobs = []; return; }
  const mask = new Uint8Array(MW * MH); let count = 0;
  for (let i = 0; i < grey.length; i++) if (Math.abs(grey[i] - old[i]) > 45) { mask[i] = 1; count++; }
  if (count > MW * MH * 0.3) { blobs = []; return; } // light change or camera shake
  const found = [], stack = [];
  for (let s = 0; s < mask.length; s++) {
    if (mask[s] !== 1) continue;
    let n = 0, x0 = MW, x1 = 0, y0 = MH, y1 = 0;
    stack.push(s); mask[s] = 2;
    while (stack.length) {
      const i = stack.pop(); const x = i % MW, y = (i / MW) | 0; n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [i - 1, i + 1, i - MW, i + MW]) {
        if (j < 0 || j >= mask.length || mask[j] !== 1) continue;
        if ((j === i - 1 && x === 0) || (j === i + 1 && x === MW - 1)) continue;
        mask[j] = 2; stack.push(j);
      }
    }
    const fill = n / ((x1 - x0 + 1) * (y1 - y0 + 1)); // thin edges from a shaky phone are sparse
    if (n >= 40 && fill > 0.3 && y1 < MH - 4) found.push({ n, x0: x0 / MW, x1: (x1 + 1) / MW, y0: y0 / MH, y1: (y1 + 1) / MH });
  }
  // keep only blobs that stay in about the same place for 3 checks in a row
  const next = [];
  for (const b of found.sort((a, c) => c.n - a.n).slice(0, 3)) {
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    if (handNear(b)) continue;
    const prev = blobs.find((p) => Math.hypot(p.cx - cx, p.cy - cy) < 0.12);
    next.push({ ...b, cx, cy, hits: prev ? prev.hits + 1 : 1 });
  }
  blobs = next; blobs.q = q;
}

// ---------- object detector ----------
async function loadDetector() {
  state.loading = true;
  LAB.toast('物件辨識載入中…', 2000);
  try {
    const { FilesetResolver, ObjectDetector } = await import('./vendor/mediapipe/vision_bundle.js');
    const files = await FilesetResolver.forVisionTasks(new URL('./vendor/mediapipe/wasm', location.href).href);
    state.det = await ObjectDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: new URL('./vendor/mediapipe/efficientdet_lite0.tflite', location.href).href, delegate: 'CPU' },
      runningMode: 'VIDEO', scoreThreshold: MIN_SCORE, maxResults: 5,
    });
    LAB.toast('物件辨識準備好了：看到食物或會動的東西會標名牌', 2500);
  } catch (err) {
    console.warn(err); state.failed = true;
    LAB.toast('物件辨識載入失敗：' + (err.message || err), 4000);
  }
  state.loading = false;
}
let lastStamp = 0;
// where the red dot (view centre) falls in the camera picture
LAB.centerInImage = () => {
  const th = uniforms.camTanHalf.value, sh = uniforms.camShift.value;
  return { u: sh.x / (2 * th.x) + 0.5, v: 0.5 - sh.y / (2 * th.y) };
};
const seenBefore = new Map(); // kind -> where it was last round, to confirm a detection twice before showing it
function detectTick() {
  const q = head.quaternion.clone();
  const t0 = performance.now();
  const stamp = Math.max(lastStamp + 1, t0); lastStamp = stamp;
  let dets = [];
  try { dets = state.det.detectForVideo(video, stamp).detections || []; } catch (err) { console.warn(err); return; }
  const took = (performance.now() - t0) / 1000;
  state.interval = Math.min(1.5, Math.max(0.5, took * 5)); // leave time for hand seals
  const W = video.videoWidth, H = video.videoHeight;
  const used = new Set(), kinds = new Set(), confirmed = new Map();
  const freshBlobs = blobs.filter((m) => m.hits >= 3);
  const cands = [];
  for (const d of dets) {
    const c = d.categories && d.categories[0];
    if (!c) continue;
    const b = d.boundingBox;
    const box = { x0: b.originX / W, x1: (b.originX + b.width) / W, y0: b.originY / H, y1: (b.originY + b.height) / H };
    if (c.categoryName === 'dining table') { LAB.tables = [{ ...box, t: now() }]; continue; }
    if (!ITEMS[c.categoryName]) continue;
    const area = (box.x1 - box.x0) * (box.y1 - box.y0);
    if (c.categoryName === 'person' && (c.score < 0.7 || area < 0.15 || handNear(box))) continue; // not the player's own arm
    if (area > 0.6) continue; // fills the whole view: usually a wrong guess
    cands.push({ key: c.categoryName, score: c.score, box });
  }
  cands.sort((a, b) => ITEMS[b.key][3] - ITEMS[a.key][3] || b.score - a.score);
  for (const { key, box } of cands) {
    if (kinds.has(key)) continue; // one tag per kind
    const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
    confirmed.set(key, { cx, cy });
    const prev = seenBefore.get(key);
    const already = state.labels.some((L) => L.key === key);
    if (!already && !(prev && Math.hypot(prev.cx - cx, prev.cy - cy) < 0.2)) continue; // wait for a second sighting
    kinds.add(key);
    const i = freshBlobs.findIndex((m) => overlap(m, box));
    const moving = i >= 0; if (moving) freshBlobs.splice(i, 1);
    place(key, ITEMS[key], anchorWorld(cx, box.y0, q), moving, used);
  }
  seenBefore.clear(); confirmed.forEach((v, k) => seenBefore.set(k, v));
  const m = freshBlobs[0]; // at most one unknown moving thing
  if (m && used.size < MAX_LABELS) place('moving', MOVING, anchorWorld(m.cx, m.y0, blobs.q || q), true, used);
}
// the player's own hands (boxes come from the hand-sign recognizer in game.js)
function handNear(b) {
  const hands = (LAB.hands || []).filter((h) => now() - h.t < 0.6);
  return hands.some((h) => b.x1 > h.x0 - 0.08 && b.x0 < h.x1 + 0.08 && b.y1 > h.y0 - 0.08 && b.y0 < h.y1 + 0.08);
}
function overlap(a, b) {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return false;
  return (w * h) / ((a.x1 - a.x0) * (a.y1 - a.y0)) > 0.3;
}

// ---------- collecting: keep the red dot on a tag, or grab it (open hand, then fist) ----------
const spentUntil = {};
const isSpent = (key) => now() < (spentUntil[key] || 0);
LAB.inventory = LAB.inventory || {};
const ringCanvas = document.createElement('canvas'); ringCanvas.width = ringCanvas.height = 128;
const ringTex = new THREE.CanvasTexture(ringCanvas); ringTex.colorSpace = THREE.SRGBColorSpace;
const ring = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.12),
  new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthTest: false, depthWrite: false }));
ring.position.set(0, 0, -1.5); ring.renderOrder = 12; ring.visible = false; ring.layers.set(LAB.UI_LAYER); head.add(ring);
function drawRing(frac) {
  const g = ringCanvas.getContext('2d');
  g.clearRect(0, 0, 128, 128); g.lineWidth = 12; g.lineCap = 'round';
  g.strokeStyle = 'rgba(0,0,0,0.5)'; g.beginPath(); g.arc(64, 64, 48, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = '#7dffb0'; g.beginPath(); g.arc(64, 64, 48, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); g.stroke();
  ringTex.needsUpdate = true;
}
let aimed = null, aimStart = 0;
function angleTo(L, dir) {
  const to = L.sprite.position.clone().sub(head.getWorldPosition(new THREE.Vector3()));
  const mid = to.clone().add(new THREE.Vector3(0, 0.065, 0)); // middle of the tag, just above its tip
  return Math.min(to.angleTo(dir), mid.angleTo(dir));
}
function collect(L, how) {
  const eff = L.info[5];
  if (!eff || isSpent(L.key)) return false;
  spentUntil[L.key] = now() + RESPAWN_SECS;
  const [icon, name] = L.info;
  LAB.inventory[icon] = (LAB.inventory[icon] || 0) + 1;
  const parts = [eff.hp && `體力 +${eff.hp}`, eff.mp && `魔力 +${eff.mp}`, eff.xp && `經驗 +${eff.xp}`].filter(Boolean);
  floatText(`${icon} ${name}  ${parts.join('  ')}`, L.sprite.position.clone());
  const handled = (LAB.onCollect || []).map((f) => f(eff, L.info, how)).includes(true);
  if (!handled) LAB.toast(`收集到 ${name}：${parts.join('、')}`, 1800);
  L.drawnSpent = null; setLabel(L, L.target, L.moving);
  return true;
}
const floats = [];
function floatText(text, pos) {
  const c = document.createElement('canvas'); c.width = 640; c.height = 96;
  const g = c.getContext('2d');
  g.font = '800 54px -apple-system, "PingFang TC", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.strokeText(text, 320, 50);
  g.fillStyle = '#7dffb0'; g.fillText(text, 320, 50);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
  sp.scale.set(0.9, 0.135, 1); sp.position.copy(pos).add(new THREE.Vector3(0, 0.2, 0)); sp.renderOrder = 13;
  scene.add(sp); floats.push({ sp, tex, born: now() });
}
// called by game.js when a hand closes from open palm into a fist; u, v = hand position in the camera picture
LAB.grabAt = (u, v) => {
  const dir = imageToHeadDir(u, v).applyQuaternion(head.quaternion);
  let best = null, bestA = THREE.MathUtils.degToRad(12);
  for (const L of state.labels) { const a = angleTo(L, dir); if (a < bestA && L.info[5] && !isSpent(L.key)) { best = L; bestA = a; } }
  return best ? collect(best, 'grab') : false;
};
function aimTick() {
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
  let best = null, bestA = THREE.MathUtils.degToRad(AIM_DEG);
  for (const L of state.labels) {
    if (!L.info[5] || isSpent(L.key) || L.sprite.material.opacity < 0.5) continue;
    const a = angleTo(L, dir); if (a < bestA) { best = L; bestA = a; }
  }
  if (best !== aimed) { aimed = best; aimStart = now(); }
  if (!aimed) { ring.visible = false; return; }
  const frac = Math.min(1, (now() - aimStart) / COLLECT_SECS);
  ring.visible = true; drawRing(frac);
  if (frac >= 1) { collect(aimed, 'look'); aimed = null; ring.visible = false; }
}

// ---------- settings switch ----------
function addSwitch() {
  const row = document.createElement('div');
  row.className = 'row cam-only';
  row.innerHTML = `<label style="flex:1"><input type="checkbox" id="labelsOn" style="width:auto;margin-right:8px">
    物件標籤（食物、物品、會動的東西）</label>`;
  const panel = document.getElementById('panel');
  panel.insertBefore(row, panel.lastElementChild);
  const box = document.getElementById('labelsOn');
  box.checked = state.enabled;
  box.addEventListener('change', () => {
    state.enabled = box.checked;
    localStorage.setItem('vr-labels', state.enabled ? 'on' : 'off');
    if (!state.enabled) { state.labels.forEach(removeLabel); state.labels = []; }
  });
}

LAB.onFrame.push((t, dt) => {
  if (!state.enabled || LAB.mode !== 2) {
    for (const L of state.labels) L.sprite.visible = false;
    ring.visible = false;
    return;
  }
  if (!state.det && !state.loading && !state.failed && video.readyState >= 2) { LAB.useUiLayer(); loadDetector(); }
  const n = now();
  if (n > state.nextMotion) { state.nextMotion = n + 0.15; motionTick(); }
  if (state.det && n > state.nextDet) { detectTick(); state.nextDet = now() + state.interval; }
  for (let i = state.labels.length - 1; i >= 0; i--) {
    const L = state.labels[i];
    const age = n - L.seen;
    if (age > 1.6) { removeLabel(L); state.labels.splice(i, 1); continue; }
    L.sprite.visible = true;
    L.sprite.position.lerp(L.target, Math.min(1, dt * 8));
    const fadeIn = Math.min(1, (n - L.born) * 4), fadeOut = age > 1 ? 1 - (age - 1) / 0.6 : 1;
    L.sprite.material.opacity = fadeIn * fadeOut;
    if (L.moving) L.sprite.position.y += Math.sin(n * 12) * 0.002;
    if (isSpent(L.key) !== L.drawnSpent) setLabel(L, L.target, L.moving);
  }
  aimTick();
  for (let i = floats.length - 1; i >= 0; i--) {
    const f = floats[i], age = n - f.born;
    f.sp.position.y += dt * 0.25; f.sp.material.opacity = Math.max(0, 1 - age / 1.6);
    if (age > 1.6) { scene.remove(f.sp); f.sp.material.dispose(); f.tex.dispose(); floats.splice(i, 1); }
  }
});

addSwitch();
