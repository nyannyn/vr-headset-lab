// 魔法對戰：hand seals seen by the back camera and spoken spell words both cast spells.
// Runs on top of the camera passthrough view from headset.js (window.__lab).
import { SPELLS, VOICE_LANG } from './spells.js?v=1215-1625';
import { matchSpell } from './voice.js?v=1215-1625';

const LAB = window.__lab;
const { THREE, scene, head } = LAB;
const $ = (id) => document.getElementById(id);
const byId = Object.fromEntries(SPELLS.map((s) => [s.id, s]));

const SEAL_OF = { Closed_Fist: '拳', Open_Palm: '掌', Pointing_Up: '指', Victory: '剪', Thumb_Up: '讚', Thumb_Down: '倒', ILoveYou: '愛' };
const MAX_HP = 100, MAX_MP = 100, MP_PER_SEC = 8;

const G = {
  on: false, hp: MAX_HP, mp: MAX_MP, shieldUntil: 0,
  seals: [], sealSeen: '', heard: '', msg: '', msgUntil: 0,
  foeHp: null, foeName: '', dummy: null, net: null,
  gestureStatus: '手印辨識載入中…', voiceStatus: '',
};
const now = () => performance.now() / 1000;

// ---------- start screen and settings panel additions ----------
function addStartUi() {
  const card = document.querySelector('#start .card');
  const box = document.createElement('div');
  box.innerHTML = `
    <button class="big" id="goGame" style="background:#c0392b">🔮 魔法對戰（手印＋咒語）</button>
    <input id="roomCode" inputmode="numeric" maxlength="6" placeholder="房間號碼（空白＝單人練習）"
      style="width:100%;box-sizing:border-box;margin:6px 0 4px;padding:10px;border-radius:10px;border:0;font-size:16px;text-align:center">
    <div class="note" style="margin-top:2px">兩支手機輸入同一個號碼就會連線對戰。會請你允許相機和麥克風。</div>`;
  card.insertBefore(box, card.querySelector('.note'));
  $('goGame').addEventListener('click', startGame);

  const sec = document.createElement('div');
  const lang = localStorage.getItem('vr-voice-lang') || VOICE_LANG;
  sec.innerHTML = `
    <h3 style="margin:14px 0 6px;font-size:15px">魔法對戰</h3>
    <div class="row"><label>聽咒語的語言</label>
      <select id="voiceLang">
        <option value="zh-TW">中文（也聽得懂簡單英文）</option>
        <option value="en-US">English</option>
        <option value="auto">中英輪流</option>
      </select></div>
    <table style="width:100%;font-size:13px;border-collapse:collapse;margin-top:6px">
      <tr style="color:#9ab"><td>法術</td><td>手印</td><td>可以唸</td></tr>
      ${SPELLS.map((s) => `<tr><td style="padding:3px 0">${s.name}</td><td>${s.seals.join(' → ')}</td>
        <td style="color:#cde">${s.voice.slice(0, 3).join('、')}…</td></tr>`).join('')}
    </table>
    <div class="note" style="font-size:12px;color:#9ab;margin-top:6px">
      手印：拳＝握拳、掌＝張開手、指＝食指朝上、剪＝比 V、讚＝大拇指朝上、倒＝大拇指朝下、愛＝大拇指食指小指伸直。<br>
      每個手印停一下再換下一個。全部咒語在 spells.js，可以自己加。</div>`;
  $('panel').insertBefore(sec, $('panel').lastElementChild);
  $('voiceLang').value = lang;
  $('voiceLang').addEventListener('change', (e) => {
    localStorage.setItem('vr-voice-lang', e.target.value);
    voice.lang = e.target.value;
    if (voice.rec) voice.rec.abort();
  });
}

// ---------- sound (made on the fly, no audio files) ----------
let actx = null;
function beep(kind) {
  if (!actx) return;
  const t = actx.currentTime;
  const o = actx.createOscillator(); const g = actx.createGain();
  o.connect(g); g.connect(actx.destination);
  const f = { cast: [520, 980], hit: [180, 60], block: [900, 1400], heal: [600, 1200], seal: [700, 700] }[kind] || [440, 440];
  o.type = kind === 'hit' ? 'sawtooth' : 'triangle';
  o.frequency.setValueAtTime(f[0], t); o.frequency.exponentialRampToValueAtTime(f[1], t + 0.25);
  g.gain.setValueAtTime(kind === 'seal' ? 0.05 : 0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + (kind === 'seal' ? 0.08 : 0.35));
  o.start(t); o.stop(t + 0.4);
}

