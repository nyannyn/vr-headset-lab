// 魔法對戰：hand seals seen by the back camera and spoken spell words both cast spells.
// Runs on top of the camera passthrough view from headset.js (window.__lab).
import { SPELLS, VOICE_LANG } from './spells.js?v=1215-1705';
import { matchSpell } from './voice.js?v=1215-1705';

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
const place = {
  eyeCm: Number(localStorage.getItem('vr-eye-cm')) || 120, // sitting at a desk; standing is about 160
  surface: localStorage.getItem('vr-surface') || 'auto',
  deskCm: 75,
};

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
    <div class="row"><label>眼睛離地高度 <span id="eyeHVal"></span></label>
      <input type="range" id="eyeH" min="90" max="190" step="5"></div>
    <div class="row"><label>練習靶放在</label>
      <select id="surface">
        <option value="auto">自動（看到桌子就放桌上）</option>
        <option value="desk">桌面（高 75 公分）</option>
        <option value="floor">地板</option>
      </select></div>
    <div class="row"><label>聽咒語的語言</label>
      <select id="voiceLang">
        <option value="zh-TW">中文（也聽得懂簡單英文）</option>
        <option value="en-US">English</option>
        <option value="auto">中英輪流</option>
      </select></div>
    <table style="width:100%;font-size:13px;border-collapse:collapse;margin-top:6px">
      <tr style="color:#9ab"><td>法術</td><td>手印</td><td>可以唸</td></tr>
      ${SPELLS.map((s) => `<tr><td style="padding:3px 0">${s.name}</td><td>${s.seals.length ? s.seals.join(' → ') : s.gesture === 'point' ? '食指指出去停 0.3 秒（一直指就一直射）' : '握拳往前推（或握住 0.8 秒）'}</td>
        <td style="color:#cde">${s.voice.slice(0, 3).join('、')}…</td></tr>`).join('')}
    </table>
    <div class="note" style="font-size:12px;color:#9ab;margin-top:6px">
      手印：拳＝握拳、掌＝張開手、指＝食指伸直、剪＝比 V、讚＝大拇指朝上、倒＝大拇指朝下、愛＝大拇指食指小指伸直。<br>
      沒在結印的時候，食指指出去就是雷射光；結印到一半輪到「指」時才算手印。<br>
      每個手印停一下再換下一個。全部咒語在 spells.js，可以自己加。</div>`;
  $('panel').insertBefore(sec, $('panel').lastElementChild);
  $('voiceLang').value = lang;
  $('eyeH').value = place.eyeCm; $('eyeHVal').textContent = place.eyeCm + ' 公分';
  $('eyeH').addEventListener('input', (e) => { place.eyeCm = Number(e.target.value); $('eyeHVal').textContent = place.eyeCm + ' 公分'; localStorage.setItem('vr-eye-cm', place.eyeCm); head.position.y = place.eyeCm / 100; });
  $('surface').value = place.surface;
  $('surface').addEventListener('change', (e) => { place.surface = e.target.value; localStorage.setItem('vr-surface', place.surface); });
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
const hud = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.091),
  new THREE.MeshBasicMaterial({ map: hudTex, transparent: true, depthTest: false, depthWrite: false }));
hud.position.set(0, -0.5, -1.5); // small strip low in the view, out of the way hud.renderOrder = 10; hud.visible = false;
hud.layers.set(LAB.UI_LAYER); head.add(hud);

const bigCanvas = document.createElement('canvas'); bigCanvas.width = 1024; bigCanvas.height = 160;
const bigTex = new THREE.CanvasTexture(bigCanvas); bigTex.colorSpace = THREE.SRGBColorSpace;
const big = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.109),
  new THREE.MeshBasicMaterial({ map: bigTex, transparent: true, depthTest: false, depthWrite: false }));
big.position.set(0, 0.45, -1.5); big.renderOrder = 11; big.visible = false; big.layers.set(LAB.UI_LAYER); // high up, away from the target
head.add(big);
let bigUntil = 0;
function shout(text, color = '#fff', secs = 1.2) {
  const g = bigCanvas.getContext('2d');
  g.clearRect(0, 0, 1024, 160);
  g.font = '800 96px -apple-system, "PingFang TC", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 10; g.strokeStyle = 'rgba(0,0,0,0.7)'; g.strokeText(text, 512, 84, 1000);
  g.fillStyle = color; g.fillText(text, 512, 84, 1000);
  bigTex.needsUpdate = true; big.visible = true; bigUntil = now() + secs;
}

const flash = new THREE.Mesh(new THREE.PlaneGeometry(4, 4),
  new THREE.MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
flash.position.set(0, 0, -0.6); flash.renderOrder = 9; flash.visible = false; flash.layers.set(LAB.UI_LAYER); head.add(flash);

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
  G.gestureStatus = visionStatus();
  const problem = [G.gestureStatus, G.voiceStatus, G.net && !G.net.connected ? G.net.status : '']
    .find((t) => /失敗|沒有|需要|出錯|點一下|不能/.test(t || ''));
  let line, color = '#cfe0ff';
  if (now() < G.msgUntil) { line = G.msg; color = '#ffd36b'; }
  else if (problem) { line = problem; color = '#ff9b8a'; }
  else if (beam.on) { line = `🔴 ${beam.sp.name}${beam.power ? ' ×2' : ''}　手放下就停（每秒 −${beam.sp.perSec} 魔力）`; color = '#ff8fa3'; }
  else if (G.seals.length && now() - G.seals.at(-1).t < SEQ_SECS) {
    // seal progress: what was made, then what comes next
    line = `${G.seals.map((x) => x.seal + '✓').join('→')}　下一個：${nextHints().join('　') || '沒有這個組合，重來'}`;
    color = '#7dffb0';
  } else line = `${now() < G.shieldUntil ? '🛡 ' : ''}${G.powerUntil > now() ? '⚡×2 ' : ''}手印 ${G.sealSeen || '—'}　聽到 ${G.heard ? G.heard.slice(-14) : '—'}`;
  const inv = Object.entries(LAB.inventory || {}).slice(-4).map(([icon, n]) => `${icon}${n}`).join(' ');
  const bag = inv || G.xp ? `🎒${inv}${G.xp ? ` ✨${G.xp}` : ''}` : '';
  g.textAlign = 'right'; g.fillStyle = '#ffd36b'; g.fillText(bag, 1002, 112, 330); g.textAlign = 'left';
  g.fillStyle = color; g.fillText(line, 22, 112, bag ? 640 : 980);
  hudTex.needsUpdate = true; hudDirty = false;
}
function say(text, secs = 2) { G.msg = text; G.msgUntil = now() + secs; hudDirty = true; }

// ---------- casting ----------
function cast(sp, how) {
  if (G.hp <= 0) return;
  if (sp.kind === 'beam') { startBeam(sp, how, 1.5); return; } // spoken: shoot straight ahead for a moment
  if (G.mp < sp.cost) { say(`魔力不夠（${sp.name} 要 ${sp.cost}）`); return; }
  G.mp -= sp.cost; hudDirty = true;
  const power = sp.kind === 'attack' && now() < G.powerUntil; // milk or a drink: this attack hits twice as hard
  if (power) G.powerUntil = 0;
  const dmg = sp.damage * (power ? 2 : 1);
  shout(power ? `⚡${sp.name} ×2` : sp.name, '#' + new THREE.Color(sp.color).getHexString());
  say(`${how === 'voice' ? '唸咒' : '結印'}：${sp.name}`);
  beep(sp.kind === 'heal' ? 'heal' : 'cast');
  if (sp.kind === 'attack') {
    const dir = forward();
    const from = headPos().addScaledVector(dir, 0.4).add(new THREE.Vector3(0, -0.15, 0));
    const d = G.dummy;
    fly(sp, from, dir, 7, d && d.placed ? (p) => p.distanceTo(d.center()) < 0.22 : null, (p) => {
      burst(p, sp.color);
      if (d && d.placed && p.distanceTo(d.center()) < 0.3) hitDummy(dmg);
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
  sendNet({ t: 'cast', id: sp.id, dmg });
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
      flash.material.color.set(0xff0000); flash.material.opacity = 0.3; flash.visible = true;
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
// name tag that floats above the practice target
function dummyPlate(d) {
  const g = d.plateCanvas.getContext('2d');
  g.clearRect(0, 0, 512, 128);
  g.fillStyle = 'rgba(12,14,28,0.92)'; g.beginPath(); g.roundRect(4, 4, 504, 120, 18); g.fill();
  g.lineWidth = 4; g.strokeStyle = d.charging ? '#ff5a4a' : '#ffb347'; g.stroke();
  g.textBaseline = 'middle'; g.font = '800 46px -apple-system, "PingFang TC", sans-serif';
  g.fillStyle = d.charging ? '#ff7a6b' : '#ffb347';
  g.fillText(d.charging ? '⚠ 練習靶 要攻擊了' : '🎯 練習靶', 22, 42);
  g.fillStyle = '#20263d'; g.fillRect(22, 80, 468, 28);
  g.fillStyle = '#f39c12'; g.fillRect(25, 83, 462 * d.hp / MAX_HP, 22);
  g.fillStyle = '#fff'; g.font = '700 22px -apple-system, sans-serif'; g.fillText(`HP ${Math.round(d.hp)}`, 32, 95);
  d.plateTex.needsUpdate = true;
}
// a small training post (about 40 cm tall) that stands on the desk or the floor
const TARGET_H = 0.3; // height of the bullseye above the surface, meters
function shadowTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(0,0,0,0.55)'); r.addColorStop(0.6, 'rgba(0,0,0,0.25)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); return t;
}
function makeDummy() {
  const grp = new THREE.Group();
  const wood = new THREE.MeshBasicMaterial({ color: 0x8a5a33, transparent: true });
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.17, 32), new THREE.MeshBasicMaterial({ map: shadowTex(), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.003; grp.add(shadow);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.025, 24), new THREE.MeshBasicMaterial({ color: 0x5b3a22 }));
  base.position.y = 0.0125; grp.add(base);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, TARGET_H, 10), wood);
  pole.position.y = TARGET_H / 2; grp.add(pole);
  const face = new THREE.Group(); face.position.y = TARGET_H; grp.add(face);
  face.add(new THREE.Mesh(new THREE.CircleGeometry(0.1, 32), new THREE.MeshBasicMaterial({ color: 0xf4efe6 })));
  for (const [r, col] of [[0.1, 0xd9452b], [0.065, 0xf4efe6], [0.035, 0xd9452b]]) {
    const ringM = new THREE.Mesh(new THREE.RingGeometry(r - 0.015, r, 32), new THREE.MeshBasicMaterial({ color: col }));
    ringM.position.z = 0.002; face.add(ringM);
  }
  const halo = glow(0xffb347, 0.32); halo.position.z = -0.01; face.add(halo);
  const plateCanvas = document.createElement('canvas'); plateCanvas.width = 512; plateCanvas.height = 128;
  const plateTex = new THREE.CanvasTexture(plateCanvas); plateTex.colorSpace = THREE.SRGBColorSpace;
  const plate = new THREE.Sprite(new THREE.SpriteMaterial({ map: plateTex, depthTest: false, depthWrite: false, transparent: true }));
  plate.scale.set(0.32, 0.08, 1); plate.position.set(0, TARGET_H + 0.17, 0); plate.renderOrder = 8; grp.add(plate);
  const orb = glow(0xff5a2a, 0.05); orb.visible = false; orb.position.z = 0.05; face.add(orb);
  const d = { obj: grp, hp: MAX_HP, nextShot: Infinity, charging: false, plateCanvas, plateTex, placed: false,
    center: () => face.getWorldPosition(new THREE.Vector3()) };
  dummyPlate(d);
  grp.visible = false;
  addEffect(grp, () => {
    // always turn to face the player, but stay standing on its surface
    const hp = headPos(); grp.lookAt(hp.x, grp.position.y, hp.z);
    if (G.placing) {
      const hit = surfaceHit();
      grp.visible = !!hit;
      if (hit) grp.position.copy(hit);
      grp.traverse((c) => { if (c.material && !c.isSprite && c !== shadow) { c.material.transparent = true; c.material.opacity = 0.5; } });
      return true;
    }
    const left = d.nextShot - now();
    if (d.hp > 0 && left < 2 && !d.charging) {
      // 2 seconds of warning: red tag, growing fire ball, big text
      d.charging = true; dummyPlate(d);
      shout('⚠ 練習靶要攻擊了！唸「Protego」或比 拳→掌 開盾', '#ff7a6b', 2);
      say('練習靶在蓄力，快開盾', 2);
      beep('seal');
    }
    if (d.charging) {
      orb.visible = true; orb.scale.setScalar(0.05 + 0.25 * (1 - Math.max(0, left) / 2));
      halo.material.color.set(Math.sin(now() * 20) > 0 ? 0xff3b2a : 0xffb347);
    }
    if (d.hp > 0 && left <= 0) {
      d.charging = false; orb.visible = false; halo.material.color.set(0xffb347); dummyPlate(d);
      d.nextShot = now() + 10 + Math.random() * 4;
      incoming(byId.fire, d.center(), 8);
    }
    return true;
  });
  return d;
}
// where the red dot's line of sight meets the desk or the floor (there is no real depth sensing in the browser,
// so the surface height comes from the eye height setting)
const MIN_TARGET_DIST = 1.0; // meters: the target never sits closer than this
function surfaceHit() {
  const dir = forward(), hp = headPos();
  if (dir.y > -0.08) return null; // looking level or up: no surface to put it on
  const at = (y) => hp.clone().addScaledVector(dir, (hp.y - y) / -dir.y);
  const desk = at(place.deskCm / 100), floor = at(0);
  const flat = (p) => Math.hypot(p.x - hp.x, p.z - hp.z);
  let surf = place.surface;
  if (surf === 'auto') {
    const c = LAB.centerInImage ? LAB.centerInImage() : null;
    const t = (LAB.tables || []).find((b) => now() - b.t < 3 && c && c.u > b.x0 && c.u < b.x1 && c.v > b.y0 && c.v < b.y1);
    surf = t || flat(desk) < 1.6 ? 'desk' : 'floor';
  }
  const p = surf === 'desk' ? desk : floor;
  const d = flat(p);
  if (d > 6) return null;
  if (d < MIN_TARGET_DIST) { // too close fills the whole view: push it out to 1 m along the same direction
    const k = MIN_TARGET_DIST / Math.max(d, 0.01);
    p.x = hp.x + (p.x - hp.x) * k; p.z = hp.z + (p.z - hp.z) * k;
    if (d < 0.05) { p.x = hp.x + dir.x * MIN_TARGET_DIST; p.z = hp.z - MIN_TARGET_DIST; }
  }
  return p;
}
function startPlacing() {
  G.placing = true; G.placeUntil = now() + 10;
  say('看著桌面或地板，點一下螢幕放練習靶', 10);
}
function finishPlacing() {
  const d = G.dummy; const hit = surfaceHit();
  if (!hit) { say('往下看桌面或地板，再點一下', 3); return; }
  G.placing = false; d.obj.position.copy(hit); d.obj.visible = true; d.placed = true;
  d.obj.traverse((c) => { if (c.material && c.material.opacity === 0.5) c.material.opacity = 1; });
  d.nextShot = now() + 8;
  say('放好了！點一下螢幕可以換位置', 3);
  burst(hit.clone().add(new THREE.Vector3(0, 0.05, 0)), 0xffb347, 12);
}
function hitDummy(dmg) {
  const d = G.dummy; if (!d || d.hp <= 0) return;
  d.hp = Math.max(0, d.hp - dmg); hudDirty = true; dummyPlate(d);
  say(`打中練習靶 −${dmg}`);
  if (d.hp <= 0) {
    shout('打倒練習靶！', '#ffd36b', 2); burst(d.center(), 0xffb347, 30);
    d.obj.visible = false; d.charging = false;
    setTimeout(() => { d.hp = MAX_HP; d.obj.visible = d.placed; d.nextShot = now() + 8; dummyPlate(d); hudDirty = true; }, 3000);
  }
}

// ---------- hand seals with the camera (vision.js runs the recognizer off the main thread) ----------
const V = LAB.vision;
const gest = { cand: '', candT: 0, last: '', noneT: 0, fistT: 0, fistSize: [], punchT: 0 };
const SEAL_HOLD = 0.18;   // a seal counts once it is held this long
const SEQ_SECS = 4;       // a whole seal sequence must be done within this many seconds
const PUNCH = SPELLS.find((sp) => sp.gesture === 'punch');
function startGestures() {
  V.wantHands = true; V.start();
}
function visionStatus() {
  if (V.state === 'ready') return '手印辨識：準備好了';
  if (V.state === 'failed') return '手印辨識載入失敗：' + V.error;
  return '手印辨識載入中…';
}
V.onHands.push((hands, q) => {
  if (!G.on) return;
  const t = now();
  // a pointing index finger is the laser, unless a seal sequence is waiting for 指 next
  const pointer = hands.find(isPointing);
  const wantsSeal = nextSeals().includes('指');
  if (pointer && !wantsSeal) {
    laserFrame(pointer, q, t);
    onSealFrame('', t);
    return;
  }
  laserFrame(null, q, t);
  let best = null;
  for (const h of hands) if (SEAL_OF[h.gesture] && h.score > 0.55 && (!best || h.score > best.score)) best = h;
  if (pointer && wantsSeal) best = { gesture: 'Pointing_Up', score: 1 }; // pointing forward counts as 指 here
  if (best) LAB.visionQuietUntil = t + 1.2; // hands first while a seal is being made
  punchCheck(hands.find((h) => h.gesture === 'Closed_Fist' && h.score > 0.5), t);
  onSealFrame(best ? SEAL_OF[best.gesture] : '', t);
});

// ---------- laser from the index finger ----------
const LASER = SPELLS.find((sp) => sp.gesture === 'point');
const LASER_HOLD = 0.3;  // point this long before it fires (a quick wave does nothing)
const LASER_GRACE = 0.2; // the beam survives a missed frame or two
const W = (h, k) => new THREE.Vector3(h.world[k * 3], h.world[k * 3 + 1], h.world[k * 3 + 2]);
const P2 = (h, k) => new THREE.Vector2(h.pts[k * 2], h.pts[k * 2 + 1]);
// index straight, middle, ring and little finger folded (3D joints when we have them, else the picture)
function isPointing(h) {
  if (!h) return false;
  const g = h.world ? W : P2;
  const wrist = g(h, 0);
  const out = (tip, pip) => g(h, tip).distanceTo(wrist) > g(h, pip).distanceTo(wrist) * 1.12;
  const folded = (tip, pip) => g(h, tip).distanceTo(wrist) < g(h, pip).distanceTo(wrist) * 1.05;
  const shape = out(8, 6) && folded(12, 10) && folded(16, 14) && folded(20, 18);
  return shape || (h.gesture === 'Pointing_Up' && h.score > 0.55);
}
const beam = { sp: LASER, on: false, candT: 0, lastSeen: 0, coolUntil: 0, until: 0, from: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, -1),
  tick: 0, power: false, how: 'point', obj: null, hitAt: null };
// where the finger points, in the world: from the fingertip, along knuckle -> tip
function aimFromHand(h, q) {
  const quat = q ? new THREE.Quaternion().fromArray(q) : head.quaternion.clone();
  const toDir = LAB.imageToHeadDir || ((u, v) => new THREE.Vector3((u - 0.5) * 1.2, (0.5 - v) * 0.9, -1).normalize());
  const tipDir = toDir(h.pts[16], h.pts[17]).applyQuaternion(quat);
  const from = headPos().addScaledVector(tipDir, 0.45); // fingertip about an arm's length away
  let d;
  if (h.world) {
    const v = W(h, 8).sub(W(h, 5)); // camera axes: x right, y down, z away
    d = new THREE.Vector3(v.x, -v.y, -v.z);
  } else {
    const v = P2(h, 8).sub(P2(h, 5)); // only the picture: guess the part going away from the camera
    const flat = Math.min(1, v.length() / 0.12);
    d = new THREE.Vector3(v.x, -v.y, 0).normalize().multiplyScalar(flat).setZ(-Math.sqrt(Math.max(0, 1 - flat * flat)));
  }
  if (d.lengthSq() < 1e-8) d.set(0, 0, -1);
  d.normalize();
  const k = LAB.arScale || 1; // the 3D view is magnified like the camera picture
  d.x /= k; d.y /= k;
  if (d.z > -0.25) d.z = -0.25; // always shoot away from you
  return { from, dir: d.normalize().applyQuaternion(quat) };
}
function laserFrame(h, q, t) {
  if (!LASER) return;
  if (!h) {
    beam.candT = 0;
    if (beam.on && beam.how === 'point' && t - beam.lastSeen > LASER_GRACE) stopBeam();
    return;
  }
  beam.lastSeen = t;
  const aim = aimFromHand(h, q);
  if (beam.on && beam.how === 'point') { // smooth so the beam does not shake
    beam.from.lerp(aim.from, 0.5); beam.dir.lerp(aim.dir, 0.45).normalize(); return;
  }
  if (!beam.candT) beam.candT = t;
  if (t - beam.candT >= LASER_HOLD && t >= beam.coolUntil && !beam.on) {
    G.seals = [];
    beam.from.copy(aim.from); beam.dir.copy(aim.dir);
    startBeam(LASER, 'point');
  }
}
function beamMesh(color) {
  const grp = new THREE.Group();
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 8, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }));
  const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1, 12, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
  for (const m of [core, outer]) { m.rotation.x = -Math.PI / 2; m.position.z = -0.5; } // along -z, from 0 to -1
  const tipGlow = glow(color, 0.12), hitGlow = glow(color, 0.3);
  grp.add(core, outer, tipGlow, hitGlow);
  grp.userData = { core, outer, tipGlow, hitGlow };
  return grp;
}
function startBeam(sp, how, secs = 0) {
  if (G.hp <= 0 || beam.on) return;
  if (now() < beam.coolUntil) return;
  if (G.mp < sp.cost) { say(`魔力不夠（${sp.name} 要 ${sp.cost}）`); return; }
  G.mp -= sp.cost; hudDirty = true;
  beam.sp = sp; beam.on = true; beam.how = how; beam.tick = 0;
  beam.until = secs ? now() + secs : Infinity;
  beam.power = now() < G.powerUntil; if (beam.power) G.powerUntil = 0;
  if (how !== 'point') { beam.from.copy(headPos().addScaledVector(forward(), 0.4).add(new THREE.Vector3(0, -0.15, 0))); beam.dir.copy(forward()); }
  if (!beam.obj) { beam.obj = beamMesh(sp.color); scene.add(beam.obj); }
  beam.obj.visible = true;
  shout(beam.power ? `⚡${sp.name} ×2` : sp.name, '#' + new THREE.Color(sp.color).getHexString(), 0.8);
  say(how === 'voice' ? `唸咒：${sp.name}` : `${sp.name}：一直指著就一直射`);
  beep('cast');
  sendNet({ t: 'beam', on: true });
}
function stopBeam() {
  if (!beam.on) return;
  beam.on = false; beam.candT = 0; beam.coolUntil = now() + (beam.sp.cooldown || 0.5);
  if (beam.obj) beam.obj.visible = false;
  hudDirty = true;
  sendNet({ t: 'beam', on: false });
}
// where the beam meets the target (a ball around the bullseye), or null
function beamHitDistance(from, dir) {
  const d = G.dummy;
  if (!d || !d.placed || d.hp <= 0 || !d.obj.visible) return null;
  const c = d.center(), r = 0.14;
  const oc = c.clone().sub(from), along = oc.dot(dir);
  if (along < 0) return null;
  const miss2 = oc.lengthSq() - along * along;
  if (miss2 > r * r) return null;
  return along - Math.sqrt(r * r - miss2);
}
function beamFrame(dt) {
  if (!beam.on) return;
  const t = now(), sp = beam.sp;
  if (t > beam.until) { stopBeam(); return; }
  G.mp -= sp.perSec * dt; hudDirty = true;
  if (G.mp <= 0) { G.mp = 0; stopBeam(); say('魔力用完了，雷射停了'); return; }
  const hitD = beamHitDistance(beam.from, beam.dir);
  const len = hitD ?? 8;
  const o = beam.obj, u = o.userData;
  o.position.copy(beam.from);
  o.lookAt(beam.from.clone().sub(beam.dir)); // lookAt turns +z toward the point; the beam runs along -z
  for (const m of [u.core, u.outer]) { m.scale.y = len; m.position.z = -len / 2; }
  const flick = 0.75 + Math.random() * 0.5;
  u.outer.scale.x = u.outer.scale.z = flick;
  u.tipGlow.scale.setScalar(0.1 * flick);
  u.hitGlow.position.set(0, 0, -len); u.hitGlow.visible = hitD !== null; u.hitGlow.scale.setScalar(0.3 * flick);
  beam.tick += dt;
  if (beam.tick >= 0.25) { // damage in small steps while it stays on the target
    const dmg = Math.round(sp.dps * beam.tick * (beam.power ? 2 : 1));
    beam.tick = 0;
    if (hitD !== null) { hitDummy(dmg); burst(beam.from.clone().addScaledVector(beam.dir, hitD), sp.color, 4); }
    if (G.net && G.net.connected && beam.dir.angleTo(forward()) < THREE.MathUtils.degToRad(30)) sendNet({ t: 'beamhit', dmg });
  }
}
// one-move attack: a fist pushed forward (it shrinks in the camera picture), or a fist held still
function punchCheck(fist, t) {
  if (!PUNCH) return;
  if (!fist) { gest.fistT = 0; gest.fistSize = []; return; }
  const P = fist.pts;
  const size = Math.hypot(P[0] - P[18], P[1] - P[19]); // wrist to middle knuckle
  if (!gest.fistT) gest.fistT = t;
  gest.fistSize = gest.fistSize.filter((s) => t - s.t < 0.45).concat({ t, size });
  const biggest = Math.max(...gest.fistSize.map((s) => s.size));
  const pushed = gest.fistSize.length >= 3 && size < biggest * 0.75;
  const onlyFist = G.seals.every((s) => s.seal === '拳') && t - (G.seals.at(-1)?.t ?? t) < SEQ_SECS;
  const held = t - gest.fistT > 0.8 && onlyFist;
  if ((pushed || held) && t - gest.punchT > 0.7) {
    gest.punchT = t; gest.fistT = t + 0.5; gest.fistSize = [];
    G.seals = []; cast(PUNCH, pushed ? 'punch' : 'seal');
  }
}
function onSealFrame(seal, t) {
  if (seal !== G.sealSeen) { G.sealSeen = seal; hudDirty = true; }
  if (!seal) { if (!gest.noneT) gest.noneT = t; if (t - gest.noneT > 0.25) gest.last = ''; gest.cand = ''; return; }
  gest.noneT = 0;
  if (seal !== gest.cand) { gest.cand = seal; gest.candT = t; }
  if (t - gest.candT >= SEAL_HOLD && seal !== gest.last) registerSeal(seal);
}
// which seals would carry an unfinished sequence on (empty when nothing is in progress)
function nextSeals() {
  const t = now();
  const seq = G.seals.filter((s) => t - s.t < SEQ_SECS).map((s) => s.seal);
  if (!seq.length) return [];
  const out = [];
  for (const sp of SPELLS) {
    if (sp.seals.length < 2) continue;
    for (let k = Math.min(seq.length, sp.seals.length - 1); k >= 1; k--) {
      if (sp.seals.slice(0, k).every((x, i) => x === seq[seq.length - k + i])) { out.push(sp.seals[k]); break; }
    }
  }
  return out;
}
// what to do next: for each spell whose seals start the way the player has gone so far
function nextHints() {
  const seq = G.seals.map((s) => s.seal);
  const out = [];
  for (const sp of SPELLS) {
    if (sp.seals.length < 2) continue;
    for (let k = Math.min(seq.length, sp.seals.length - 1); k >= 1; k--) {
      if (sp.seals.slice(0, k).every((x, i) => x === seq[seq.length - k + i])) { out.push(`${sp.seals[k]}＝${sp.name}`); break; }
    }
  }
  if (seq.at(-1) === '拳' && PUNCH) out.push(`推出去＝${PUNCH.name}`);
  return out.slice(0, 3);
}
function registerSeal(seal) {
  const t = now();
  gest.last = seal;
  G.seals = G.seals.filter((s) => t - s.t < SEQ_SECS).concat({ seal, t }).slice(-6);
  beep('seal'); hudDirty = true;
  const seq = G.seals.map((s) => s.seal);
  const hit = SPELLS.filter((sp) => sp.seals.length >= 2).sort((a, b) => b.seals.length - a.seals.length)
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
    const dmg = Number.isFinite(m.dmg) ? Math.max(0, Math.min(sp.damage * 2, m.dmg)) : sp.damage;
    if (sp.kind === 'attack') { say(`對手放出 ${sp.name}！`); setTimeout(() => incoming(sp, null, dmg), 150); }
    else say(`對手用了 ${sp.name}`);
  } else if (m.t === 'hp' && typeof m.hp === 'number') { G.foeHp = Math.max(0, Math.min(MAX_HP, m.hp)); hudDirty = true; }
  else if (m.t === 'blocked' && sp) say(`你的 ${sp.name} 被擋下了`);
  else if (m.t === 'beam') say(m.on ? '對手的雷射光來了，快開盾' : '對手的雷射停了');
  else if (m.t === 'beamhit' && LASER) {
    const dmg = Number.isFinite(m.dmg) ? Math.max(0, Math.min(12, m.dmg)) : 5;
    const from = headPos().addScaledVector(forward(), 5);
    if (now() < G.shieldUntil) { burst(headPos().addScaledVector(forward(), 0.9), 0xcfe2ff, 4); }
    else {
      G.hp = Math.max(0, G.hp - dmg); hudDirty = true; burst(from, LASER.color, 4);
      flash.material.color.set(0xff0000); flash.material.opacity = 0.2; flash.visible = true;
      sendNet({ t: 'hp', hp: G.hp });
      if (G.hp <= 0) knockedOut();
    }
  }
  else if (m.t === 'ko') shout('你贏了！', '#ffd36b', 2.5);
}

// ---------- collecting things the camera recognised (labels.js) ----------
G.xp = 0;
G.powerUntil = 0; G.regen = []; // regen: [{perSec, until}]
(LAB.onCollect ||= []).push((eff, info) => {
  if (!G.on) return false;
  if (eff.hp && eff.hot) G.regen.push({ perSec: eff.hp / eff.hot, until: now() + eff.hot });
  else if (eff.hp) G.hp = Math.min(MAX_HP, G.hp + eff.hp);
  if (eff.mp) G.mp = Math.min(MAX_MP, G.mp + eff.mp);
  if (eff.xp) G.xp += eff.xp;
  if (eff.buff === 'power') { G.powerUntil = now() + 15; shout('⚡ 下一招威力 ×2', '#ffd36b', 1.6); }
  flash.material.color.set(0x7dffb0); flash.material.opacity = 0.22; flash.visible = true; // green: something good
  beep('heal'); say(`收集到 ${info[1]}`); hudDirty = true;
  sendNet({ t: 'hp', hp: G.hp });
  return true;
});

// ---------- start ----------
async function startGame() {
  if (G.on) return;
  G.on = true;
  LAB.useUiLayer();
  const hint = document.getElementById('tapHint'); if (hint) hint.textContent = '點一下：放練習靶 · 按住：設定面板';
  try { actx = new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { /* sound is optional */ }
  const code = ($('roomCode').value || '').replace(/\D/g, '');
  await LAB.start(2); // asks for motion first, then the camera (same order that already works)
  startVoice(); // if Safari wants a fresh tap for the microphone, a tap on the screen starts it
  LAB.things.visible = false;
  hud.visible = true;
  head.position.y = place.eyeCm / 100;
  LAB.tapOpensPanel = false; // in the game a tap places the target; press and hold opens settings
  if (code) startNet(code); else { G.dummy = makeDummy(); startPlacing(); }
  shout('結印或唸咒施法', '#ffffff', 2.5);
  startGestures();
}

LAB.onTap.push(() => {
  if (!G.on) return;
  if (voice.want && !voice.rec) startVoice();
  if (G.dummy) { if (G.placing) finishPlacing(); else startPlacing(); }
});
let hudTimer = 0;
LAB.onFrame.push((t, dt) => {
  if (!G.on) return;
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (!e.update(dt)) { e.parent.remove(e.obj); effects.splice(i, 1); }
  }
  if (G.mp < MAX_MP && !beam.on) { G.mp = Math.min(MAX_MP, G.mp + MP_PER_SEC * dt); }
  beamFrame(dt);
  if (G.regen.length) { // food heals a little every frame for a few seconds
    const t2 = now();
    for (const r of G.regen) if (t2 < r.until && G.hp > 0) G.hp = Math.min(MAX_HP, G.hp + r.perSec * dt);
    G.regen = G.regen.filter((r) => t2 < r.until); hudDirty = true;
    if (!G.regen.length) sendNet({ t: 'hp', hp: G.hp });
  }
  if (G.powerUntil && now() > G.powerUntil) { G.powerUntil = 0; hudDirty = true; }
  if (G.placing && now() > G.placeUntil && surfaceHit()) finishPlacing(); // place it by itself if nobody taps
  if (flash.visible) { flash.material.opacity = Math.max(0, flash.material.opacity - dt * 1.2); flash.visible = flash.material.opacity > 0; }
  if (big.visible && now() > bigUntil) big.visible = false;
  hudTimer += dt;
  if (hudTimer > 0.12 && (hudDirty || G.mp < MAX_MP)) { hudTimer = 0; drawHud(); }
});

addStartUi();
if (location.hash === '#game-demo') { $('roomCode').value = ''; startGame(); }
