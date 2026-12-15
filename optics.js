// Headset optics: settings, the lens-distortion math and the shader that draws the final screen.
// Shared by the page (headset.js) and the automated check (test/check.js).

// Starting values close to a Google Cardboard v2. Your own headset will differ: tune them on the calibration page.
export const DEFAULTS = {
  pxPerMm: 6.04,       // CSS pixels per millimetre on your phone (check with the 50 mm ruler)
  interLens: 64,       // mm between the centres of the two lenses
  screenToLens: 39,    // mm from the screen to the lenses
  trayToLens: 35,      // mm from the bottom edge of the screen (phone held sideways) up to the lens centre
  k1: 0.34,            // lens distortion coefficients (Brown model)
  k2: 0.55,
  fov: 45,             // degrees from the lens centre to the edge of the picture
  camFov: 90,          // how wide the camera picture is spread across the view, degrees (90 fills the lens width;
                       // the iPhone camera really sees about 65, so 90 makes things look about 1.4x bigger)
  realCamFov: 67,      // what the iPhone back camera really sees across, degrees (used to keep 3D objects at real size)
  camShiftX: 0,        // nudge the camera picture (tan units)
  camShiftY: 0,
  showCenters: true,
};

// CSS pixels per mm = screen PPI / devicePixelRatio / 25.4  (approximate; confirm with a ruler)
export const PHONE_PRESETS = [
  { label: 'iPhone 12–17 / Pro（460 ppi）', pxPerMm: 6.04 },
  { label: 'iPhone Plus / Pro Max（458–460 ppi）', pxPerMm: 6.01 },
  { label: 'iPhone 12 / 13 mini（476 ppi）', pxPerMm: 6.25 },
  { label: 'iPhone 11 / XR / SE（326 ppi）', pxPerMm: 6.42 },
];

export const SLIDERS = [
  { key: 'pxPerMm', label: '螢幕每公釐像素', min: 5.5, max: 7.0, step: 0.01 },
  { key: 'interLens', label: '兩鏡片中心距離（mm）', min: 45, max: 80, step: 0.5 },
  { key: 'screenToLens', label: '螢幕到鏡片距離（mm）', min: 20, max: 70, step: 0.5 },
  { key: 'trayToLens', label: '鏡片中心離螢幕下緣（mm）', min: 10, max: 60, step: 0.5 },
  { key: 'k1', label: '變形係數 k1', min: -0.3, max: 1.2, step: 0.01 },
  { key: 'k2', label: '變形係數 k2', min: -0.3, max: 1.2, step: 0.01 },
  { key: 'fov', label: '視野半角（度）', min: 25, max: 65, step: 1 },
  { key: 'camFov', label: '相機視角（度）', min: 30, max: 110, step: 1, camera: true },
  { key: 'realCamFov', label: '相機實際視角（度，讓 3D 物體大小對上真實世界）', min: 50, max: 110, step: 1, camera: true },
  { key: 'camShiftX', label: '相機畫面左右', min: -0.4, max: 0.4, step: 0.005, camera: true },
  { key: 'camShiftY', label: '相機畫面上下', min: -0.4, max: 0.4, step: 0.005, camera: true },
];

// What the eye sees through the lens: a point on the screen at tan-angle t (seen from the lens)
// appears at t * (1 + k1 r^2 + k2 r^4). Positive k = pincushion lens, so we pre-squeeze (barrel) the picture.
export function lensDistort(t, k1, k2) {
  const r2 = t[0] * t[0] + t[1] * t[1];
  const f = 1 + k1 * r2 + k2 * r2 * r2;
  return [t[0] * f, t[1] * f];
}

// Turn settings + screen size into shader numbers. Sizes in device pixels, origin at the bottom-left.
// half-size of one eye's picture on the screen, in mm at the screen (undoes the lens distortion along one axis)
export function eyeScreenRadiusMm(p) {
  const tanMax = Math.tan((p.fov * Math.PI) / 180);
  let lo = 0, hi = tanMax;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    const r2 = m * m;
    if (m * (1 + p.k1 * r2 + p.k2 * r2 * r2) > tanMax) hi = m; else lo = m;
  }
  return lo * p.screenToLens;
}

// Real headset layout uses millimetres. When that does not fit the space the page gets
// (phone upright, page inside another app, a computer window), shrink each eye to fit its half
// and centre it, so the picture is always fully visible. fitted tells the page which one it used.
export function screenLayout(p, cssWidth, cssHeight, dpr) {
  const W = cssWidth * dpr, H = cssHeight * dpr;
  const tanMax = Math.tan((p.fov * Math.PI) / 180);
  const rMm = eyeScreenRadiusMm(p);
  let pxPerMmDev = p.pxPerMm * dpr;
  const cx = W / 2;
  let half = (p.interLens / 2) * pxPerMmDev;
  let y = p.trayToLens * pxPerMmDev;
  const r = rMm * pxPerMmDev;
  const slack = 2 * dpr;
  const fits = cssWidth >= cssHeight && cx - half - r >= -slack && half + r <= cx + slack && y - r >= -slack && y + r <= H + slack;
  let fitted = false;
  if (!fits) {
    fitted = true;
    pxPerMmDev = (Math.min(W / 4, H / 2) * 0.96) / rMm;
    half = W / 4;
    y = H / 2;
  }
  return { screenPx: [W, H], pxPerMmDev, lensL: [cx - half, y], lensR: [cx + half, y], tanMax, fitted };
}

