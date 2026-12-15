// 視覺辨識管理（主執行緒這邊）：
// - 每一張新的相機畫面縮成一張小圖，交給背景執行緒，同一張圖給手勢、物件、動態三個用
// - 背景執行緒忙的時候不送新圖（不排隊、不堆積），所以永遠處理最新的畫面
// - 物件辨識只在「畫面變了」的時候才跑（頭轉了、有東西在動、或很久沒看了），中間靠陀螺儀讓名牌固定在原位
// - 手部遮罩直接把 21 個點交給顯示卡畫，不在 CPU 上畫圖
// - 背景執行緒在這支手機上跑不起來時，自動改回主執行緒
const LAB = window.__lab;
const { head, video, uniforms } = LAB;
const now = () => performance.now() / 1000;
const base = new URL('./', location.href).href;
const FRAME_W = 384; // the hand model looks at a 224 px crop, the object model at 320 px: 384 wide covers both

const settings = {
  worker: localStorage.getItem('vr-ml-worker') !== 'off',
  gpu: localStorage.getItem('vr-ml-gpu') === 'on',
};
const V = LAB.vision = {
  hands: [], handsT: 0,      // latest hands: {pts Float32Array(42), x0..y1, gesture, score}
  onHands: [], onDets: [], onBlobs: [],
  wantHands: false, wantDet: false,
  detGate: () => true,       // labels.js decides when the scene changed enough to look again
  minScore: 0.55,
  state: 'off', where: '', info: {}, error: '',
  stats: { handN: 0, detN: 0, handHz: 0, detHz: 0, ms: {}, lag: 0 },
};

// ---------- one small picture per new camera frame ----------
const fc = document.createElement('canvas');
const fctx = fc.getContext('2d', { willReadFrequently: false });
let newFrame = true;
if (video.requestVideoFrameCallback) {
  const onVF = () => { newFrame = true; video.requestVideoFrameCallback(onVF); };
  video.requestVideoFrameCallback(onVF);
} else {
  let lastT = -1; LAB.onFrame.push(() => { if (video.currentTime !== lastT) { lastT = video.currentTime; newFrame = true; } });
}
function grab() {
  const w = FRAME_W, h = Math.round(FRAME_W * video.videoHeight / video.videoWidth);
  if (fc.width !== w || fc.height !== h) { fc.width = w; fc.height = h; }
  fctx.drawImage(video, 0, 0, w, h);
  return fc;
}

// ---------- the worker, or the same code on this thread ----------
let frameErrors = 0;
let worker = null, core = null, busy = false, sentAt = 0, sentQ = null, detAsked = false;
function fail(msg) {
  V.error = msg; console.warn('vision:', msg);
  if (V.where === 'worker') { // fall back to the main thread once
    try { worker.terminate(); } catch { /* gone */ }
    worker = null; V.state = 'off'; busy = false; detAsked = false;
    LAB.toast('背景辨識在這支手機跑不起來，改用一般模式', 3000);
    startMain();
  } else { V.state = 'failed'; }
}
function startWorker() {
  V.where = 'worker'; V.state = 'loading';
  try { worker = new Worker(new URL('./vision-worker.js?v=1215-1705', location.href), { type: 'module' }); }
  catch (err) { fail('worker: ' + err.message); return; }
  const timer = setTimeout(() => { if (V.state === 'loading') fail('worker timeout'); }, 30000);
  worker.onerror = (e) => { clearTimeout(timer); fail('worker error ' + (e.message || '')); };
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ready') { clearTimeout(timer); V.state = 'ready'; V.info = m.info; }
    else if (m.type === 'detReady') { V.info = m.info; V.detReady = true; }
    else if (m.type === 'result') { V.info = m.info; frameErrors = 0; handle(m); }
    else if (m.type === 'error') {
      busy = false;
      if (m.stage === 'init') { clearTimeout(timer); fail(m.msg); }
      else if (m.stage === 'det') { V.detFailed = true; LAB.toast('物件辨識載入失敗：' + m.msg, 4000); }
      else if (++frameErrors >= 5) fail('frame: ' + m.msg); // keeps failing in the background: use this thread
      else console.warn('vision frame error', m.msg);
    }
  };
  worker.postMessage({ type: 'init', base, gpu: settings.gpu });
}
async function startMain() {
  V.where = 'main'; V.state = 'loading';
  try {
    const { createVision } = await import('./vision-core.js?v=1215-1705');
    core = await createVision({ base, gpu: settings.gpu });
    V.state = 'ready'; V.info = core.info;
  } catch (err) { V.state = 'failed'; V.error = String(err.message || err); }
}
V.start = () => {
  if (V.state !== 'off') return;
  if (settings.worker && typeof Worker !== 'undefined' && typeof createImageBitmap !== 'undefined') startWorker();
  else startMain();
};