// ---------- 3D helpers ----------
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,0.6)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
function glow(color, size) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.scale.setScalar(size); return s;
}
const forward = () => new THREE.Vector3(0, 0, -1).applyQuaternion(head.quaternion);
const headPos = () => head.getWorldPosition(new THREE.Vector3());

const effects = []; // {obj, update(dt) -> false when finished}
function addEffect(obj, update, parent = scene) { parent.add(obj); effects.push({ obj, update, parent }); }

function burst(pos, color, n = 14, parent = scene) {
  for (let i = 0; i < n; i++) {
    const s = glow(color, 0.12);
    s.position.copy(pos);
    const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).multiplyScalar(3);
    let life = 0.6;
    addEffect(s, (dt) => { life -= dt; s.position.addScaledVector(v, dt); s.material.opacity = Math.max(0, life / 0.6); return life > 0; }, parent);
  }
}

function spellBody(sp) {
  const g = new THREE.Group();
  const col = new THREE.Color(sp.color);
  g.add(glow(col, 0.7));
  const mat = new THREE.MeshBasicMaterial({ color: col });
  if (sp.id === 'thunder') {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.05, 0.8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    m.rotation.x = Math.PI / 2; g.add(m);
  } else if (sp.id === 'frost') {
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3, 5), new THREE.MeshBasicMaterial({ color: 0xe8fbff }));
      c.rotation.x = -Math.PI / 2; c.position.set(Math.cos(i * 2.1) * 0.1, Math.sin(i * 2.1) * 0.1, 0); g.add(c);
    }
  } else if (sp.id === 'wind') {
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 8, 24), mat));
    g.add(new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.025, 8, 24), new THREE.MeshBasicMaterial({ color: 0xffffff })));
  } else {
    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), new THREE.MeshBasicMaterial({ color: 0xfff1c0 })));
  }
  return g;
}

// a spell flying from `from` toward `dir`; onArrive(pos) when it travels `dist` or hitTest says so
function fly(sp, from, dir, dist, hitTest, onArrive) {
  const body = spellBody(sp);
  body.position.copy(from);
  body.lookAt(from.clone().add(dir));
  let gone = 0, trailT = 0;
  addEffect(body, (dt) => {
    const step = sp.speed * dt; gone += step;
    body.position.addScaledVector(dir, step);
    body.rotateZ(dt * 8);
    if (sp.id === 'thunder') body.children[0].scale.setScalar(0.5 + Math.random() * 0.6);
    trailT += dt;
    if (trailT > 0.03) {
      trailT = 0;
      const t = glow(sp.color, 0.25); t.position.copy(body.position); let life = 0.35;
      addEffect(t, (d) => { life -= d; t.material.opacity = life / 0.35; t.scale.setScalar(0.25 * life / 0.35 + 0.05); return life > 0; });
    }
    if ((hitTest && hitTest(body.position)) || gone >= dist) { onArrive(body.position.clone()); return false; }
    return true;
  });
}

// ---------- HUD drawn on a canvas that floats in front of both eyes ----------
const hudCanvas = document.createElement('canvas'); hudCanvas.width = 1024; hudCanvas.height = 150;
const hudTex = new THREE.CanvasTexture(hudCanvas); hudTex.colorSpace = THREE.SRGBColorSpace;
const hud = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.117),
  new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, depthTest: false, depthWrite: false }));
hud.position.set(0, -0.62, -1.5); // small strip low in the view, out of the way hud.renderOrder = 10; hud.visible = false;
head.add(hud);

const bigCanvas = document.createElement('canvas'); bigCanvas.width = 1024; bigCanvas.height = 160;
const bigTex = new THREE.CanvasTexture(bigCanvas); bigTex.colorSpace = THREE.SRGBColorSpace;
const big = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.19),
  new THREE.MeshBasicMaterial({ map: bigTex, transparent: true, depthTest: false, depthWrite: false }));
big.position.set(0, 0.42, -1.5); big.renderOrder = 11; big.visible = false;
head.add(big);
let bigUntil = 0;
function shout(text, color = '#fff', secs = 1.2) {
  const g = bigCanvas.getContext('2d');
  g.clearRect(0, 0, 1024, 160);
  g.font = '800 96px -apple-system, "PingFang TC", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 10; g.strokeStyle = 'rgba(0,0,0,0.7)'; g.strokeText(text, 512, 84);
  g.fillStyle = color; g.fillText(text, 512, 84);
  bigTex.needsUpdate = true; big.visible = true; bigUntil = now() + secs;
}

