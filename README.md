# VR 眼鏡實驗室

給自製手機 VR 眼鏡用的網頁：分眼畫面、鏡片變形校正、相機透視。

- `index.html`：開始畫面（iPhone Safari 打開，橫放手機）
- `preview.html`：電腦上看三個畫面的預覽
- 網址後面加 `#calib`、`#scene`、`#camera-demo` 可以直接進某個畫面

Three.js 依 MIT 授權附在 `vendor/three/`。

## 魔法對戰（game.js）

開始畫面按「魔法對戰」。用相機看手印，或直接唸咒語施法。兩支手機輸入同一個房間號碼就能連線。

- 法術、手印順序、可以唸的咒語都在 `spells.js`，直接改就好。
- 手印辨識：MediaPipe Gesture Recognizer（7 種手勢組合成手印）。
- 聽咒語：Safari 內建語音辨識（需要網路）。
- 連線：PeerJS 免費公用伺服器配對，之後手機對手機直接傳。

## 物件標籤（labels.js）

相機穿透時，看到食物、物品或會動的東西，會在上面浮出 RPG 風格的名牌。名稱和說明在 `labels.js` 的 `ITEMS`。
辨識用 MediaPipe Object Detector（EfficientDet Lite0，COCO 類別），全部在手機上跑。
