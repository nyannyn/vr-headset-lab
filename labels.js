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
// 收集效果：hp 補體力、mp 補魔力、xp 加經驗；hot: 4 代表體力分 4 秒慢慢補；
// buff: 'power' 代表接下來 15 秒內的下一招威力兩倍；null 代表不能收集。改這裡就能改效果。
const ITEMS = {
  // 食物：補體力
  banana: ['🍌', '黃金香蕉', '食材', 1, '4 秒內體力 +8', { hp: 8, hot: 4 }],
  apple: ['🍎', '紅玉蘋果', '食材', 1, '4 秒內體力 +6', { hp: 6, hot: 4 }],
  orange: ['🍊', '太陽橘', '食材', 1, '魔力 +6', { mp: 6 }],
  broccoli: ['🥦', '森林花椰', '食材', 0, '4 秒內體力 +4', { hp: 4, hot: 4 }],
  carrot: ['🥕', '大地蘿蔔', '食材', 0, '4 秒內體力 +4', { hp: 4, hot: 4 }],
  sandwich: ['🥪', '旅人三明治', '料理', 2, '4 秒內體力 +15', { hp: 15, hot: 4 }],
  'hot dog': ['🌭', '烈火熱狗', '料理', 2, '4 秒內體力 +10', { hp: 10, hot: 4 }],
  pizza: ['🍕', '王國披薩', '料理', 3, '4 秒內體力 +20', { hp: 20, hot: 4 }],
  donut: ['🍩', '幸運甜甜圈', '甜點', 2, '4 秒內體力 +7', { hp: 7, hot: 4 }],
  cake: ['🍰', '慶典蛋糕', '甜點', 3, '體力魔力 +12', { hp: 12, mp: 12 }],
  // 飲料：補魔力
  bottle: ['🧪', '神秘藥水', '道具', 2, '魔力+15 下一招×2', { mp: 15, buff: 'power' }], // 牛奶、水瓶都會被認成這個
  cup: ['☕', '魔力飲', '道具', 1, '魔力+10 下一招×2', { mp: 10, buff: 'power' }],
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
const COLLECT_SECS = 1.5;   // 紅點對準名牌多久就收集（備用方式，主要是用手碰）
const RESPAWN_SECS = 30;    // 同一種東西收集後多久才能再收
const AIM_DEG = 7;          // 紅點離名牌多近才算對準
const MOVING = ['❓', '未知的移動物體', '移動中', 1, '', null];
const MAX_LABELS = 3;     // at most this many tags at once
const MIN_SCORE = 0.55;   // how sure the detector must be (person needs more, see below)
const LABEL_DIST = 2.0; // meters in front of the head where tags float

const state = {
  enabled: localStorage.getItem('vr-labels') !== 'off',
  labels: [], toldReady: false,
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
LAB.imageToHeadDir = imageToHeadDir;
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
  g.fillText(`${icon} ${name}`, 24, 46, W - 40);
  g.font = '500 32px -apple-system, "PingFang TC", sans-serif';
  g.fillStyle = '#aab6d0';
  const sub = spent ? '已收集，稍後再生' : [`［${tag}］`, r.name, note, moving && tag !== '移動中' ? '⚡移動中' : ''].filter(Boolean).join('  ');
  g.fillText(sub, 24, 100, W - 40);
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
      if (now() - oldest.seen < 0.4) return null;
      removeLabel(oldest); state.labels.splice(state.labels.indexOf(oldest), 1);
    }
    best = makeLabel(key, info); state.labels.push(best);
  }
  used.add(best);
  setLabel(best, pos, moving);
  return best;
}