const flash = new THREE.Mesh(new THREE.PlaneGeometry(4, 4),
  new THREE.MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
flash.position.set(0, 0, -0.6); flash.renderOrder = 9; flash.visible = false; head.add(flash);

function bar(g, x, y, w, h, frac, color, label) {
  g.fillStyle = '#20263d'; g.fillRect(x, y, w, h);
  g.fillStyle = color; g.fillRect(x + 3, y + 3, Math.max(0, (w - 6) * frac), h - 6);
  g.fillStyle = '#fff'; g.font = '700 32px -apple-system, "PingFang TC", sans-serif'; g.textBaseline = 'middle';
  g.fillText(label, x + 12, y + h / 2 + 1);
}
let hudDirty = true;
function drawHud() {
  const g = hudCanvas.getContext('2d');
  g.clearRect(0, 0, 1024, 150);
  g.fillStyle = '#0c1020'; g.beginPath(); g.roundRect(0, 0, 1024, 150, 22); g.fill();
  const foe = G.net ? G.foeHp : G.dummy ? G.dummy.hp : null;
  const foeLabel = G.net ? (G.net.connected ? '對手' : '等對手') : '練習靶';
  bar(g, 14, 12, 330, 56, G.hp / MAX_HP, '#e74c3c', `我 ${Math.round(G.hp)}`);
  bar(g, 352, 12, 320, 56, G.mp / MAX_MP, '#3d7bff', `魔力 ${Math.floor(G.mp)}`);
  bar(g, 680, 12, 330, 56, (foe ?? MAX_HP) / MAX_HP, '#f39c12', `${foeLabel} ${foe !== null ? Math.round(foe) : ''}`);
  g.textBaseline = 'middle'; g.font = '600 34px -apple-system, "PingFang TC", sans-serif';
  const problem = [G.gestureStatus, G.voiceStatus, G.net && !G.net.connected ? G.net.status : '']
    .find((t) => /失敗|沒有|需要|出錯|點一下|不能/.test(t || ''));
  let line, color = '#cfe0ff';
  if (now() < G.msgUntil) { line = G.msg; color = '#ffd36b'; }
  else if (problem) { line = problem; color = '#ff9b8a'; }
  else line = `${now() < G.shieldUntil ? '🛡 ' : ''}手印 ${G.seals.map((x) => x.seal).join('→') || G.sealSeen || '—'}　聽到 ${G.heard ? G.heard.slice(-14) : '—'}`;
  g.fillStyle = color; g.fillText(line, 22, 112);
  hudTex.needsUpdate = true; hudDirty = false;
}
function say(text, secs = 2) { G.msg = text; G.msgUntil = now() + secs; hudDirty = true; }

// ---------- casting ----------
function cast(sp, how) {
  if (G.hp <= 0) return;
  if (G.mp < sp.cost) { say(`魔力不夠（${sp.name} 要 ${sp.cost}）`); return; }
  G.mp -= sp.cost; hudDirty = true;
  shout(sp.name, '#' + new THREE.Color(sp.color).getHexString());
  say(`${how === 'voice' ? '唸咒' : '結印'}：${sp.name}`);
  beep(sp.kind === 'heal' ? 'heal' : 'cast');
  if (sp.kind === 'attack') {
    const dir = forward();
    const from = headPos().addScaledVector(dir, 0.4).add(new THREE.Vector3(0, -0.15, 0));
    const d = G.dummy;
    fly(sp, from, dir, 7, d ? (p) => p.distanceTo(d.obj.position) < 0.55 : null, (p) => {
      burst(p, sp.color);
      if (d && p.distanceTo(d.obj.position) < 0.7) hitDummy(sp.damage);
    });
  } else if (sp.kind === 'shield') {
    raiseShield(sp);
  } else if (sp.kind === 'heal') {
    G.hp = Math.min(MAX_HP, G.hp + sp.amount);
    for (let i = 0; i < 16; i++) {
      const s = glow(sp.color, 0.1);
      s.position.set((Math.random() - 0.5) * 1.2, -0.7 - Math.random() * 0.3, -1.2 - Math.random() * 0.4);
      let life = 1.2;
      addEffect(s, (dt) => { life -= dt; s.position.y += dt * 0.8; s.material.opacity = life / 1.2; return life > 0; }, head);
    }
    sendNet({ t: 'hp', hp: G.hp });
  }
  sendNet({ t: 'cast', id: sp.id });
}

let shieldObj = null;
function raiseShield(sp) {
  G.shieldUntil = now() + (sp.duration || 3);
  if (shieldObj) return;
  const grp = new THREE.Group();
  const fill = new THREE.Mesh(new THREE.CircleGeometry(0.55, 6), new THREE.MeshBasicMaterial({ color: sp.color, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.CircleGeometry(0.55, 6)), new THREE.LineBasicMaterial({ color: 0xcfe2ff }));
  const inner = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.CircleGeometry(0.3, 6)), new THREE.LineBasicMaterial({ color: sp.color }));
  grp.add(fill, edge, inner); grp.position.set(0, -0.05, -0.9);
  shieldObj = grp;
  addEffect(grp, (dt) => {
    grp.rotation.z += dt * 0.6;
    const left = G.shieldUntil - now();
    fill.material.opacity = 0.18 + 0.06 * Math.sin(now() * 10);
    grp.visible = left > 0.5 || Math.sin(now() * 30) > 0; // blink before it ends
    if (left <= 0) { shieldObj = null; return false; }
    return true;
  }, head);
}