// ---------- results ----------
function handle(r) {
  busy = false;
  const t = now();
  V.stats.lag = V.stats.lag ? V.stats.lag * 0.8 + (t - sentAt) * 0.2 : t - sentAt;
  V.stats.ms = r.ms; V.stats.handN++;
  V.hands = r.hands; V.handsT = r.hands.length ? t : V.handsT;
  const q = sentQ; // head rotation when this picture was taken
  V.onHands.forEach((f) => f(r.hands, q));
  if (r.dets) { V.stats.detN++; V.onDets.forEach((f) => f(r.dets, q)); }
  if (r.blobs) V.onBlobs.forEach((f) => f(r.blobs, q));
}
function pump() {
  if (V.state !== 'ready' || busy || !newFrame || video.readyState < 2 || !video.videoWidth) return;
  if (!V.wantHands && !V.wantDet) return;
  if (V.wantDet && !detAsked && !V.detFailed) {
    detAsked = true;
    if (worker) worker.postMessage({ type: 'det', minScore: V.minScore });
    else core.loadDetector(V.minScore).then(() => { V.detReady = true; V.info = core.info; },
      (err) => { V.detFailed = true; LAB.toast('物件辨識載入失敗：' + err.message, 4000); });
  }
  newFrame = false; busy = true; sentAt = now();
  const q = head.quaternion.toArray(); sentQ = q;
  const wantDet = !!(V.wantDet && V.detReady && V.detGate());
  const job = { type: 'frame', stamp: performance.now(), wantDet, q };
  const frame = grab();
  if (worker) {
    createImageBitmap(frame).then((bmp) => worker.postMessage({ ...job, bmp }, [bmp]),
      (err) => { busy = false; fail('bitmap: ' + err.message); });
  } else {
    // same work on this thread, after this frame is drawn
    setTimeout(() => {
      try { handle(core.process(frame, job)); frameErrors = 0; } catch (err) {
        busy = false; console.warn(err);
        if (++frameErrors >= 5) { V.state = 'failed'; V.error = String(err.message || err); }
      }
    }, 0);
  }
}
LAB.onFrame.push(pump);