// ---------- results from vision.js (one shared picture, recognised off the main thread) ----------
// 物件辨識只在畫面變了才跑：頭轉了超過 10°、有東西在動、還有沒確認的東西，或很久沒看了。
// 兩次辨識中間，名牌掛在世界座標上，頭怎麼轉都靠陀螺儀固定在原處，不用重新辨識。
const V = LAB.vision;
V.minScore = MIN_SCORE;
const qOf = (arr) => new THREE.Quaternion().fromArray(arr);
let blobs = [], blobsT = 0, lastDetT = 0, lastDetQ = new THREE.Quaternion();
V.onBlobs.push((b, qArr) => { blobs = b; blobs.q = qOf(qArr); if (b.some((m) => m.hits >= 3)) blobsT = now(); });
V.detGate = () => {
  const t = now();
  if (t - lastDetT < 0.3) return false;
  if (t < (LAB.visionQuietUntil || 0)) return false; // a hand seal or spell in progress: hands first
  const turned = lastDetQ.angleTo(head.quaternion) > THREE.MathUtils.degToRad(10);
  const moving = t - blobsT < 0.5;
  const unconfirmed = seenBefore.size > 0 && t - lastDetT > 0.4;
  const stale = t - lastDetT > (state.labels.length ? 4 : 1.5);
  if (!(turned || moving || unconfirmed || stale)) return false;
  lastDetT = t; lastDetQ.copy(head.quaternion);
  return true;
};
// where a world direction lands in the camera picture for a given head rotation (inverse of imageToHeadDir)
function dirToImage(dir, q) {
  const d = dir.clone().applyQuaternion(q.clone().invert());
  if (d.z > -0.05) return null;
  const k = LAB.arScale || 1, th = uniforms.camTanHalf.value, sh = uniforms.camShift.value;
  const tx = (d.x / -d.z) * k, ty = (d.y / -d.z) * k;
  return { u: (tx + sh.x) / (2 * th.x) + 0.5, v: 0.5 - (ty + sh.y) / (2 * th.y) };
}
const seenBefore = new Map(); // kind -> world direction last round, to confirm a detection twice before showing it
V.onDets.push((dets, qArr) => {
  const q = qOf(qArr);
  const used = new Set(), kinds = new Set(), confirmed = new Map();
  const freshBlobs = blobs.filter((m) => m.hits >= 3);
  const cands = [];
  for (const d of dets) {
    const box = d.box;
    if (d.name === 'dining table') { LAB.tables = [{ ...box, t: now() }]; continue; }
    if (!ITEMS[d.name]) continue;
    const area = (box.x1 - box.x0) * (box.y1 - box.y0);
    if (d.name === 'person' && (d.score < 0.7 || area < 0.15 || handNear(box))) continue; // not the player's own arm
    if (area > 0.6) continue; // fills the whole view: usually a wrong guess
    cands.push({ key: d.name, score: d.score, box });
  }
  cands.sort((a, b) => ITEMS[b.key][3] - ITEMS[a.key][3] || b.score - a.score);
  for (const { key, box } of cands) {
    if (kinds.has(key)) continue; // one tag per kind
    const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
    const dir = imageToHeadDir(cx, cy).applyQuaternion(q);
    confirmed.set(key, dir);
    const prev = seenBefore.get(key);
    const already = state.labels.some((L) => L.key === key);
    if (!already && !(prev && prev.angleTo(dir) < THREE.MathUtils.degToRad(8))) continue; // wait for a second sighting
    kinds.add(key);
    const i = freshBlobs.findIndex((m) => overlap(m, box));
    const moving = i >= 0; if (moving) freshBlobs.splice(i, 1);
    const L = place(key, ITEMS[key], anchorWorld(cx, box.y0, q), moving, used);
    if (L) { // remember the object itself (not the tag) for touching it
      L.objDir = dir; L.misses = 0;
      L.objRad = Math.max(imageToHeadDir(box.x0, box.y0).angleTo(imageToHeadDir(box.x1, box.y1)) / 2, THREE.MathUtils.degToRad(3));
    }
  }
  seenBefore.clear(); confirmed.forEach((v, k) => seenBefore.set(k, v));
  // a tag whose object should be in this picture but was not found: count a miss (2 misses and it goes)
  for (const L of state.labels) {
    if (L.moving || used.has(L) || !L.objDir) continue;
    const p = dirToImage(L.objDir, q);
    if (!p || p.u < 0.08 || p.u > 0.92 || p.v < 0.08 || p.v > 0.92) continue; // out of the camera picture: keep it
    if (handNear({ x0: p.u - 0.05, x1: p.u + 0.05, y0: p.v - 0.05, y1: p.v + 0.05 })) continue; // hidden by the hand
    L.misses = (L.misses || 0) + 1;
  }
  const m = freshBlobs[0]; // at most one unknown moving thing
  if (m && used.size < MAX_LABELS) place('moving', MOVING, anchorWorld(m.cx, m.y0, blobs.q || q), true, used);
});
// the player's own hands, from the same picture
function handNear(b) {
  if (now() - V.handsT > 0.6) return false;
  return V.hands.some((h) => b.x1 > h.x0 - 0.08 && b.x0 < h.x1 + 0.08 && b.y1 > h.y0 - 0.08 && b.y0 < h.y1 + 0.08);
}
function overlap(a, b) {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return false;
  return (w * h) / ((a.x1 - a.x0) * (a.y1 - a.y0)) > 0.3;
}
// where the view centre (red dot) falls in the camera picture
LAB.centerInImage = () => {
  const th = uniforms.camTanHalf.value, sh = uniforms.camShift.value;
  return { u: sh.x / (2 * th.x) + 0.5, v: 0.5 - sh.y / (2 * th.y) };
};