// something flying at me; damage when it arrives unless the shield is up
function incoming(sp, fromPos, damage = sp.damage) {
  const target = headPos().add(new THREE.Vector3(0, -0.1, 0));
  const start = fromPos || headPos().addScaledVector(forward(), 6);
  const dir = target.clone().sub(start).normalize();
  fly(sp, start, dir, start.distanceTo(target) - 0.5, null, (p) => {
    if (now() < G.shieldUntil) {
      burst(p, 0xcfe2ff, 18); beep('block'); say(`擋住了 ${sp.name}`); sendNet({ t: 'blocked', id: sp.id });
    } else {
      burst(p, sp.color, 10); beep('hit');
      G.hp = Math.max(0, G.hp - damage); hudDirty = true;
      flash.material.opacity = 0.3; flash.visible = true;
      sendNet({ t: 'hp', hp: G.hp });
      if (G.hp <= 0) knockedOut();
    }
  });
}

function knockedOut() {
  shout('你被打倒了', '#ff6b6b', 2.5);
  sendNet({ t: 'ko' });
  setTimeout(() => { G.hp = MAX_HP; G.mp = MAX_MP; hudDirty = true; sendNet({ t: 'hp', hp: G.hp }); shout('再來一局！', '#ffd36b'); }, 4000);
}

// ---------- practice dummy (when playing alone) ----------
function makeDummy() {
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.04, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffb347 })));
  grp.add(new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.04, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffffff })));
  grp.add(new THREE.Mesh(new THREE.CircleGeometry(0.08, 20), new THREE.MeshBasicMaterial({ color: 0xff4444 })));
  grp.add(glow(0xffb347, 1.2));
  const f = forward(); f.y = 0; f.normalize();
  grp.position.copy(headPos()).addScaledVector(f, 3.2);
  grp.lookAt(headPos());
  const d = { obj: grp, hp: MAX_HP, nextShot: now() + 6 };
  addEffect(grp, () => {
    grp.position.y = 1.6 + Math.sin(now() * 1.3) * 0.12;
    if (d.hp > 0 && now() > d.nextShot) {
      d.nextShot = now() + 9 + Math.random() * 4;
      say('練習靶要攻擊了！開盾擋擋看', 2.5);
      setTimeout(() => incoming(byId.fire, grp.position.clone(), 8), 900);
    }
    return true;
  });
  return d;
}
function hitDummy(dmg) {
  const d = G.dummy; if (!d || d.hp <= 0) return;
  d.hp = Math.max(0, d.hp - dmg); hudDirty = true;
  say(`打中練習靶 −${dmg}`);
  if (d.hp <= 0) {
    shout('打倒練習靶！', '#ffd36b', 2); burst(d.obj.position, 0xffb347, 30);
    d.obj.visible = false;
    setTimeout(() => { d.hp = MAX_HP; d.obj.visible = true; hudDirty = true; }, 3000);
  }
}

