// 視覺辨識核心：手勢（手部 21 點 + 手勢分類）、物件辨識、畫面動態。
// 同一份程式在背景執行緒（vision-worker.js）或主執行緒（備用）跑，同一張縮小畫面給三個用。
// 不碰 three.js 也不碰畫面，只回傳結果。

const MW = 64, MH = 48; // motion check works on a tiny grey picture

export async function createVision({ base, gpu }) {
  const { FilesetResolver, GestureRecognizer, ObjectDetector } = await import(base + 'vendor/mediapipe/vision_bundle.js');
  const files = await FilesetResolver.forVisionTasks(base + 'vendor/mediapipe/wasm');
  // GPU first when asked, CPU if the GPU path does not start on this phone
  async function make(Cls, model, opts) {
    const tries = gpu ? ['GPU', 'CPU'] : ['CPU'];
    let last;
    for (const delegate of tries) {
      try {
        const task = await Cls.createFromOptions(files, { baseOptions: { modelAssetPath: base + model, delegate }, ...opts });
        return { task, delegate };
      } catch (err) { last = err; }
    }
    throw last;
  }
  const hands = await make(GestureRecognizer, 'vendor/mediapipe/gesture_recognizer.task', {
    runningMode: 'VIDEO', numHands: 2,
    minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  let det = null, detLoading = null;
  async function loadDetector(minScore) {
    if (det || detLoading) return detLoading;
    detLoading = make(ObjectDetector, 'vendor/mediapipe/efficientdet_lite0.tflite',
      { runningMode: 'VIDEO', scoreThreshold: minScore, maxResults: 5 }).then((d) => { det = d; return d; });
    return detLoading;
  }

  // ---- motion: grey picture compared with one from ~0.15 s ago ----
  const mc = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(MW, MH)
    : Object.assign(document.createElement('canvas'), { width: MW, height: MH });
  const mctx = mc.getContext('2d', { willReadFrequently: true });
  let ref = null, refT = 0, refQ = null, track = [];
  const grey = new Uint8Array(MW * MH), mask = new Uint8Array(MW * MH), stack = new Int32Array(MW * MH);
  function qAngle(a, b) { // radians between two head rotations [x,y,z,w]
    const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
    return 2 * Math.acos(Math.min(1, d));
  }
  function motion(frame, t, q, handBoxes) {
    if (ref && t - refT < 0.15) return null; // compare pictures ~0.15 s apart, slow movers show up too
    mctx.drawImage(frame, 0, 0, MW, MH);
    const px = mctx.getImageData(0, 0, MW, MH).data;
    for (let i = 0, j = 0; i < grey.length; i++, j += 4) grey[i] = (px[j] * 3 + px[j + 1] * 6 + px[j + 2]) / 10;
    const old = ref, turned = !refQ || !q || qAngle(refQ, q) > 0.026; // head turned 1.5°: everything moves
    ref = grey.slice(); refT = t; refQ = q;
    if (!old || turned) { track = []; return []; }
    let count = 0;
    for (let i = 0; i < grey.length; i++) { const m = Math.abs(grey[i] - old[i]) > 45 ? 1 : 0; mask[i] = m; count += m; }
    if (count > MW * MH * 0.3) { track = []; return []; } // light change or camera shake
    const found = [];
    for (let s = 0; s < mask.length; s++) {
      if (mask[s] !== 1) continue;
      let n = 0, x0 = MW, x1 = 0, y0 = MH, y1 = 0, sp = 0;
      stack[sp++] = s; mask[s] = 2;
      while (sp) {
        const i = stack[--sp], x = i % MW, y = (i / MW) | 0; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[i - 1] === 1) { mask[i - 1] = 2; stack[sp++] = i - 1; }
        if (x < MW - 1 && mask[i + 1] === 1) { mask[i + 1] = 2; stack[sp++] = i + 1; }
        if (y > 0 && mask[i - MW] === 1) { mask[i - MW] = 2; stack[sp++] = i - MW; }
        if (y < MH - 1 && mask[i + MW] === 1) { mask[i + MW] = 2; stack[sp++] = i + MW; }
      }
      const fill = n / ((x1 - x0 + 1) * (y1 - y0 + 1));
      if (n >= 40 && fill > 0.3 && y1 < MH - 4) found.push({ n, x0: x0 / MW, x1: (x1 + 1) / MW, y0: y0 / MH, y1: (y1 + 1) / MH });
    }
    const near = (b) => handBoxes.some((h) => b.x1 > h.x0 - 0.08 && b.x0 < h.x1 + 0.08 && b.y1 > h.y0 - 0.08 && b.y0 < h.y1 + 0.08);
    const next = [];
    for (const b of found.sort((a, c) => c.n - a.n).slice(0, 3)) {
      if (near(b)) continue; // the player's own hand moving
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      const prev = track.find((p) => Math.hypot(p.cx - cx, p.cy - cy) < 0.12);
      next.push({ ...b, cx, cy, hits: prev ? prev.hits + 1 : 1 });
    }
    track = next;
    return next;
  }

  // the hand's own skin colour, read from this same picture at the palm and finger roots
  const CW = 96, CH = 72;
  const cc = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(CW, CH)
    : Object.assign(document.createElement('canvas'), { width: CW, height: CH });
  const cctx = cc.getContext('2d', { willReadFrequently: true });
  const toLin = (v) => v / 255;
  function handColours(frame, hands) {
    if (!hands.length) return;
    cctx.drawImage(frame, 0, 0, CW, CH);
    const px = cctx.getImageData(0, 0, CW, CH).data;
    for (const h of hands) {
      const P = h.pts, ys = [], cbs = [], crs = [];
      // palm centre and the middle of each finger root to the wrist: skin even when fingers bend
      const spots = [[0, 9, 0.5], [0, 5, 0.6], [0, 13, 0.6], [0, 17, 0.6], [5, 17, 0.5], [9, 9, 0]];
      for (const [a, b, f] of spots) {
        const u = P[a * 2] + (P[b * 2] - P[a * 2]) * f, v = P[a * 2 + 1] + (P[b * 2 + 1] - P[a * 2 + 1]) * f;
        const x = Math.round(u * (CW - 1)), y = Math.round(v * (CH - 1));
        if (x < 0 || y < 0 || x >= CW || y >= CH) continue;
        const i = (y * CW + x) * 4, r = toLin(px[i]), g = toLin(px[i + 1]), bl = toLin(px[i + 2]);
        ys.push(0.299 * r + 0.587 * g + 0.114 * bl);
        cbs.push(0.5 - 0.1687 * r - 0.3313 * g + 0.5 * bl);
        crs.push(0.5 + 0.5 * r - 0.4187 * g - 0.0813 * bl);
      }
      if (ys.length < 3) continue;
      const med = (a) => a.sort((x, y) => x - y)[a.length >> 1]; // median: one spot on the background does not matter
      h.colour = [med(ys), med(cbs), med(crs)];
    }
  }

  let lastStamp = 0;
  const ema = (old, v) => (old ? old * 0.8 + v * 0.2 : v);
  const ms = { hand: 0, det: 0, motion: 0 };
  // one picture in, everything out
  function process(frame, { stamp, wantDet, q }) {
    const W = frame.width, H = frame.height;
    stamp = Math.max(lastStamp + 1, stamp); lastStamp = stamp;
    let t0 = performance.now();
    const res = hands.task.recognizeForVideo(frame, stamp);
    const out = { hands: [], dets: null, blobs: null, ms };
    (res.landmarks || []).forEach((pts, i) => {
      const flat = new Float32Array(42);
      let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
      pts.forEach((p, k) => {
        flat[k * 2] = p.x; flat[k * 2 + 1] = p.y;
        if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
      });
      const g = res.gestures && res.gestures[i] && res.gestures[i][0];
      // 3D joints in meters around the hand (x right, y down, z away from the camera): finger directions for aiming
      const wl = res.worldLandmarks && res.worldLandmarks[i];
      let world = null;
      if (wl && wl.length === 21) { world = new Float32Array(63); wl.forEach((p, k) => { world[k * 3] = p.x; world[k * 3 + 1] = p.y; world[k * 3 + 2] = p.z; }); }
      out.hands.push({ pts: flat, world, x0, x1, y0, y1, gesture: g ? g.categoryName : 'None', score: g ? g.score : 0 });
    });
    handColours(frame, out.hands);
    let t1 = performance.now(); ms.hand = ema(ms.hand, t1 - t0);
    const b = motion(frame, stamp / 1000, q, out.hands);
    if (b) { out.blobs = b; const t2 = performance.now(); ms.motion = ema(ms.motion, t2 - t1); t1 = t2; }
    if (wantDet && det) {
      const r = det.task.detectForVideo(frame, stamp).detections || [];
      out.dets = r.map((d) => {
        const c = d.categories[0], bb = d.boundingBox;
        return { name: c.categoryName, score: c.score,
          box: { x0: bb.originX / W, x1: (bb.originX + bb.width) / W, y0: bb.originY / H, y1: (bb.originY + bb.height) / H } };
      });
      ms.det = ema(ms.det, performance.now() - t1);
    }
    return out;
  }
  return {
    process, loadDetector,
    get info() { return { hands: hands.delegate, det: det ? det.delegate : null }; },
  };
}