// ---------- collecting: touch the thing with your hand (main way), grab it, or keep the red dot on its tag ----------
const spentUntil = {};
const isSpent = (key) => now() < (spentUntil[key] || 0);
LAB.inventory = LAB.inventory || {};
const ringCanvas = document.createElement('canvas'); ringCanvas.width = ringCanvas.height = 128;
const ringTex = new THREE.CanvasTexture(ringCanvas); ringTex.colorSpace = THREE.SRGBColorSpace;
const ring = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.12),
  new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthTest: false, depthWrite: false }));
ring.position.set(0, 0, -1.5); ring.renderOrder = 12; ring.visible = false; ring.layers.set(LAB.UI_LAYER); head.add(ring);
let ringStep = -1;
function drawRing(frac) {
  const step = Math.round(frac * 24); // redraw only when the ring visibly grows
  if (step === ringStep) return; ringStep = step;
  const g = ringCanvas.getContext('2d');
  g.clearRect(0, 0, 128, 128); g.lineWidth = 12; g.lineCap = 'round';
  g.strokeStyle = 'rgba(0,0,0,0.5)'; g.beginPath(); g.arc(64, 64, 48, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = '#7dffb0'; g.beginPath(); g.arc(64, 64, 48, -Math.PI / 2, -Math.PI / 2 + step / 24 * Math.PI * 2); g.stroke();
  ringTex.needsUpdate = true;
}
let aimed = null, aimStart = 0;
function angleTo(L, dir) {
  const to = L.sprite.position.clone().sub(head.getWorldPosition(new THREE.Vector3()));
  const mid = to.clone().add(new THREE.Vector3(0, 0.065, 0)); // middle of the tag, just above its tip
  let a = Math.min(to.angleTo(dir), mid.angleTo(dir));
  if (L.objDir) a = Math.min(a, Math.max(0, L.objDir.angleTo(dir) - L.objRad * 0.5)); // or the thing itself
  return a;
}
function effectText(eff) {
  return [eff.hp && (eff.hot ? `${eff.hot} 秒內體力 +${eff.hp}` : `體力 +${eff.hp}`), eff.mp && `魔力 +${eff.mp}`,
    eff.xp && `經驗 +${eff.xp}`, eff.buff === 'power' && '下一招威力 ×2'].filter(Boolean);
}
function collect(L, how) {
  const eff = L.info[5];
  if (!eff || isSpent(L.key)) return false;
  spentUntil[L.key] = now() + RESPAWN_SECS;
  const [icon, name] = L.info;
  LAB.inventory[icon] = (LAB.inventory[icon] || 0) + 1;
  const parts = effectText(eff);
  const from = L.objDir ? head.getWorldPosition(new THREE.Vector3()).addScaledVector(L.objDir, LABEL_DIST * 0.9) : L.sprite.position.clone();
  floatText(parts.join('  '), L.sprite.position.clone());
  flyToBag(icon, from);
  const handled = (LAB.onCollect || []).map((f) => f(eff, L.info, how)).includes(true);
  if (!handled) LAB.toast(`收集到 ${name}：${parts.join('、')}`, 1800);
  L.drawnSpent = null; setLabel(L, L.target, L.moving);
  return true;
}
const floats = [];
function textSprite(text, color, w = 640, h = 96, size = 54) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.font = `800 ${size}px -apple-system, "PingFang TC", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.strokeText(text, w / 2, h / 2 + 2, w - 16);
  g.fillStyle = color; g.fillText(text, w / 2, h / 2 + 2, w - 16);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
  sp.layers.set(LAB.UI_LAYER); // over the hand too
  return { sp, tex };
}
function floatText(text, pos) {
  const { sp, tex } = textSprite(text, '#7dffb0');
  sp.scale.set(0.9, 0.135, 1); sp.position.copy(pos).add(new THREE.Vector3(0, 0.2, 0)); sp.renderOrder = 13;
  scene.add(sp); floats.push({ sp, tex, born: now(), life: 1.6, rise: 0.25 });
}
// the item's icon flies from the thing into the bag (bottom right of the view)
const BAG = new THREE.Vector3(0.34, -0.42, -1.5);
function flyToBag(icon, from) {
  const { sp, tex } = textSprite(icon, '#ffffff', 128, 128, 96);
  sp.scale.set(0.22, 0.22, 1); sp.position.copy(from); sp.renderOrder = 14;
  scene.add(sp); floats.push({ sp, tex, born: now(), life: 0.7, from: from.clone() });
}

// touching: a fingertip or the palm over the thing for 0.35 s, or a fist closing on it
const TIPS = [4, 8, 12, 16, 20];
const TOUCH_SECS = 0.35;
let touchKey = null, touchStart = 0;
function touchTick() {
  if (now() - V.handsT > 0.3 || !V.hands.length) { touchKey = null; return null; }
  const q = head.quaternion;
  let hit = null, fist = false;
  for (const h of V.hands) {
    const P = h.pts;
    const palmU = (P[0] + P[10] + P[18] + P[26] + P[34]) / 5, palmV = (P[1] + P[11] + P[19] + P[27] + P[35]) / 5;
    const dirs = TIPS.map((i) => imageToHeadDir(P[i * 2], P[i * 2 + 1]).applyQuaternion(q));
    const palm = imageToHeadDir(palmU, palmV).applyQuaternion(q);
    for (const L of state.labels) {
      if (!L.objDir || !L.info[5] || isSpent(L.key) || L.sprite.material.opacity < 0.3) continue;
      const r = L.objRad * 1.15;
      const tipIn = dirs.some((d) => d.angleTo(L.objDir) < r), palmIn = palm.angleTo(L.objDir) < r;
      if (tipIn || palmIn) { hit = L; fist = palmIn && h.gesture === 'Closed_Fist'; break; }
    }
    if (hit) break;
  }
  if (!hit) { touchKey = null; return null; }
  if (touchKey !== hit) { touchKey = hit; touchStart = now(); }
  const held = now() - touchStart;
  if (held >= TOUCH_SECS || (fist && held > 0.1)) { collect(hit, fist ? 'grab' : 'touch'); touchKey = null; }
  return hit;
}
function aimTick(touching) {
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
  let best = null, bestA = THREE.MathUtils.degToRad(AIM_DEG);
  if (!touching) {
    for (const L of state.labels) {
      if (!L.info[5] || isSpent(L.key) || L.sprite.material.opacity < 0.5) continue;
      const a = angleTo(L, dir); if (a < bestA) { best = L; bestA = a; }
    }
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

const bagPos = new THREE.Vector3();
LAB.onFrame.push((t, dt) => {
  const on = state.enabled && LAB.mode === 2;
  V.wantDet = on;
  if (!on) {
    for (const L of state.labels) L.sprite.visible = false;
    ring.visible = false;
    return;
  }
  if (V.state === 'off' && video.readyState >= 2) { LAB.useUiLayer(); V.start(); }
  if (V.detReady && !state.toldReady) { state.toldReady = true; LAB.toast('物件辨識準備好了：用手碰一下有名牌的東西就能收集', 2500); }
  const n = now();
  for (let i = state.labels.length - 1; i >= 0; i--) {
    const L = state.labels[i];
    const age = n - L.seen;
    // moving things need fresh motion; still things stay put (held by the gyroscope) until missed twice
    const gone = L.moving && !L.objDir ? age > 1.6 : (L.misses || 0) >= 2 || age > 30;
    if (gone) { if (touchKey === L) touchKey = null; removeLabel(L); state.labels.splice(i, 1); continue; }
    L.sprite.visible = true;
    L.sprite.position.lerp(L.target, Math.min(1, dt * 8));
    const fadeIn = Math.min(1, (n - L.born) * 4);
    const fadeOut = L.moving && !L.objDir ? (age > 1 ? 1 - (age - 1) / 0.6 : 1) : (L.misses ? 0.55 : 1);
    L.sprite.material.opacity = fadeIn * fadeOut;
    if (L.moving) L.sprite.position.y += Math.sin(n * 12) * 0.002;
    if (isSpent(L.key) !== L.drawnSpent) setLabel(L, L.target, L.moving);
  }
  const touching = touchTick();
  for (const L of state.labels) { // the touched tag swells while the touch counts up
    const k = L === touching ? 1 + 0.25 * Math.min(1, (n - touchStart) / TOUCH_SECS) : 1;
    L.sprite.scale.set(0.13 * k * L.canvas.width / L.canvas.height, 0.13 * k, 1);
  }
  aimTick(touching);
  head.localToWorld(bagPos.copy(BAG));
  for (let i = floats.length - 1; i >= 0; i--) {
    const f = floats[i], age = n - f.born, k = age / f.life;
    if (f.from) { // ease into the bag and shrink
      const e = 1 - (1 - Math.min(1, k)) ** 3;
      f.sp.position.lerpVectors(f.from, bagPos, e);
      const s = 0.22 * (1 - 0.6 * e); f.sp.scale.set(s, s, 1);
    } else {
      f.sp.position.y += dt * f.rise; f.sp.material.opacity = Math.max(0, 1 - k);
    }
    if (age > f.life) { scene.remove(f.sp); f.sp.material.dispose(); f.tex.dispose(); floats.splice(i, 1); }
  }
});

addSwitch();