// ---------- hand seals with the camera (MediaPipe gesture recognizer) ----------
const gest = { rec: null, cand: '', count: 0, none: 0, last: '', lastT: 0, busy: false };
async function startGestures() {
  try {
    const { FilesetResolver, GestureRecognizer } = await import('./vendor/mediapipe/vision_bundle.js');
    const files = await FilesetResolver.forVisionTasks(new URL('./vendor/mediapipe/wasm', location.href).href);
    gest.rec = await GestureRecognizer.createFromOptions(files, {
      baseOptions: { modelAssetPath: new URL('./vendor/mediapipe/gesture_recognizer.task', location.href).href, delegate: 'CPU' },
      runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    G.gestureStatus = '手印辨識：準備好了，把手舉到眼鏡前面';
  } catch (err) {
    console.warn(err);
    G.gestureStatus = '手印辨識載入失敗：' + (err.message || err);
  }
  hudDirty = true;
  setInterval(gestureTick, 90);
}
let lastStamp = 0;
function gestureTick() {
  const v = LAB.video;
  if (!G.on || !gest.rec || gest.busy || v.readyState < 2 || !v.videoWidth) return;
  gest.busy = true;
  try {
    const stamp = Math.max(lastStamp + 1, performance.now()); lastStamp = stamp;
    const res = gest.rec.recognizeForVideo(v, stamp);
    let best = null;
    LAB.hands = (res.landmarks || []).map((pts) => ({
      x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)),
      y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)), t: now(),
    }));
    for (const hand of res.gestures || []) {
      const c = hand[0];
      if (c && SEAL_OF[c.categoryName] && c.score > 0.55 && (!best || c.score > best.score)) best = c;
    }
    onSealFrame(best ? SEAL_OF[best.categoryName] : '');
  } catch (err) { console.warn(err); }
  gest.busy = false;
}
function onSealFrame(seal) {
  if (seal !== G.sealSeen) { G.sealSeen = seal; hudDirty = true; }
  if (!seal) { if (++gest.none >= 3) gest.last = ''; gest.cand = ''; gest.count = 0; return; }
  gest.none = 0;
  if (seal === gest.cand) gest.count++; else { gest.cand = seal; gest.count = 1; }
  if (gest.count === 3 && seal !== gest.last) registerSeal(seal);
}
function registerSeal(seal) {
  const t = now();
  gest.last = seal;
  G.seals = G.seals.filter((s) => t - s.t < 2.5).concat({ seal, t }).slice(-6);
  beep('seal'); hudDirty = true;
  const seq = G.seals.map((s) => s.seal);
  const hit = [...SPELLS].sort((a, b) => b.seals.length - a.seals.length)
    .find((sp) => sp.seals.length <= seq.length && sp.seals.every((s, i) => s === seq[seq.length - sp.seals.length + i]));
  if (hit) { G.seals = []; cast(hit, 'seal'); }
}

// ---------- spoken spells (the browser's speech recognition) ----------
const voice = { rec: null, want: false, lang: localStorage.getItem('vr-voice-lang') || VOICE_LANG, flip: false, session: 0, used: {}, cool: {} };
function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { G.voiceStatus = '這個瀏覽器不能聽咒語（請用 Safari）'; hudDirty = true; return; }
  voice.want = true;
  const lang = voice.lang === 'auto' ? (voice.flip ? 'en-US' : 'zh-TW') : voice.lang;
  voice.flip = !voice.flip;
  const rec = new SR();
  rec.lang = lang; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 3;
  const session = ++voice.session;
  rec.onstart = () => { G.voiceStatus = `聽咒語中（${lang === 'zh-TW' ? '中文' : 'English'}）`; hudDirty = true; };
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]; const key = session + ':' + i;
      const text = r[0].transcript;
      G.heard = text; hudDirty = true;
      const fresh = text.slice(voice.used[key] || 0);
      let m = matchSpell(fresh, SPELLS);
      if (!m && r.isFinal) for (let a = 1; a < r.length && !m; a++) m = matchSpell(r[a].transcript.slice(voice.used[key] || 0), SPELLS);
      if (m && now() > (voice.cool[m.spell.id] || 0)) {
        voice.used[key] = text.length;
        voice.cool[m.spell.id] = now() + 0.8;
        cast(m.spell, 'voice');
      }
    }
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { voice.want = false; G.voiceStatus = '沒有麥克風或語音辨識權限（設定 > Safari > 麥克風）'; }
    else if (e.error === 'network') G.voiceStatus = '聽咒語需要網路';
    else if (e.error !== 'no-speech' && e.error !== 'aborted') G.voiceStatus = '聽咒語出錯：' + e.error;
    hudDirty = true;
  };
  rec.onend = () => {
    if (voice.rec !== rec) return;
    voice.rec = null;
    if (!voice.want || !G.on) return;
    setTimeout(() => {
      try { startVoice(); } catch { G.voiceStatus = '點一下螢幕繼續聽咒語'; hudDirty = true; }
    }, 250);
  };
  voice.rec = rec;
  try { rec.start(); } catch (err) { voice.rec = null; G.voiceStatus = '點一下螢幕開始聽咒語'; hudDirty = true; }
}