export function cameraTanHalf(p, videoW, videoH) {
  const tx = Math.tan(((p.camFov / 2) * Math.PI) / 180);
  const aspect = videoW && videoH ? videoH / videoW : 9 / 16;
  return [tx, tx * aspect];
}

export const VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// mode 0 = calibration grid, 1 = 3D scene, 2 = camera passthrough with 3D on top
export const FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D leftTex;
uniform sampler2D rightTex;
uniform sampler2D videoTex;
uniform sampler2D uiLeft;
uniform sampler2D uiRight;
uniform vec2 handPts[42];
uniform vec4 handBox[2];
uniform vec2 handWid[2];
uniform float handCount;
uniform float camAspect;
uniform vec3 handCol[2];
uniform vec2 videoTexel;
uniform float useUi;
uniform vec2 screenPx;
uniform float pxPerMmDev;
uniform vec2 lensL;
uniform vec2 lensR;
uniform float screenToLens;
uniform float k1;
uniform float k2;
uniform float tanMax;
uniform int mode;
uniform float videoReady;
uniform vec2 camTanHalf;
uniform vec2 camShift;
uniform float showCenters;
varying vec2 vUv;

// how much a camera colour looks like skin (YCbCr test), 0..1 with soft edges
float skinLike(vec3 lin) {
  vec3 c = pow(max(lin, vec3(0.0)), vec3(1.0 / 2.2));
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  float cb = 0.5 - 0.1687 * c.r - 0.3313 * c.g + 0.5 * c.b;
  float cr = 0.5 + 0.5 * c.r - 0.4187 * c.g - 0.0813 * c.b;
  return smoothstep(0.525, 0.545, cr) * (1.0 - smoothstep(0.66, 0.69, cr))
       * smoothstep(0.27, 0.30, cb) * (1.0 - smoothstep(0.50, 0.53, cb))
       * smoothstep(0.12, 0.2, y);
}

float segD(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0));
}
// how much of the player's hand covers this camera-picture point (0..1), drawn from the 21 tracked points
#define HP(i) (handPts[h * 21 + i] * vec2(camAspect, 1.0))
vec2 handCover(vec2 uv) {
  float cover = 0.0, which = 0.0;
  for (int h = 0; h < 2; h++) {
    if (float(h) + 0.5 > handCount) break;
    vec4 bx = handBox[h];
    if (uv.x < bx.x || uv.y < bx.y || uv.x > bx.z || uv.y > bx.w) continue;
    vec2 p = vec2(uv.x * camAspect, uv.y);
    float d = 1e3;
    d = min(d, segD(p, HP(0), HP(1)));
    d = min(d, segD(p, HP(1), HP(2)));
    d = min(d, segD(p, HP(2), HP(3)));
    d = min(d, segD(p, HP(3), HP(4)));
    d = min(d, segD(p, HP(5), HP(6)));
    d = min(d, segD(p, HP(6), HP(7)));
    d = min(d, segD(p, HP(7), HP(8)));
    d = min(d, segD(p, HP(9), HP(10)));
    d = min(d, segD(p, HP(10), HP(11)));
    d = min(d, segD(p, HP(11), HP(12)));
    d = min(d, segD(p, HP(13), HP(14)));
    d = min(d, segD(p, HP(14), HP(15)));
    d = min(d, segD(p, HP(15), HP(16)));
    d = min(d, segD(p, HP(17), HP(18)));
    d = min(d, segD(p, HP(18), HP(19)));
    d = min(d, segD(p, HP(19), HP(20)));
    float fingers = 1.0 - smoothstep(handWid[h].x * 0.8, handWid[h].x * 1.6, d);
    // palm: wrist to the knuckles; forearm: past the wrist, away from the fingers
    float dp = min(segD(p, HP(0), HP(9)), min(segD(p, HP(5), HP(17)), min(segD(p, HP(0), HP(5)), segD(p, HP(0), HP(17)))));
    vec2 arm = HP(0) + (HP(0) - HP(9)) * 3.0;
    float da = segD(p, HP(0), arm);
    float palm = 1.0 - smoothstep(handWid[h].y * 0.8, handWid[h].y * 1.6, min(dp, da));
    float c = max(fingers, palm);
    if (c > cover) { cover = c; which = float(h); }
  }
  return vec2(cover, which);
}

