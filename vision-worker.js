// 背景執行緒：辨識在這裡跑，主執行緒只管畫面，所以畫面不會被卡住。
// MediaPipe 在 module worker 裡用 import() 載 wasm 載入器，但那個檔案不是 ES module，
// 所以這裡改成抓下來在全域執行，讓它照原本的方式設定 ModuleFactory。
self.import = async (url) => {
  const r = await fetch(url);
  (0, eval)(await r.text());
};
import { createVision } from './vision-core.js?v=1215-1705';

let V = null;
self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      V = await createVision(m);
      self.postMessage({ type: 'ready', info: V.info });
    } else if (m.type === 'det') {
      await V.loadDetector(m.minScore);
      self.postMessage({ type: 'detReady', info: V.info });
    } else if (m.type === 'frame') {
      const out = V.process(m.bmp, m);
      m.bmp.close();
      self.postMessage({ type: 'result', ...out, info: V.info });
    }
  } catch (err) {
    if (m.bmp) try { m.bmp.close(); } catch { /* already closed */ }
    self.postMessage({ type: 'error', stage: m.type, msg: String((err && err.message) || err) });
  }
};
