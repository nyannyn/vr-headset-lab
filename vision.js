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
  try { worker = new Worker(new URL('./vision-worker.js?v=1215-1654', location.href), { type: 'module' }); }
  catch (err) { fail('worker: ' + err.message); return; }
  const timer = setTimeout(() => { if (V.state === 'loading') fail('worker timeout'); }, 30000);
  worker.onerror = (e) => { clearTimeout(timer); fail('worker error ' + (e.message || '')); };
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ready') { clearTimeout(timer); V.state = 'ready'; V.info = m.info; }
    else if (m.type === 'detReady') { V.info = m.info; V.detReady = true; }
    else if (m.type === 'result') { V.info = m.info; handle(m); }
    else if (m.type === 'error') {
      busy = false;
      if (m.stage === 'init') { clearTimeout(timer); fail(m.msg); }
      else if (m.stage === 'det') { V.detFailed = true; LAB.toast('物件辨識載入失敗：' + m.msg, 4000); }
      else console.warn('vision frame error', m.msg);
    }
  };
  worker.postMessage({ type: 'init', base, gpu: settings.gpu });
}
async function startMain() {
  V.where = 'main'; V.state = 'loading';
  try {
    const { createVision } = await import('./vision-core.js?v=1215-1654');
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
let lastHandsT = 0;
function handle(r) {
  busy = false;
  const t = now();
  V.stats.lag = V.stats.lag ? V.stats.lag * 0.8 + (t - sentAt) * 0.2 : t - sentAt;
  V.stats.ms = r.ms; V.stats.handN++;
  V.hands = r.hands; V.handsT = t;
  if (r.hands.length) lastHandsT = t;
  setHandUniforms(r.hands);
  V.onHands.forEach((f) => f(r.hands));
  const q = sentQ; // head rotation when this picture was taken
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
      try { handle(core.process(frame, job)); } catch (err) { busy = false; console.warn(err); }
    }, 0);
  }
}
LAB.onFrame.push(pump);

// ---------- hand mask for the shader (21 points per hand, in camera-picture coordinates) ----------
const pts = uniforms.handPts.value, boxes = uniforms.handBox.value, wid = uniforms.handWid.value;
let clearAt = 0;
function setHandUniforms(hands) {
  if (!hands.length) { // keep the last mask a moment so a missed frame does not flash the hand away
    if (!clearAt) clearAt = now() + 0.2;
    return;
  }
  clearAt = 0;
  const aspect = video.videoWidth / video.videoHeight || 4 / 3;
  uniforms.camAspect.value = aspect;
  const n = Math.min(2, hands.length);
  for (let h = 0; h < n; h++) {
    const P = hands[h].pts;
    for (let k = 0; k < 21; k++) pts[h * 21 + k].set(P[k * 2], 1 - P[k * 2 + 1]); // texture y runs upward
    const wx = (P[0] - P[18]) * aspect, wy = P[1] - P[19]; // wrist to middle knuckle
    const size = Math.hypot(wx, wy);
    wid[h].set(size * 0.3, size * 0.5); // finger radius, palm and forearm radius
    // box around the hand, the forearm running out past the wrist, and the stroke width
    const ax = P[0] + (P[0] - P[18]) * 3, ay = P[1] + (P[1] - P[19]) * 3;
    const pad = size * 0.6;
    boxes[h].set(Math.min(hands[h].x0, ax) - pad / aspect, 1 - Math.max(hands[h].y1, ay) - pad,
      Math.max(hands[h].x1, ax) + pad / aspect, 1 - Math.min(hands[h].y0, ay) + pad);
  }
  uniforms.handCount.value = n;
}
LAB.onFrame.push(() => { if (clearAt && now() > clearAt) { uniforms.handCount.value = 0; clearAt = 0; } });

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
    <div class="row"><label style="flex:1"><input type="checkbox" id="mlWorker" style="width:auto;margin-right:8px">
      辨識在背景執行緒（關掉就是舊做法，可以比較 fps，重新整理後生效）</label></div>
    <div class="row"><label style="flex:1"><input type="checkbox" id="mlGpu" style="width:auto;margin-right:8px">
      辨識用 GPU（實驗，跑不起來會自動改回 CPU，重新整理後生效）</label></div>`;
  panel.insertBefore(wrap, panel.lastElementChild);
  const q = document.getElementById('quality');
  q.value = LAB.quality; q.addEventListener('change', () => LAB.setQuality(q.value));
  const w = document.getElementById('mlWorker'); w.checked = settings.worker;
  w.addEventListener('change', () => localStorage.setItem('vr-ml-worker', w.checked ? 'on' : 'off'));
  const g = document.getElementById('mlGpu'); g.checked = settings.gpu;
  g.addEventListener('change', () => localStorage.setItem('vr-ml-gpu', g.checked ? 'on' : 'off'));
}
addSettings();