// ---------- hand mask for the shader (21 points per hand, in camera-picture coordinates) ----------
// 每一幀（不是每次辨識）更新：用前兩次的位置推算手「現在」在哪裡，補上辨識的延遲，再輕微平滑。
// 手的資料太舊（超過 0.25 秒）就不遮，寧可不遮也不要出現殘影。
const pts = uniforms.handPts.value, boxes = uniforms.handBox.value, wid = uniforms.handWid.value, cols = uniforms.handCol.value;
let occlude = localStorage.getItem('vr-occlude') !== 'off';
const track = []; // per hand: { cur, prev, tCur, tPrev, show (smoothed points), col }
function matchHands(hands, t) {
  const next = [];
  for (const h of hands.slice(0, 2)) {
    let best = null, bd = 0.15; // the same hand if its wrist is close to where it was
    for (const o of track) {
      if (next.includes(o)) continue;
      const d = Math.hypot(o.cur[0] - h.pts[0], o.cur[1] - h.pts[1]);
      if (d < bd) { best = o; bd = d; }
    }
    if (best) { best.prev = best.cur; best.tPrev = best.tCur; best.cur = h.pts; best.tCur = t; }
    else best = { cur: h.pts, prev: null, tCur: t, tPrev: 0, show: Float32Array.from(h.pts), col: null };
    if (h.colour) best.col = best.col ? best.col.map((v, k) => v * 0.7 + h.colour[k] * 0.3) : h.colour.slice();
    best.box = h;
    next.push(best);
  }
  track.length = 0; track.push(...next);
}
V.onHands.push((hands) => matchHands(hands, sentAt)); // landmarks belong to the moment the picture was taken
function updateHandUniforms() {
  const t = now();
  if (!occlude || !track.length || t - V.handsT > 0.25) { uniforms.handCount.value = 0; return; }
  const aspect = video.videoWidth / video.videoHeight || 4 / 3;
  uniforms.camAspect.value = aspect;
  if (video.videoWidth) uniforms.videoTexel.value.set(1 / video.videoWidth, 1 / video.videoHeight);
  let n = 0;
  for (const tr of track) {
    const P = tr.cur, S = tr.show;
    // predict to now: the camera picture on screen is newer than the picture the hand was found in
    const span = tr.prev ? tr.tCur - tr.tPrev : 0;
    const ahead = Math.min(0.1, t - tr.tCur);
    for (let k = 0; k < 42; k++) {
      let target = P[k];
      if (tr.prev && span > 0.01 && span < 0.25) target += (P[k] - tr.prev[k]) / span * ahead * 0.8;
      S[k] += (target - S[k]) * 0.6; // light smoothing against jitter
    }
    for (let k = 0; k < 21; k++) pts[n * 21 + k].set(S[k * 2], 1 - S[k * 2 + 1]); // texture y runs upward
    const size = Math.hypot((S[0] - S[18]) * aspect, S[1] - S[19]); // wrist to middle knuckle
    wid[n].set(size * 0.32, size * 0.55); // finger radius, palm and forearm radius (the colour test trims the edge)
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    for (let k = 0; k < 21; k++) { const x = S[k * 2], y = S[k * 2 + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const ax = S[0] + (S[0] - S[18]) * 3, ay = S[1] + (S[1] - S[19]) * 3; // forearm
    const pad = size * 0.9;
    boxes[n].set(Math.min(x0, ax) - pad / aspect, 1 - Math.max(y1, ay) - pad, Math.max(x1, ax) + pad / aspect, 1 - Math.min(y0, ay) + pad);
    if (tr.col) cols[n].set(tr.col[0], tr.col[1], tr.col[2]); else cols[n].set(-1, 0, 0);
    if (++n >= 2) break;
  }
  uniforms.handCount.value = n;
}
LAB.onFrame.push(updateHandUniforms);

// ---------- speed meter and settings ----------
const perf = LAB.perf;
let lastStat = now();
LAB.onFrame.push(() => {
  const t = now();
  if (t - lastStat < 1) return;
  const s = V.stats, dt = t - lastStat; lastStat = t;
  s.handHz = s.handN / dt; s.detHz = s.detN / dt; s.handN = 0; s.detN = 0;
  const el = document.getElementById('perfLine');
  if (el && el.offsetParent) el.textContent = meterText();
});
function meterText() {
  const s = V.stats, ms = s.ms || {};
  const where = V.state === 'ready' ? (V.where === 'worker' ? '背景執行緒' : '主執行緒') + ' ' + (V.info.hands || '')
    : V.state === 'loading' ? '載入中' : V.state === 'failed' ? '失敗 ' + V.error : '未啟動';
  return `畫面 ${perf.fps.toFixed(0)} fps，每幀主執行緒 ${perf.cpu.toFixed(1)} ms` +
    ` ｜ 手 ${s.handHz.toFixed(0)} 次/秒 ${(ms.hand || 0).toFixed(0)} ms` +
    ` ｜ 物件 ${s.detHz.toFixed(1)} 次/秒 ${(ms.det || 0).toFixed(0)} ms` +
    ` ｜ 延遲 ${(s.lag * 1000).toFixed(0)} ms ｜ ${where}`;
}
V.meterText = meterText;
function addSettings() {
  const panel = document.getElementById('panel');
  if (!panel) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="row"><div id="perfLine" style="font-size:13px;line-height:1.5;color:#9fe0b0;flex:1">速度量測：開始後顯示</div></div>
    <div class="row"><label style="flex:1">畫質
      <select id="quality" style="width:auto;margin-left:8px">
        <option value="std">標準</option><option value="eco">省電（解析度低一點）</option>
      </select></label></div>
    <div class="row"><label style="flex:1"><input type="checkbox" id="occlude" style="width:auto;margin-right:8px">
      手擋在虛擬物體前面（看到殘影可以關掉）</label></div>
    <div class="row"><label style="flex:1"><input type="checkbox" id="mlWorker" style="width:auto;margin-right:8px">
      辨識在背景執行緒（關掉就是舊做法，可以比較 fps，重新整理後生效）</label></div>
    <div class="row"><label style="flex:1"><input type="checkbox" id="mlGpu" style="width:auto;margin-right:8px">
      辨識用 GPU（實驗，跑不起來會自動改回 CPU，重新整理後生效）</label></div>`;
  panel.insertBefore(wrap, panel.lastElementChild);
  const q = document.getElementById('quality');
  q.value = LAB.quality; q.addEventListener('change', () => LAB.setQuality(q.value));
  const o = document.getElementById('occlude'); o.checked = occlude;
  o.addEventListener('change', () => { occlude = o.checked; localStorage.setItem('vr-occlude', occlude ? 'on' : 'off'); });
  const w = document.getElementById('mlWorker'); w.checked = settings.worker;
  w.addEventListener('change', () => localStorage.setItem('vr-ml-worker', w.checked ? 'on' : 'off'));
  const g = document.getElementById('mlGpu'); g.checked = settings.gpu;
  g.addEventListener('change', () => localStorage.setItem('vr-ml-gpu', g.checked ? 'on' : 'off'));
}
addSettings();