// ---------- two players (PeerJS: free public matchmaking server, then phone to phone) ----------
function loadScript(src) {
  return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
}
function sendNet(msg) { if (G.net && G.net.conn && G.net.connected) G.net.conn.send(msg); }
async function startNet(code) {
  G.net = { status: `連線中，房間 ${code}`, connected: false, conn: null };
  hudDirty = true;
  try { await loadScript('./vendor/peerjs/peerjs.min.js'); } catch { G.net.status = '對戰元件載入失敗'; return; }
  const hostId = 'vrlab-magic-room-' + code;
  const attach = (conn) => {
    G.net.conn = conn;
    conn.on('open', () => {
      G.net.connected = true; G.net.status = `已連線，房間 ${code}`; hudDirty = true;
      shout('對手加入了！', '#7dffb0'); conn.send({ t: 'hp', hp: G.hp });
    });
    conn.on('data', onNet);
    conn.on('close', () => { G.net.connected = false; G.net.status = '對手離開了'; G.foeHp = null; hudDirty = true; });
  };
  const host = new window.Peer(hostId);
  host.on('open', () => { G.net.status = `等對手加入，房間 ${code}`; hudDirty = true; });
  host.on('connection', (conn) => { if (G.net.connected) { conn.close(); return; } attach(conn); });
  host.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      // someone is already waiting in this room: join them
      host.destroy();
      const guest = new window.Peer();
      guest.on('open', () => attach(guest.connect(hostId, { reliable: true })));
      guest.on('error', (e2) => { G.net.status = '連線失敗：' + e2.type; hudDirty = true; });
    } else { G.net.status = '連線失敗：' + err.type; hudDirty = true; }
  });
}
function onNet(m) {
  if (!m || typeof m !== 'object') return;
  const sp = byId[m.id];
  if (m.t === 'cast' && sp) {
    if (sp.kind === 'attack') { say(`對手放出 ${sp.name}！`); setTimeout(() => incoming(sp), 150); }
    else say(`對手用了 ${sp.name}`);
  } else if (m.t === 'hp' && typeof m.hp === 'number') { G.foeHp = Math.max(0, Math.min(MAX_HP, m.hp)); hudDirty = true; }
  else if (m.t === 'blocked' && sp) say(`你的 ${sp.name} 被擋下了`);
  else if (m.t === 'ko') shout('你贏了！', '#ffd36b', 2.5);
}

// ---------- start ----------
async function startGame() {
  if (G.on) return;
  G.on = true;
  try { actx = new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { /* sound is optional */ }
  const code = ($('roomCode').value || '').replace(/\D/g, '');
  await LAB.start(2); // asks for motion first, then the camera (same order that already works)
  startVoice(); // if Safari wants a fresh tap for the microphone, a tap on the screen starts it
  LAB.things.visible = false;
  hud.visible = true;
  if (code) startNet(code); else G.dummy = makeDummy();
  shout('結印或唸咒施法', '#ffffff', 2.5);
  startGestures();
}

LAB.onTap.push(() => { if (G.on && voice.want && !voice.rec) startVoice(); });
let hudTimer = 0;
LAB.onFrame.push((t, dt) => {
  if (!G.on) return;
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (!e.update(dt)) { e.parent.remove(e.obj); effects.splice(i, 1); }
  }
  if (G.mp < MAX_MP) { G.mp = Math.min(MAX_MP, G.mp + MP_PER_SEC * dt); }
  if (flash.visible) { flash.material.opacity = Math.max(0, flash.material.opacity - dt * 1.2); flash.visible = flash.material.opacity > 0; }
  if (big.visible && now() > bigUntil) big.visible = false;
  hudTimer += dt;
  if (hudTimer > 0.12 && (hudDirty || G.mp < MAX_MP)) { hudTimer = 0; drawHud(); }
});

addStartUi();
if (location.hash === '#game-demo') { $('roomCode').value = ''; startGame(); }
