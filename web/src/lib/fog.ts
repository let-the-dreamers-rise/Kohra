// Client-side optics, mirroring backend/src/kohra_engine.py.
// Koschmieder: I = J t + A (1 - t), t = exp(-beta d). MOR (WMO, 5% contrast) = 2.996 / beta.

export const MOR_K = -Math.log(0.05);

export type Geometry = { heightM: number; pitchDeg: number; hfovDeg: number };

export function focalPx(width: number, hfovDeg: number) {
  return width / 2 / Math.tan(((hfovDeg * Math.PI) / 180) / 2);
}

/** Image row (0..h) where the ground is `dist` metres away, for a camera pitched down by pitchDeg. */
export function rowForDistance(dist: number, w: number, h: number, g: Geometry) {
  const f = focalPx(w, g.hfovDeg);
  const ang = Math.atan(g.heightM / dist) - (g.pitchDeg * Math.PI) / 180;
  return h / 2 + f * Math.tan(ang);
}

export function horizonRow(w: number, h: number, g: Geometry) {
  return h / 2 - focalPx(w, g.hfovDeg) * Math.tan((g.pitchDeg * Math.PI) / 180);
}

/** Largest speed (km/h) that stops (reaction + wet braking) within half the visible distance. */
export function safeSpeedKmh(visM: number, reactionS = 2.0, mu = 0.4) {
  visM = visM * 0.5;
  const a = 1 / (2 * mu * 9.81);
  const v = (-reactionS + Math.sqrt(reactionS * reactionS + 4 * a * visM)) / (2 * a);
  return Math.max(0, Math.round(v * 3.6));
}

/** Metres a car needs to stop from `kmh`: reaction distance plus braking on a wet road. */
export function stoppingDistanceM(kmh: number, reactionS = 2.0, mu = 0.4) {
  const v = kmh / 3.6;
  return Math.round(v * reactionS + (v * v) / (2 * mu * 9.81));
}

export function fogClass(v: number) {
  if (v < 50) return 'Very dense fog';
  if (v < 200) return 'Dense fog';
  if (v < 500) return 'Moderate fog';
  if (v < 1000) return 'Shallow fog';
  if (v < 2000) return 'Mist / haze';
  return 'Clear';
}

export function fogColor(v: number) {
  if (v < 50) return '#ff2d55';
  if (v < 200) return '#ff6b3d';
  if (v < 500) return '#ffb340';
  if (v < 1000) return '#ffe27a';
  if (v < 2000) return '#9be7ff';
  return '#5cf0b4';
}

function minFilter(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 1;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.min(m, src[y * w + k]);
      tmp[y * w + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 1;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.min(m, tmp[k * w + x]);
      out[y * w + x] = m;
    }
  }
  return out;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let s = 0, n = 0;
    for (let x = -r; x < w + r; x++) {
      if (x + r < w && x + r >= 0) { s += src[y * w + x + r]; n++; }
      if (x - r - 1 >= 0) { s -= src[y * w + x - r - 1]; n--; }
      if (x >= 0 && x < w) tmp[y * w + x] = s / n;
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let y = -r; y < h + r; y++) {
      if (y + r < h && y + r >= 0) { s += tmp[(y + r) * w + x]; n++; }
      if (y - r - 1 >= 0) { s -= tmp[(y - r - 1) * w + x]; n--; }
      if (y >= 0 && y < h) out[y * w + x] = s / n;
    }
  }
  return out;
}

export type HazeMap = { t: Float32Array; w: number; h: number; A: [number, number, number] };

/** Dark-channel transmission at low resolution (fast enough per video frame). */
export function hazeMap(px: Uint8ClampedArray, w: number, h: number, prevA?: [number, number, number]): HazeMap {
  const n = w * h;
  const mins = new Float32Array(n);
  for (let i = 0; i < n; i++) mins[i] = Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) / 255;
  const dc = minFilter(mins, w, h, 3);
  // airlight: brightest pixel among the top 0.5% of the dark channel
  const idx = Array.from(dc.keys()).sort((a, b) => dc[b] - dc[a]).slice(0, Math.max(1, Math.floor(n / 200)));
  let best = idx[0], bl = -1;
  for (const i of idx) { const l = px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]; if (l > bl) { bl = l; best = i; } }
  let A: [number, number, number] = [px[best * 4] / 255, px[best * 4 + 1] / 255, px[best * 4 + 2] / 255];
  if (prevA) A = A.map((v, k) => prevA[k] * 0.85 + v * 0.15) as [number, number, number];
  const norm = new Float32Array(n);
  for (let i = 0; i < n; i++)
    norm[i] = Math.min(px[i * 4] / 255 / A[0], px[i * 4 + 1] / 255 / A[1], px[i * 4 + 2] / 255 / A[2]);
  const dn = minFilter(norm, w, h, 3);
  const t = new Float32Array(n);
  for (let i = 0; i < n; i++) t[i] = 1 - 0.95 * dn[i];
  return { t: boxBlur(t, w, h, 2), w, h, A };
}

/** Live ground-plane estimate: optical depth of road rows against their gyro-derived distance. */
export function liveVisibility(hm: HazeMap, g: Geometry): number | null {
  const { t, w, h } = hm;
  const hz = horizonRow(w, h, g);
  const f = focalPx(w, g.hfovDeg);
  const xs: number[] = [], ys: number[] = [];
  for (let y = Math.ceil(hz + 2); y < h; y++) {
    const ang = Math.atan((y - h / 2) / f) + (g.pitchDeg * Math.PI) / 180;
    if (ang <= 0.004) continue;
    const d = g.heightM / Math.tan(ang);
    if (d < 4 || d > 800) continue;
    const row: number[] = [];
    for (let x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x++) row.push(t[y * w + x]);
    row.sort((a, b) => a - b);
    const tm = row[row.length >> 1];
    if (tm <= 0.05 || tm >= 0.97) continue;
    xs.push(d); ys.push(-Math.log(tm));
  }
  if (xs.length < 4) return null;
  const sl: number[] = [];
  for (let i = 0; i < xs.length; i++) for (let k = i + 1; k < xs.length; k++) {
    const dx = xs[k] - xs[i]; if (Math.abs(dx) > 0.5) sl.push((ys[k] - ys[i]) / dx);
  }
  if (!sl.length) return null;
  sl.sort((a, b) => a - b);
  const beta = sl[sl.length >> 1];
  if (beta <= 1e-5) return 5000;
  return Math.min(5000, MOR_K / beta);
}