// how close a camera colour is to this hand's own skin (measured live from the same picture)
vec3 toYCbCr(vec3 lin) {
  vec3 c = pow(max(lin, vec3(0.0)), vec3(1.0 / 2.2));
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)), 0.5 - 0.1687 * c.r - 0.3313 * c.g + 0.5 * c.b, 0.5 + 0.5 * c.r - 0.4187 * c.g - 0.0813 * c.b);
}
float handLike(vec3 lin, vec3 ref) {
  if (ref.x < 0.0) return skinLike(lin); // no colour measured yet
  vec3 c = toYCbCr(lin);
  float dc = length(c.yz - ref.yz);
  return (1.0 - smoothstep(0.022, 0.045, dc)) * (1.0 - smoothstep(0.28, 0.42, abs(c.x - ref.x)));
}

vec2 lensDistort(vec2 t) {
  float r2 = dot(t, t);
  return t * (1.0 + k1 * r2 + k2 * r2 * r2);
}

float gridLine(vec2 t, float spacing, float width) {
  vec2 g = abs(fract(t / spacing + 0.5) - 0.5) * spacing;
  return (g.x < width || g.y < width) ? 1.0 : 0.0;
}

void main() {
  vec2 p = gl_FragCoord.xy;
  float mid = screenPx.x * 0.5;
  if (abs(p.x - mid) < 1.5) { gl_FragColor = vec4(0.25, 0.25, 0.25, 1.0); return; }
  bool isLeft = p.x < mid;
  vec2 c = isLeft ? lensL : lensR;

  vec2 tScreen = (p - c) / pxPerMmDev / screenToLens; // direction of this pixel seen from the lens
  vec2 t = lensDistort(tScreen);                      // where the eye sees it through the lens

  if (max(abs(t.x), abs(t.y)) > tanMax) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

  vec3 col = vec3(0.0);
  if (mode == 0) {
    // straight grid in what-the-eye-sees space: looks curved on the screen, straight through the lens
    col = vec3(0.04, 0.04, 0.08);
    col = mix(col, vec3(0.35, 0.35, 0.45), gridLine(t, 0.1, 0.006));
    col = mix(col, vec3(0.9, 0.9, 1.0), gridLine(t, 0.5, 0.01));
    float edge = tanMax - max(abs(t.x), abs(t.y));
    if (edge < 0.02) col = vec3(0.2, 0.8, 0.4);
  } else {
    vec2 uv = t / (2.0 * tanMax) + 0.5;
    vec4 scene = isLeft ? texture2D(leftTex, uv) : texture2D(rightTex, uv);
    if (mode == 2) {
      vec2 vuv = (t + camShift) / (2.0 * camTanHalf) + 0.5;
      vec3 cam = vec3(0.02);
      if (videoReady > 0.5 && vuv.x >= 0.0 && vuv.x <= 1.0 && vuv.y >= 0.0 && vuv.y <= 1.0) {
        cam = texture2D(videoTex, vuv).rgb;
      }
      // the eye picture is drawn over a clear background, so its colors already carry their alpha
      col = cam * (1.0 - scene.a) + scene.rgb;
      // the player's own hand stays in front of 3D things (mask drawn from the hand tracker, in camera-picture space)
      // only where a 3D thing is drawn over a hand: everywhere else this costs nothing
      if (handCount > 0.5 && scene.a > 0.004 && videoReady > 0.5) {
        // the tracker says a hand is here AND the pixel looks like skin, so the edge follows the real hand
        vec2 hc = handCover(vuv);
        if (hc.x > 0.01) {
          // colour test on a slightly blurred camera picture, so the edge is smooth, not pixel noise
          vec3 soft = (cam * 2.0 + texture2D(videoTex, vuv + vec2(videoTexel.x * 2.0, 0.0)).rgb
            + texture2D(videoTex, vuv - vec2(videoTexel.x * 2.0, 0.0)).rgb
            + texture2D(videoTex, vuv + vec2(0.0, videoTexel.y * 2.0)).rgb
            + texture2D(videoTex, vuv - vec2(0.0, videoTexel.y * 2.0)).rgb) / 6.0;
          vec3 ref = hc.y < 0.5 ? handCol[0] : handCol[1];
          col = mix(col, cam, hc.x * handLike(soft, ref));
        }
      }
    } else {
      col = scene.rgb;
    }
  }
  if (useUi > 0.5 && mode != 0) {
    // HUD and messages: always on top, even over the hand
    vec4 ui = isLeft ? texture2D(uiLeft, t / (2.0 * tanMax) + 0.5) : texture2D(uiRight, t / (2.0 * tanMax) + 0.5);
    col = col * (1.0 - ui.a) + ui.rgb;
  }
  if (showCenters > 0.5 && length(t) < 0.02) col = vec3(1.0, 0.1, 0.1);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;
