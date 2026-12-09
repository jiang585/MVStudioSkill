// src/core.js — mv-studio V2 统一渲染内核：连续速度 kf / 压感 ink / 有机 skyWash&bandPts / 统一调色 / 五项 V2 体检探针
const [W, H] = String(PROJECT.size || '1920x1080').split('x').map(Number);
const FPS = Number(PROJECT.fps || 24);
const DUR = Number(PROJECT.duration || 12);
const BPM = Number(PROJECT.bpm || 120);
const BEAT = 60 / BPM;
const OFF = Number(PROJECT.offset || 0);
const TAU = Math.PI * 2;

// ---------- 纯函数数学与动作原语（输出仅由 t 决定） ----------
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, x) => a + (b - a) * x;
const seg = (t, a, b) => clamp((t - a) / Math.max(1e-6, b - a));
const frac = x => x - Math.floor(x);
const ease = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const easeIn = x => Math.pow(clamp(x), 3);
const easeOut = x => 1 - Math.pow(1 - clamp(x), 3);
const backOut = x => { x = clamp(x); const s = 1.9; return 1 + (s + 1) * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2); };
const elasticOut = x => { x = clamp(x); return x === 0 || x === 1 ? x : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * (TAU / 3)) + 1; };
const wob = (t, f = 1, ph = 0) => Math.sin((t * f + ph) * TAU);
const hash = i => { const x = Math.sin(Number(i) * 127.1 + 311.7) * 43758.5453123; return x - Math.floor(x); };
const onTwos = t => Math.floor(t * 12 + 1e-6) / 12;
const arcPt = (p0, p1, h, k) => [lerp(p0[0], p1[0], k), lerp(p0[1], p1[1], k) - h * 4 * k * (1 - k)];
const spring = (t, t0, k = 6, w = 18) => (t < t0 ? 0 : Math.exp(-k * (t - t0)) * Math.sin(w * (t - t0)));
const ring = (t, evs, k = 6, w = 18) => evs.reduce((s, e) => s + spring(t, e, k, w), 0);
const shakeXY = (t, amt) => { const f = Math.floor(t * FPS); return [(hash(f * 1.7) - 0.5) * 2 * amt, (hash(f * 2.3 + 9) - 0.5) * 2 * amt]; };

function springTo(t, events, damping = 7.5, freq = 14) {
  if (!events || !events.length) return 0;
  let val = events[0][1];
  for (let i = 1; i < events.length; i++) {
    const [et, target] = events[i];
    const prev = events[i - 1][1];
    const delta = target - prev;
    if (t >= et) {
      const dt = t - et;
      const env = Math.exp(-damping * dt) * (Math.cos(freq * dt) + (damping / freq) * Math.sin(freq * dt));
      val += delta * (1 - env);
    }
  }
  return val;
}

// V2 Bug 8 修复：kf() 默认改为跨关键帧连续速度（Fritsch-Carlson 单调三次插值），中间关键帧不再归零停顿。
// 若确实需要每段停顿，显式调用 kfStep() 或在关键帧第三项写 { hold: true }。
function kf(t, keys, optsOrEase = null) {
  if (!keys || !keys.length) return 0;
  if (typeof optsOrEase === 'function') return kfStep(t, keys, optsOrEase);
  if (typeof window.motion === 'function') return window.motion(t, keys, optsOrEase || {});
  return kfStep(t, keys, ease);
}

function kfStep(t, keys, e = ease) {
  if (!keys || !keys.length) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t < keys[i][0]) {
      const [a, va] = keys[i - 1], [b, vb] = keys[i], k = e((t - a) / Math.max(1e-6, b - a));
      return Array.isArray(va) ? va.map((v, j) => lerp(v, vb[j], k)) : lerp(va, vb, k);
    }
  }
  return keys[keys.length - 1][1];
}

function jump(t, t0, t1, h = 3) {
  if (t < t0 - 0.12) return { dy: 0, sq: 0 };
  if (t < t0) return { dy: 0, sq: 0.18 * ease(seg(t, t0 - 0.12, t0)) };
  if (t < t1) { const k = (t - t0) / Math.max(1e-6, t1 - t0); return { dy: -h * 4 * k * (1 - k), sq: -0.16 * Math.abs(1 - 2 * k) }; }
  const a = t - t1; return { dy: 0, sq: 0.22 * Math.exp(-8 * a) * Math.cos(20 * a) };
}

function take(t, t0, amt = 1) {
  if (t < t0 - 0.1) return { sq: 0, dy: 0 };
  if (t < t0) return { sq: 0.12 * amt * ease(seg(t, t0 - 0.1, t0)), dy: 0 };
  const a = t - t0; return { sq: -0.26 * amt * Math.exp(-6 * a) * Math.cos(16 * a), dy: -1.2 * amt * Math.exp(-7 * a) * Math.max(0, Math.cos(9 * a)) };
}

function createRng(key) {
  let h = 2166136261;
  const s = String(key);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  let state = h >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BAKED = new Map();
function bake(key, simFn, opts = {}) {
  if (BAKED.has(key)) return BAKED.get(key);
  const dt = opts.dt || (1 / FPS);
  const dur = opts.duration || DUR;
  const count = Math.ceil(dur / dt) + 2;
  const frames = new Array(count);
  let state = opts.init ? opts.init(createRng(key + ':init')) : {};
  const r = createRng(key + ':step');
  for (let i = 0; i < count; i++) {
    const out = simFn(state, i * dt, dt, i, r);
    if (out !== undefined) state = out;
    frames[i] = typeof structuredClone === 'function' ? structuredClone(state) : JSON.parse(JSON.stringify(state));
  }
  const bakedApi = {
    dt, frames,
    at(t) { return frames[clamp(Math.round(t / dt), 0, frames.length - 1)]; },
  };
  BAKED.set(key, bakedApi);
  return bakedApi;
}

// ---------- boil 沸腾种子 ----------
let BOILN = 0;
const jit = a => (random() * 2 - 1) * a;
function boilSeed(key) {
  let h = 2166136261;
  const s = String(key) + '|' + BOILN;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  randomSeed(h >>> 0);
}

// ---------- 几何点列工具 + 有机边缘色带/天空晕染（根治直线边界伪影） ----------
function guardPts(pts) {
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      throw new Error(`几何点列包含 NaN/Infinity（索引 ${i}: ${JSON.stringify(p)}）`);
    }
  }
  return pts;
}

function rectPts(x, y, w, h, j = 0) {
  return [
    [x + jit(j), y + jit(j)], [x + w / 2 + jit(j), y + jit(j) * 0.5], [x + w + jit(j), y + jit(j)],
    [x + w + jit(j) * 0.5, y + h / 2], [x + w + jit(j), y + h + jit(j)], [x + w / 2 + jit(j), y + h + jit(j) * 0.5],
    [x + jit(j), y + h + jit(j)], [x + jit(j) * 0.5, y + h / 2],
  ];
}

// 有机波动边缘色带（替代 rectPts 画海面/天空带/云层，杜绝水平直边）
function bandPts(y, amp = 28, seed = 1, o = {}) {
  const x0 = o.x0 ?? -120, x1 = o.x1 ?? W + 120;
  const bottom = o.bottom ?? H + 140;
  const topMode = !!o.toTop;
  const steps = o.steps ?? 24;
  const freq = o.freq ?? 2.3;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const x = lerp(x0, x1, u);
    const wave = Math.sin(u * Math.PI * freq + seed * 1.7) * amp * 0.65
      + Math.sin(u * Math.PI * freq * 2.4 + seed * 3.1) * amp * 0.25
      + (hash(i * 19 + seed * 73) - 0.5) * amp * 0.35;
    pts.push([x, y + wave]);
  }
  if (topMode) {
    pts.push([x1, -140], [x0, -140]);
  } else {
    pts.push([x1, bottom], [x0, bottom]);
  }
  return pts;
}

// 整屏有机水彩天空晕染（所有几何边界落在画外，中间色带自然交融）
function skyWash(f, stops = null, o = {}) {
  const seed = o.seed ?? 5;
  const cols = stops && stops.length ? stops : [
    f.S.color('ground'),
    f.S.mix(f.S.color('ground'), f.S.color('main', 0), f.S.isDark() ? 0.35 : 0.25),
    f.S.mix(f.S.color('ground'), f.S.color('accent', 0), f.S.isDark() ? 0.18 : 0.15),
  ];
  boilSeed(`skyWash:${seed}`);
  const dark = f.S.isDark();
  for (let i = 0; i < cols.length; i++) {
    const yMid = lerp(f.H * 0.18, f.H * 0.92, i / Math.max(1, cols.length - 1));
    const pts = bandPts(yMid, f.H * 0.055, seed + i * 11, { toTop: i === 0, steps: 20 });
    paint(pts, {
      wash: dark ? cols[i] : undefined,
      washOp: dark ? 190 : undefined,
      fill: dark ? undefined : cols[i],
      fillOp: o.fillOp ?? 135,
      bleed: 0.28,
      tex: 0.55,
      border: 0.08,
      ink: null,
    });
  }
}

function ellPts(cx, cy, rx, ry, n = 28, j = 0, rot = 0) {
  const p = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * TAU;
    p.push([cx + Math.cos(a) * rx + jit(j), cy + Math.sin(a) * ry + jit(j)]);
  }
  return p;
}
function rrPts(x, y, w, h, r, j = 0) {
  r = Math.min(r, w / 2, h / 2);
  const p = [], s = 5;
  const corner = (cx, cy, a0) => {
    for (let i = 0; i <= s; i++) {
      const a = a0 + (i / s) * (Math.PI / 2);
      p.push([cx + Math.cos(a) * r + jit(j), cy + Math.sin(a) * r + jit(j)]);
    }
  };
  corner(x + w - r, y + r, -Math.PI / 2);
  corner(x + w - r, y + h - r, 0);
  corner(x + r, y + h - r, Math.PI / 2);
  corner(x + r, y + r, Math.PI);
  return p;
}
function starPts(cx, cy, r, inner = 0.38, n = 5, rot = -Math.PI / 2) {
  const p = [];
  for (let i = 0; i < n * 2; i++) {
    const a = rot + (i * Math.PI) / n, q = i % 2 ? r * inner : r;
    p.push([cx + Math.cos(a) * q, cy + Math.sin(a) * q]);
  }
  return p;
}
function heartPts(cx, cy, r, n = 28) {
  const p = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    const hx = 16 * Math.pow(Math.sin(a), 3);
    const hy = -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a));
    p.push([cx + (hx / 16) * r, cy + (hy / 16) * r]);
  }
  return p;
}
function through(P, n = 6) {
  if (P.length < 3) return P.slice();
  const out = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    for (let k = 0; k < n; k++) {
      const u = k / n, u2 = u * u, u3 = u2 * u;
      out.push([0, 1].map(d => 0.5 * (2 * p1[d] + (p2[d] - p0[d]) * u + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * u2 + (3 * p1[d] - p0[d] - 3 * p2[d] + p3[d]) * u3)));
    }
  }
  out.push(P[P.length - 1]);
  return out;
}
function ribbon(P, w0, w1 = w0) {
  const C = through(P), n = C.length, L = [], R = [];
  for (let i = 0; i < n; i++) {
    const a = C[Math.max(0, i - 1)], b = C[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
    const w = lerp(w0, w1, i / Math.max(1, n - 1)) / 2;
    L.push([C[i][0] - (dy / d) * w, C[i][1] + (dx / d) * w]);
    R.push([C[i][0] + (dy / d) * w, C[i][1] - (dx / d) * w]);
  }
  return L.concat(R.reverse());
}

// ---------- V2 2D 压感有机墨线 ink(g, pts, opts)（替代生硬恒宽 Canvas stroke） ----------
function ink(g, pts, o = {}) {
  if (!pts || pts.length < 2) return;
  const smooth = pts.length >= 3 ? through(pts, o.subdiv ?? 5) : pts;
  const w0 = o.w0 ?? 3.5;
  const w1 = o.w1 ?? (w0 * 0.35);
  const pressure = o.pressure || (u => Math.sin(u * Math.PI) * 0.7 + 0.3);
  const wobble = o.wobble ?? 1.2;
  const seed = o.seed ?? 13;
  const col = o.color || (window.__CUR_STYLE ? window.__CUR_STYLE.color('ink') : '#2B2233');
  const alpha = o.alpha ?? 0.92;

  const L = [], R = [];
  for (let i = 0; i < smooth.length; i++) {
    const u = i / Math.max(1, smooth.length - 1);
    const a = smooth[Math.max(0, i - 1)], b = smooth[Math.min(smooth.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
    const nx = -dy / d, ny = dx / d;
    const pw = lerp(w0, w1, u) * pressure(u);
    const j = (hash(i * 17.3 + BOILN * 31 + seed) - 0.5) * wobble;
    const cx = smooth[i][0] + nx * j, cy = smooth[i][1] + ny * j;
    L.push([cx + nx * pw * 0.5, cy + ny * pw * 0.5]);
    R.push([cx - nx * pw * 0.5, cy - ny * pw * 0.5]);
  }
  const poly = L.concat(R.reverse());
  g.save();
  g.globalAlpha = clamp(alpha, 0, 1);
  g.fillStyle = col;
  g.beginPath();
  g.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]);
  g.closePath();
  g.fill();
  g.restore();
}

// ---------- p5.brush 安全封装 + 遥测计数 ----------
let FRAME_STATS = null;
let glowTex = null;

function centred(pts, drawFn) {
  if (!pts || !pts.length) return;
  guardPts(pts);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  push(); translate(cx, cy);
  drawFn(pts.map(([x, y]) => [x - cx, y - cy]));
  pop();
}

function paint(pts, o = {}) {
  if (FRAME_STATS) { FRAME_STATS.paintCalls++; if (o.fill) FRAME_STATS.fillCalls++; }
  const inkDefault = window.__CUR_STYLE ? window.__CUR_STYLE.color('ink') : '#2B2233';
  centred(pts, (P) => {
    if (o.wash || o.fill || o.hatch) {
      if (o.wash) brush.wash(o.wash, o.washOp ?? 255); else brush.noWash();
      if (o.fill) {
        brush.fill(o.fill, o.fillOp ?? 170);
        brush.fillBleed(o.bleed ?? 0.12);
        brush.fillTexture(o.tex ?? 0.4, o.border ?? 0.35);
      } else brush.noFill();
      if (o.hatch) {
        brush.hatch(o.hatch.d, o.hatch.a, o.hatch.o || { rand: 0.15 });
        brush.hatchStyle(o.hatch.b || 'HB', o.hatch.c || inkDefault, o.hatch.w || 1);
      } else brush.noHatch();
      brush.noStroke();
      if (o.curv) { brush.beginShape(o.curv); for (const p of P) brush.vertex(p[0], p[1]); brush.endShape(true); }
      else brush.polygon(P);
    }
    if (o.ink !== null) {
      brush.noWash(); brush.noFill(); brush.noHatch();
      brush.set(o.br || 'ink', o.ink || inkDefault, o.sw ?? 1);
      brush.beginShape(o.curv || 0); for (const p of P) brush.vertex(p[0], p[1]); brush.endShape(true);
    }
  });
}

function inkLine(pts, sw = 1, col = null, br = 'ink', curv = 0.5) {
  if (FRAME_STATS) FRAME_STATS.paintCalls++;
  const c = col || (window.__CUR_STYLE ? window.__CUR_STYLE.color('ink') : '#2B2233');
  centred(pts, (P) => {
    brush.noFill(); brush.noWash(); brush.noHatch();
    brush.set(br, c, sw);
    brush.spline(P, curv);
  });
}

function flushBrush() {
  push(); resetMatrix(); translate(-W / 2, -H / 2);
  brush.noStroke(); brush.noHatch(); brush.noWash();
  brush.fill('#000000', 1); brush.fillBleed(0); brush.fillTexture(0, 0);
  brush.polygon([[-60, -60], [-50, -60], [-50, -50]]);
  brush.noFill();
  pop();
}

function resetBrushState() {
  brush.noFill(); brush.noWash(); brush.noHatch(); brush.noStroke();
}

function glow(x, y, r, col = '#FFC766', a = 1) {
  if (a <= 0 || r < 1) return;
  flushBrush();
  const c = color(col), rr = r * (1 + jit(0.025));
  push();
  blendMode(ADD);
  tint(red(c), green(c), blue(c), 160 * clamp(a));
  image(glowTex, x - rr, y - rr, 2 * rr, 2 * rr);
  noTint();
  blendMode(BLEND);
  pop();
}

function makeGlowTex() {
  const g = createGraphics(256, 256); g.pixelDensity(1);
  const c = g.drawingContext, gr = c.createRadialGradient(128, 128, 0, 128, 128, 128);
  [[0, 1], [0.18, 0.8], [0.45, 0.32], [0.75, 0.08], [1, 0]].forEach(([s, a]) => gr.addColorStop(s, `rgba(255,255,255,${a})`));
  c.fillStyle = gr; c.fillRect(0, 0, 256, 256);
  return g;
}

// ---------- 统一共享相机 ----------
function createCam() {
  let state = { cx: W / 2, cy: H / 2, zoom: 1, rot: 0, active: false };
  let p5Depth = 0;
  const cam = {
    get cx() { return state.cx; },
    get cy() { return state.cy; },
    get zoom() { return state.zoom; },
    get rot() { return state.rot; },
    get active() { return state.active; },
    set(cx = W / 2, cy = H / 2, zoom = 1, rot = 0) {
      if (![cx, cy, zoom, rot].every(Number.isFinite)) throw new Error(`cam.set 收到 NaN/Infinity: ${[cx, cy, zoom, rot]}`);
      state = { cx, cy, zoom, rot, active: true };
    },
    reset() { state = { cx: W / 2, cy: H / 2, zoom: 1, rot: 0, active: false }; },
    apply(ctx2d) {
      if (!state.active) return;
      ctx2d.translate(W / 2, H / 2);
      if (state.rot) ctx2d.rotate(state.rot);
      if (state.zoom !== 1) ctx2d.scale(state.zoom, state.zoom);
      ctx2d.translate(-state.cx, -state.cy);
    },
    beginP5(cx = W / 2, cy = H / 2, zoom = 1, rot = 0) {
      cam.set(cx, cy, zoom, rot);
      push(); translate(W / 2, H / 2); rotate(rot); scale(zoom); translate(-cx, -cy);
      p5Depth++;
    },
    endP5() {
      if (p5Depth <= 0) throw new Error('cam.endP5() 多余调用（没有配对的 cam.beginP5）');
      pop(); p5Depth--;
    },
    assertBalanced(label) {
      if (p5Depth !== 0) {
        const d = p5Depth; p5Depth = 0;
        throw new Error(`${label}: cam.beginP5() 与 cam.endP5() 未配对（残留深度 ${d}）`);
      }
    },
    toScreen(x, y) {
      if (!state.active) return [x, y];
      const c = Math.cos(state.rot), s = Math.sin(state.rot);
      const dx = (x - state.cx) * state.zoom, dy = (y - state.cy) * state.zoom;
      return [W / 2 + dx * c - dy * s, H / 2 + dx * s + dy * c];
    },
  };
  return cam;
}

// ---------- 统一风格调色（grade）+ 纸纹/胶片颗粒 finish 层 ----------
let staticPaperCanvas = null, filmNoiseCanvas = null;

function makeStaticPaper() {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d'), r = createRng('mv-paper-grain');
  const id = c.createImageData(W, H), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 255 - (r() < 0.55 ? r() * r() * 34 : 0);
    d[i] = v; d[i + 1] = v - 1; d[i + 2] = v - 3; d[i + 3] = 255;
  }
  c.putImageData(id, 0, 0);
  const gr = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.72);
  gr.addColorStop(0, 'rgba(255,255,255,0)');
  gr.addColorStop(1, 'rgba(115,90,65,0.34)');
  c.fillStyle = gr; c.fillRect(0, 0, W, H);
  return cv;
}

function makeFilmTile() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
  const c = cv.getContext('2d'), r = createRng('mv-film-tile');
  const id = c.createImageData(256, 256), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.round(128 + (r() - 0.5) * 90);
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  c.putImageData(id, 0, 0);
  return cv;
}

// 统一风格色调映射：让位图素材与代码层进入同一套温色/冷色和谐域
function applyColorGrade(ctx, styleApi) {
  if (PROJECT.grade === false) return;
  const dark = styleApi.isDark();
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = dark ? 0.10 : 0.08;
  const gr = ctx.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, styleApi.color('light'));
  gr.addColorStop(0.55, styleApi.color('main', 0));
  gr.addColorStop(1, styleApi.color('ground'));
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function applyFinish(ctx, styleApi, t, overrideKind) {
  applyColorGrade(ctx, styleApi);
  const kind = overrideKind && overrideKind !== 'auto' ? overrideKind : styleApi.get('surface.kind', 'paper');
  if (kind === 'none') return;
  const amount = clamp(styleApi.get('surface.amount', 0.34), 0, 1);
  if (amount <= 0.01) return;

  if (kind === 'paper') {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = clamp(amount * 2.2, 0, 1);
    ctx.drawImage(staticPaperCanvas, 0, 0, W, H);
    ctx.restore();
    return;
  }

  if (kind === 'film') {
    const frameIdx = Math.floor(t * FPS);
    const ox = Math.floor(hash(frameIdx * 13.7 + 1) * 256);
    const oy = Math.floor(hash(frameIdx * 29.3 + 5) * 256);
    const scale = styleApi.get('surface.scale', 1.3);
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = clamp(amount * 0.9, 0, 0.7);
    const pat = ctx.createPattern(filmNoiseCanvas, 'repeat');
    ctx.translate(-ox, -oy);
    ctx.scale(scale, scale);
    ctx.fillStyle = pat;
    ctx.fillRect(ox / scale, oy / scale, (W + 256) / scale, (H + 256) / scale);
    ctx.restore();
  }
}

// ---------- 离屏画布与主合成管线 ----------
let outC = null, outX = null;
let shotCvA = null, shotXA = null, shotCvB = null, shotXB = null;
let auditThumbC = null, auditThumbX = null;
let lineScanC = null, lineScanX = null;
let AUDIO_API = null, LYRICS_API = null;
const IMAGE_CACHE = new Map();

function makeOffscreen() {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  return [c, c.getContext('2d', { willReadFrequently: false })];
}

function defineBrushes() {
  brush.add('ink', { type: 'default', weight: 5, scatter: 0.25, sharpness: 0.8, grain: 40, opacity: 235, spacing: 0.2, pressure: [1.15, 0.75], rotate: 'natural', noise: 0.15 });
  brush.add('inkfine', { type: 'default', weight: 2.6, scatter: 0.15, sharpness: 0.85, grain: 40, opacity: 230, spacing: 0.2, pressure: [1.1, 0.8], rotate: 'natural', noise: 0.1 });
  brush.add('dry', { type: 'default', weight: 14, scatter: 3, sharpness: 0.3, grain: 6, opacity: 90, spacing: 0.6, pressure: [1, 0.6], rotate: 'natural', noise: 0.4 });
}

// ---------- V4：绘画 MV 判定与代码绘图遥测 ----------
const CODE_VISUAL_MODES = new Set(['vinyl', 'visualizer', 'kinetic_type', 'lyrics', 'spectrum', 'waveform', 'typography', 'rig']);
function isPaintedProject() {
  return PROJECT.assets === 'hybrid' && PROJECT.visual !== 'graphic' && window.__MV_PLAN_VISUAL !== 'graphic';
}
// 审片时拦截镜头层 draw() 内（引擎函数之外）的 Canvas 填充/描边/文字调用：用于 CODE_DRAWING / NON_LYRIC_TEXT
let CANVAS_WATCH_INSTALLED = false;
function installCanvasWatch() {
  if (CANVAS_WATCH_INSTALLED) return;
  CANVAS_WATCH_INSTALLED = true;
  const P = CanvasRenderingContext2D.prototype;
  const wrap = (name, kind) => {
    const orig = P[name];
    P[name] = function (...args) {
      if (FRAME_STATS && window.__MV_SCENE_DRAW && !window.__MV_ENGINE_DEPTH) {
        if (kind === 'text') FRAME_STATS.codeDraw.text++;
        else if (kind === 'fill' && (this.fillStyle instanceof CanvasGradient)) FRAME_STATS.codeDraw.grad++;
        else FRAME_STATS.codeDraw.shape++;
      }
      return orig.apply(this, args);
    };
  };
  wrap('fill', 'fill'); wrap('fillRect', 'fill'); wrap('stroke', 'stroke'); wrap('strokeRect', 'stroke');
  wrap('fillText', 'text'); wrap('strokeText', 'text');
}

function buildFrameObject(t, lt, dur, styleApi, cam, opts, cache, anchorBag, curCtx2d) {
  const rawF = {
    t, lt, dur,
    k: clamp(lt / Math.max(1e-6, dur)),
    W, H, fps: FPS,
    A: AUDIO_API,
    S: styleApi,
    L: LYRICS_API,
    cam,
    rng: createRng,
    bake,
    opts: opts || {},
    cache: cache || Object.freeze({}),
    image(path) { return IMAGE_CACHE.get(path) || null; },
    anchor(name, x, y, r = 60) {
      if (anchorBag && Number.isFinite(x) && Number.isFinite(y)) {
        const [sx, sy] = cam.toScreen(x, y);
        anchorBag[name] = { x: sx, y: sy, r: r * cam.zoom };
      }
    },
    asset(id, assetOpts = {}) {
      if (!curCtx2d) throw new Error('f.asset() 必须在 surface:"2d" 层中调用');
      return window.MV_ASSETS.draw(curCtx2d, proxyF, id, assetOpts);
    },
    pose(id, timeArg, poseOpts = {}) {
      if (!curCtx2d) throw new Error('f.pose() 必须在 surface:"2d" 层中调用');
      return window.MV_ASSETS.pose(curCtx2d, proxyF, id, timeArg ?? t, poseOpts);
    },
    plate(layers, plateOpts = {}) {
      if (!curCtx2d) throw new Error('f.plate() 必须在 surface:"2d" 层中调用');
      return window.MV_ASSETS.plate(curCtx2d, proxyF, layers, plateOpts);
    },
    // V4：同构图双底图从锚点有机扩散（图 5 范式），画面全部来自 ComfyUI 位图
    spread(idA, idB, p, spreadOpts = {}) {
      if (!curCtx2d) throw new Error('f.spread() 必须在 surface:"2d" 层中调用');
      return window.MV_ASSETS.spread(curCtx2d, proxyF, idA, idB, p, spreadOpts);
    },
    // V4：ComfyUI 抠图小素材的非均匀景深粒子（花瓣/落叶/尘絮/光斑）
    scatter(ids, scatterOpts = {}) {
      if (!curCtx2d) throw new Error('f.scatter() 必须在 surface:"2d" 层中调用');
      return window.MV_ASSETS.scatter(curCtx2d, proxyF, ids, scatterOpts);
    },
    // V4：本镜承托面屏幕 y（px），需先绘制声明了 groundY 的底图；未声明返回 null
    groundY() { return window.MV_ASSETS.groundY(); },
    reportAsset(rec) {
      if (!FRAME_STATS) return;
      FRAME_STATS.assets.push(rec);
    },
    tag(name, bbox) {
      if (!FRAME_STATS) return;
      const [x, y, w, h] = Array.isArray(bbox) ? bbox : [bbox.x, bbox.y, bbox.w, bbox.h];
      if (![x, y, w, h].every(Number.isFinite)) return;
      FRAME_STATS.tags.push({
        name: String(name),
        x: x / W, y: y / H, w: w / W, h: h / H,
        cx: (x + w / 2) / W, cy: (y + h / 2) / H,
        area: Math.max(0, (w * h) / (W * H)),
        outOfBounds: x < -w * 0.2 || y < -h * 0.2 || x + w > W * 1.2 || y + h > H * 1.2,
      });
    },
    reportRig(id, data) {
      if (!FRAME_STATS) return;
      FRAME_STATS.rigs.push({ id: String(id), ...data });
    },
    reportText(text, bbox, fontCss, fillHex, charsPerSec = null) {
      if (!FRAME_STATS) return;
      const [x, y, w, h] = bbox;
      const overflow = x < 0 || y < 0 || x + w > W || y + h > H;
      FRAME_STATS.texts.push({ text: String(text).slice(0, 20), bbox: [Math.round(x), Math.round(y), Math.round(w), Math.round(h)], font: fontCss, fill: fillHex, overflow, cps: charsPerSec });
    },
  };
  const proxyF = new Proxy(rawF, {
    get(target, prop, receiver) {
      if (prop === 'then') return undefined;
      if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
      const hints = { audio: 'f.A', style: 'f.S', lyrics: 'f.L', width: 'f.W', height: 'f.H', time: 'f.t' };
      const hint = hints[String(prop)] ? `，是否指 ${hints[String(prop)]}？` : '';
      throw new Error(`f.${String(prop)} 不存在${hint}可用成员：${Object.keys(target).join(', ')}`);
    },
  });
  return proxyF;
}

// ---------- 单个 Shot 的分层渲染 ----------
let PENDING_BRUSH_TASK = null;

function resolveLayerSurface(layer) {
  if (layer.surface) return layer.surface;
  if (layer.mode && MV.hasMode(layer.mode)) return MV.getMode(layer.mode).surface;
  return '2d';
}

function validateShotLayers(shot) {
  let seen2d = false;
  for (let i = 0; i < shot.layers.length; i++) {
    const s = resolveLayerSurface(shot.layers[i]);
    if (s === 'brush' && seen2d) {
      throw new Error(`Shot "${shot.id}" 第 ${i} 层违规：surface:'brush' 层必须连续位于镜头最底层，不能放在 2d 层之后`);
    }
    if (s !== 'brush') seen2d = true;
  }
}

async function renderShotToCanvas(shot, targetCanvas, targetCtx, t, anchorBag = {}) {
  validateShotLayers(shot);
  const lt = Math.max(0, t - shot.at);
  const dur = Math.max(0.001, shot.dur);
  const styleApi = MV_STYLE_STORE.get(shot.style || PROJECT.style);
  window.__CUR_STYLE = styleApi;
  BOILN = Math.floor(t * styleApi.get('motion.boilFps', 12));

  const cam = createCam();
  if (window.MV_ASSETS?.beginShot) window.MV_ASSETS.beginShot();
  const brushLayers = [], twoDLayers = [];
  for (let i = 0; i < shot.layers.length; i++) {
    const L = shot.layers[i];
    if (resolveLayerSurface(L) === 'brush') brushLayers.push({ L, i });
    else twoDLayers.push({ L, i });
    if (FRAME_STATS && L.mode && CODE_VISUAL_MODES.has(L.mode)) FRAME_STATS.codeModes.push(`${shot.id}:${L.mode}`);
  }
  if (FRAME_STATS && brushLayers.length) FRAME_STATS.brushLayers += brushLayers.length;

  targetCtx.save();
  targetCtx.globalCompositeOperation = 'source-over';
  targetCtx.globalAlpha = 1;
  targetCtx.clearRect(0, 0, W, H);

  if (brushLayers.length > 0) {
    PENDING_BRUSH_TASK = () => {
      push();
      translate(-W / 2, -H / 2);
      boilSeed(`shot:${shot.id}`);
      noiseSeed(77);
      resetBrushState();
      background(styleApi.color('ground'));
      for (const { L, i } of brushLayers) {
        const modeDef = L.mode ? MV.getMode(L.mode) : null;
        const mergedOpts = { ...(modeDef?.params || {}), ...(L.opts || {}) };
        const f = buildFrameObject(t, lt, dur, styleApi, cam, mergedOpts, modeDef ? MV.getCache(L.mode) : null, anchorBag, null);
        const drawFn = L.draw || modeDef?.preset;
        if (!drawFn) throw new Error(`Shot "${shot.id}" layer #${i} 缺少 draw 或 preset`);
        boilSeed(`shot:${shot.id}:L${i}`);
        drawFn(window, f);
        cam.assertBalanced(`Shot "${shot.id}" layer #${i}`);
      }
      flushBrush();
      resetBrushState();
      pop();
    };
    await redraw();
    PENDING_BRUSH_TASK = null;
    targetCtx.drawImage(drawingContext.canvas, 0, 0, W, H);
  } else if (!shot.transparent) {
    targetCtx.fillStyle = styleApi.color('ground');
    targetCtx.fillRect(0, 0, W, H);
  }

  for (const { L, i } of twoDLayers) {
    const modeDef = L.mode ? MV.getMode(L.mode) : null;
    const mergedOpts = { ...(modeDef?.params || {}), ...(L.opts || {}) };
    const f = buildFrameObject(t, lt, dur, styleApi, cam, mergedOpts, modeDef ? MV.getCache(L.mode) : null, anchorBag, targetCtx);
    const drawFn = L.draw || modeDef?.preset;
    if (!drawFn) throw new Error(`Shot "${shot.id}" layer #${i} 缺少 draw 或 preset`);
    const alpha = typeof L.opacity === 'function' ? L.opacity(f) : (L.opacity ?? 1);
    if (alpha <= 0.002) continue;
    targetCtx.save();
    targetCtx.globalCompositeOperation = L.blend || 'source-over';
    targetCtx.globalAlpha = clamp(alpha, 0, 1);
    window.__MV_SCENE_DRAW = true;
    try { drawFn(targetCtx, f); } finally { window.__MV_SCENE_DRAW = false; }
    targetCtx.restore();
  }

  targetCtx.restore();
  return styleApi;
}

async function renderFrame(t, opts = {}) {
  const t0 = performance.now();
  FRAME_STATS = { paintCalls: 0, fillCalls: 0, tags: [], texts: [], rigs: [], assets: [], shotId: null, codeDraw: { shape: 0, grad: 0, text: 0 }, brushLayers: 0, codeModes: [], transition: null };

  const { SHOTS, TRACKS } = MV_TIMELINE;
  outX.save();
  outX.globalCompositeOperation = 'source-over';
  outX.globalAlpha = 1;
  outX.clearRect(0, 0, W, H);

  let activeStyle = MV_STYLE_STORE.get(PROJECT.style);

  if (window.LOOP) {
    const styleApi = activeStyle;
    window.__CUR_STYLE = styleApi;
    BOILN = Math.floor(t * styleApi.get('motion.boilFps', 12));
    const cam = createCam();
    const f = buildFrameObject(t, t, window.LOOP.len || 4, styleApi, cam, {}, null, {}, outX);
    if (window.LOOP.surface === 'brush') {
      PENDING_BRUSH_TASK = () => {
        push(); translate(-W / 2, -H / 2); resetBrushState(); background(styleApi.color('ground'));
        window.LOOP(window, f);
        flushBrush(); resetBrushState(); pop();
      };
      await redraw(); PENDING_BRUSH_TASK = null;
      outX.drawImage(drawingContext.canvas, 0, 0, W, H);
    } else {
      outX.fillStyle = styleApi.color('ground'); outX.fillRect(0, 0, W, H);
      window.LOOP(outX, f);
    }
  } else if (!SHOTS.length) {
    outX.fillStyle = activeStyle.color('ground');
    outX.fillRect(0, 0, W, H);
    outX.fillStyle = activeStyle.color('ink');
    outX.font = activeStyle.font('display').css(Math.round(H * 0.045));
    outX.textAlign = 'center'; outX.textBaseline = 'middle';
    outX.fillText('mv-studio V2 ready — add shots([...]) in src/scenes/', W / 2, H / 2);
  } else {
    let idx = 0;
    for (let i = 0; i < SHOTS.length; i++) if (t >= SHOTS[i].at) idx = i;
    const shotA = SHOTS[idx];
    const shotB = idx + 1 < SHOTS.length ? SHOTS[idx + 1] : null;
    FRAME_STATS.shotId = shotA.id;

    const transDur = shotA.out && shotB ? Math.min(shotA.out.dur || 0.55, shotA.dur * 0.5) : 0;
    const endA = shotA.at + shotA.dur;
    const inTrans = transDur > 0 && t >= endA - transDur && t < endA;

    if (inTrans && shotB) {
      const p = clamp((t - (endA - transDur)) / transDur);
      const anchorsA = {}, anchorsB = {};
      const stA = await renderShotToCanvas(shotA, shotCvA, shotXA, t, anchorsA);
      await renderShotToCanvas(shotB, shotCvB, shotXB, Math.max(shotB.at, t), anchorsB);
      activeStyle = stA;
      const transF = buildFrameObject(t, t - (endA - transDur), transDur, stA, createCam(), {}, null, {}, outX);
      const tinfo = MV_TIMELINE.compositeTransition(outX, shotCvA, shotCvB, shotA.out, p, W, H, stA, { t, f: transF, anchorsA, anchorsB, painted: isPaintedProject() });
      FRAME_STATS.transition = { from: shotA.id, p: +p.toFixed(3), ...(tinfo || {}) };
    } else {
      activeStyle = await renderShotToCanvas(shotA, shotCvA, shotXA, t, {});
      outX.drawImage(shotCvA, 0, 0);
    }

    let hasFinish = false;
    for (const tr of TRACKS) {
      if (t < tr.from || t >= tr.to) continue;
      if (tr.finish) {
        applyFinish(outX, activeStyle, t, tr.finish);
        hasFinish = true;
        continue;
      }
      const modeDef = tr.mode ? MV.getMode(tr.mode) : null;
      const mergedOpts = { ...(modeDef?.params || {}), ...(tr.opts || {}) };
      const trDur = Number.isFinite(tr.to) ? (tr.to - tr.from) : Math.max(0.1, DUR - tr.from);
      const f = buildFrameObject(t, t - tr.from, trDur, activeStyle, createCam(), mergedOpts, modeDef ? MV.getCache(tr.mode) : null, {}, outX);
      const drawFn = tr.draw || modeDef?.preset;
      if (!drawFn) continue;
      const alpha = typeof tr.opacity === 'function' ? tr.opacity(f) : (tr.opacity ?? 1);
      if (alpha <= 0.002) continue;
      outX.save();
      outX.globalCompositeOperation = tr.blend || 'source-over';
      outX.globalAlpha = clamp(alpha, 0, 1);
      drawFn(outX, f);
      outX.restore();
    }
    if (!hasFinish) applyFinish(outX, activeStyle, t, 'auto');
  }

  if (opts.guides) drawGuidesOverlay(outX, t, FRAME_STATS.shotId, activeStyle);

  outX.restore();
  const ms = Math.round(performance.now() - t0);
  const stats = { ...FRAME_STATS, ms, styleId: activeStyle.id };
  FRAME_STATS = null;
  return stats;
}

function drawGuidesOverlay(c, t, shotId, styleApi) {
  c.save();
  c.strokeStyle = 'rgba(0, 210, 255, 0.42)';
  c.lineWidth = 2;
  c.setLineDash([10, 8]);
  for (const r of [1 / 3, 2 / 3]) {
    c.beginPath(); c.moveTo(W * r, 0); c.lineTo(W * r, H); c.stroke();
    c.beginPath(); c.moveTo(0, H * r); c.lineTo(W, H * r); c.stroke();
  }
  const safeY = Math.round(H * 0.88);
  c.strokeStyle = 'rgba(255, 95, 110, 0.72)';
  c.beginPath(); c.moveTo(0, safeY); c.lineTo(W, safeY); c.stroke();
  c.setLineDash([]);
  const tagTxt = `${shotId || 'loop'} · t=${t.toFixed(2)}s · ${styleApi.id}`;
  c.font = 'bold 20px monospace';
  const tw = Math.ceil(c.measureText(tagTxt).width) + 28;
  c.fillStyle = 'rgba(15, 18, 28, 0.78)';
  c.fillRect(W - tw - 16, 16, tw, 40);
  c.fillStyle = '#FFFFFF';
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(tagTxt, W - tw - 2, 36);
  c.restore();
}

// ---------- V2 长直线伪影检测器（320x180 逐行/逐列梯度扫描，专抓横贯细直线与硬边） ----------
function detectStraightLines() {
  const sw = 320, sh = Math.max(90, Math.round((320 * H) / W));
  if (!lineScanC || lineScanC.width !== sw || lineScanC.height !== sh) {
    lineScanC = document.createElement('canvas'); lineScanC.width = sw; lineScanC.height = sh;
    lineScanX = lineScanC.getContext('2d', { willReadFrequently: true });
  }
  lineScanX.drawImage(outC, 0, 0, sw, sh);
  const d = lineScanX.getImageData(0, 0, sw, sh).data;
  const luma = new Float32Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    const o = i * 4;
    luma[i] = (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]) / 255;
  }

  const hits = [];
  // 扫描水平细线：与上下 2px 亮度突变且跨度 > 60% 画宽（避开底部字幕带 y > 0.85H）
  const maxScanY = Math.floor(sh * 0.85);
  let lastY = -10;
  for (let y = 4; y < maxScanY; y++) {
    let run = 0, maxRun = 0, activeCols = 0;
    for (let x = 2; x < sw - 2; x++) {
      const idx = y * sw + x;
      const gUp = Math.abs(luma[idx] - luma[idx - sw * 2]);
      const gDn = Math.abs(luma[idx] - luma[idx + sw * 2]);
      const isThinPeak = (gUp > 0.032 && gDn > 0.032) || (Math.abs(luma[idx] - luma[idx - sw]) > 0.045);
      if (isThinPeak) { run++; activeCols++; if (run > maxRun) maxRun = run; }
      else run = 0;
    }
    const span = Math.max(maxRun / sw, activeCols / sw);
    if (span >= 0.62 && y - lastY > 5) {
      hits.push({ axis: 'H', pos: +(y / sh).toFixed(2), span: Math.round(span * 100) });
      lastY = y;
    }
  }
  return hits;
}

function analyzeCurrentFrame(prevPixels) {
  const tw = 64, th = 36;
  auditThumbX.drawImage(outC, 0, 0, tw, th);
  const data = auditThumbX.getImageData(0, 0, tw, th).data;
  const n = tw * th;
  let sumL = 0, sumL2 = 0, sumSat = 0, diffSum = 0;
  const hist = new Array(16).fill(0);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = data[o] / 255, g = data[o + 1] / 255, b = data[o + 2] / 255;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sumL += l; sumL2 += l * l;
    sumSat += Math.max(r, g, b) - Math.min(r, g, b);
    hist[Math.min(15, Math.floor(l * 16))]++;
    if (prevPixels) {
      diffSum += (Math.abs(data[o] - prevPixels[o]) + Math.abs(data[o + 1] - prevPixels[o + 1]) + Math.abs(data[o + 2] - prevPixels[o + 2])) / (3 * 255);
    }
  }
  const luma = sumL / n;
  const contrast = Math.sqrt(Math.max(0, sumL2 / n - luma * luma));
  const colorful = sumSat / n;
  const motionVal = prevPixels ? diffSum / n : null;

  const ramp = ' .:-=+*#%@';
  const asciiLines = [];
  for (let y = 0; y < 18; y++) {
    let row = '';
    for (let x = 0; x < 32; x++) {
      const o = ((y * 2) * tw + (x * 2)) * 4;
      const l = (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
      row += ramp[Math.min(ramp.length - 1, Math.floor(l * ramp.length))];
    }
    asciiLines.push(row);
  }
  return {
    luma: +luma.toFixed(3),
    contrast: +contrast.toFixed(3),
    colorful: +colorful.toFixed(3),
    motion: motionVal == null ? null : +motionVal.toFixed(4),
    lumaHist: hist.map(v => +(v / n).toFixed(4)),
    ascii: asciiLines.join('\n'),
    pixels: new Uint8ClampedArray(data),
  };
}

// ---------- 本地字体加载与校验 ----------
async function loadProjectFonts(usedStyleIds) {
  const loaded = [];
  const checked = new Set();
  for (const id of usedStyleIds) {
    const st = MV_STYLE_STORE.get(id);
    for (const slot of ['display', 'lyric']) {
      const cfg = st.get(`type.${slot}`, null);
      if (!cfg || !cfg.file) continue;
      const key = `${id}:${slot}:${cfg.file}`;
      if (checked.has(key)) continue;
      checked.add(key);
      const url = '/' + String(cfg.file).replace(/^\/+/, '');
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const buf = await res.arrayBuffer();
        const fam = `MV_${id.replace(/[^a-zA-Z0-9]/g, '_')}_${slot}`;
        const face = new FontFace(fam, buf);
        await face.load();
        document.fonts.add(face);
        cfg.loadedFamily = `"${fam}", ${cfg.fallback || 'sans-serif'}`;
        const ok = document.fonts.check(`24px "${fam}"`);
        loaded.push({ slot, file: cfg.file, family: fam, ok });
        if (!ok) throw new Error(`字体已加载但 document.fonts.check 校验失败: ${cfg.file}`);
      } catch (e) {
        if (cfg.required) throw e;
      }
    }
  }
  return loaded;
}

// ---------- p5 生命周期 ----------
async function setup() {
  const canvas = createCanvas(W, H, WEBGL);
  canvas.addClass('p5Canvas');
  pixelDensity(1);
  noLoop();
  brush.scaleBrushes(Math.max(2, Math.round(5 * (Math.min(W, H) / 1080))));
  defineBrushes();
  glowTex = makeGlowTex();
  staticPaperCanvas = makeStaticPaper();
  filmNoiseCanvas = makeFilmTile();

  outC = document.getElementById('out');
  outC.width = W; outC.height = H;
  outX = outC.getContext('2d', { willReadFrequently: true });
  [shotCvA, shotXA] = makeOffscreen();
  [shotCvB, shotXB] = makeOffscreen();
  auditThumbC = document.createElement('canvas'); auditThumbC.width = 64; auditThumbC.height = 36;
  auditThumbX = auditThumbC.getContext('2d', { willReadFrequently: true });

  const styleIds = new Set([PROJECT.style || 'warm-paper']);
  for (const s of MV_TIMELINE.SHOTS) if (s.style) styleIds.add(s.style);
  for (const id of styleIds) await MV_STYLE_STORE.load(id);

  if (PROJECT.audioFeatures) await MV_AUDIO.load(PROJECT.audioFeatures);
  if (PROJECT.lyrics) await MV_LYRICS.load(PROJECT.lyrics);
  AUDIO_API = MV_AUDIO.createApi();
  LYRICS_API = MV_LYRICS.createApi();

  // 混合模式下自动预加载 assets/gen/manifest.json 或 PROJECT.preloadAssets
  if (PROJECT.assets === 'hybrid' && window.MV_ASSETS) {
    const ids = new Set(Array.isArray(PROJECT.preloadAssets) ? PROJECT.preloadAssets : []);
    try {
      const mRes = await fetch('/assets/gen/manifest.json');
      if (mRes.ok) {
        const man = await mRes.json();
        for (const id of (man.ids || [])) ids.add(id);
      }
    } catch (_) {}
    await window.MV_ASSETS.preloadList(Array.from(ids), MV_STYLE_STORE.get(PROJECT.style));
  }

  const preloadImage = async (relPath) => {
    if (!relPath) return null;
    if (IMAGE_CACHE.has(relPath)) return IMAGE_CACHE.get(relPath);
    const img = new Image();
    await new Promise((ok, bad) => {
      img.onload = ok;
      img.onerror = () => bad(new Error(`图片加载失败: ${relPath}`));
      img.src = '/' + relPath.replace(/^\/+/, '');
    });
    IMAGE_CACHE.set(relPath, img);
    return img;
  };
  if (PROJECT.cover) await preloadImage(PROJECT.cover);

  window.__LOADED_FONTS = await loadProjectFonts(styleIds);

  await MV.runSetupAll({ W, H, FPS, DUR, PROJECT, A: AUDIO_API, L: LYRICS_API, S: MV_STYLE_STORE.get(PROJECT.style), bake, rng: createRng, image: preloadImage });

  window.ready = true;
  if (!location.search.includes('render')) devUI();
}

function draw() {
  if (!window.ready || !PENDING_BRUSH_TASK) return;
  PENDING_BRUSH_TASK();
}

// ---------- 对外渲染与 V2 全面体检接口 ----------
window.renderAt = async (t, type = 'image/png', q = 0.92, opts = {}) => {
  await renderFrame(t, opts);
  return outC.toDataURL(type, q);
};

window.renderLook = async (times, cols = 3, cellW = 540, crop = null, guides = false) => {
  const [, , cw, ch] = crop || [0, 0, W, H];
  const cellH = Math.round((cellW * ch) / cw);
  const rows = Math.ceil(times.length / cols);
  const sc = document.createElement('canvas');
  sc.width = cols * cellW; sc.height = rows * cellH;
  const c = sc.getContext('2d');
  const ms = [];
  for (let i = 0; i < times.length; i++) {
    const st = await renderFrame(times[i], { guides });
    ms.push(st.ms);
    const x = (i % cols) * cellW, y = Math.floor(i / cols) * cellH;
    const [cx, cy] = crop ? [crop[0], crop[1]] : [0, 0];
    c.drawImage(outC, cx, cy, cw, ch, x, y, cellW, cellH);
    const lbl = `${times[i].toFixed(2)}s ${st.shotId || ''}`.trim();
    c.font = 'bold 14px monospace';
    const lw = Math.ceil(c.measureText(lbl).width) + 14;
    c.fillStyle = 'rgba(12,14,20,0.75)';
    c.fillRect(x, y, lw, 26);
    c.fillStyle = '#FFFFFF';
    c.fillText(lbl, x + 7, y + 18);
  }
  return { url: sc.toDataURL('image/jpeg', 0.9), ms };
};

// ---------- V3 运动分解（128x72 亮度图：区分整体推拉平移 motnGlobal 与画面局部真实运动 motnLocal / novelty） ----------
let luma128C = null, luma128X = null;
const LW = 128, LH = 72;

function captureLuma128() {
  if (!luma128C) {
    luma128C = document.createElement('canvas');
    luma128C.width = LW; luma128C.height = LH;
    luma128X = luma128C.getContext('2d', { willReadFrequently: true });
  }
  luma128X.drawImage(outC, 0, 0, LW, LH);
  const d = luma128X.getImageData(0, 0, LW, LH).data;
  const out = new Float32Array(LW * LH);
  for (let i = 0; i < LW * LH; i++) {
    const o = i * 4;
    out[i] = (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]) / 255;
  }
  return out;
}

function sampleBilinear(buf, x, y) {
  const x0 = Math.max(0, Math.min(LW - 2, Math.floor(x)));
  const y0 = Math.max(0, Math.min(LH - 2, Math.floor(y)));
  const fx = x - x0, fy = y - y0;
  const i00 = y0 * LW + x0;
  const a = buf[i00] * (1 - fx) + buf[i00 + 1] * fx;
  const b = buf[i00 + LW] * (1 - fx) + buf[i00 + LW + 1] * fx;
  return a * (1 - fy) + b * fy;
}

function decomposedDiff(A, B, mode = 'short') {
  // 避开底部 14% 字幕区与四边裁切带，专测画面主体的真实局部运动（防止歌词淡入淡出或镜头微缩放伪造局部运动）
  const x0 = 14, x1 = LW - 14, y0 = 8, y1 = Math.floor(LH * 0.84);
  const cx = LW * 0.5, cy = LH * 0.5;
  const stride = 2;

  let rawSum = 0, rawCnt = 0;
  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      rawSum += Math.abs(A[y * LW + x] - B[y * LW + x]);
      rawCnt++;
    }
  }
  const raw = rawSum / Math.max(1, rawCnt);

  const scales = mode === 'long'
    ? [0.90, 0.94, 0.97, 1.0, 1.03, 1.06, 1.10, 1.14]
    : [0.992, 0.996, 1.0, 1.004, 1.008];
  const dxs = mode === 'long' ? [-10, -6, -3, 0, 3, 6, 10] : [-2, -1, 0, 1, 2];
  const dys = mode === 'long' ? [-6, -3, 0, 3, 6] : [-1, 0, 1];

  let best = raw, bestS = 1, bestDx = 0, bestDy = 0;
  // 粗搜最优整体缩放+平移（消除 Ken Burns 慢推）
  for (const s of scales) {
    for (const dx of dxs) {
      for (const dy of dys) {
        let sum = 0, cnt = 0;
        for (let y = y0; y < y1; y += stride * 2) {
          const sy = (y - cy) * s + cy + dy;
          if (sy < 1 || sy >= LH - 2) continue;
          for (let x = x0; x < x1; x += stride * 2) {
            const sx = (x - cx) * s + cx + dx;
            if (sx < 1 || sx >= LW - 2) continue;
            sum += Math.abs(A[y * LW + x] - sampleBilinear(B, sx, sy));
            cnt++;
          }
        }
        const m = sum / Math.max(1, cnt);
        if (m < best) { best = m; bestS = s; bestDx = dx; bestDy = dy; }
      }
    }
  }
  // 局部微调 1 轮精确消除亚像素推镜残差
  const fineScales = [bestS - 0.015, bestS - 0.005, bestS, bestS + 0.005, bestS + 0.015];
  const fineD = mode === 'long' ? [-1.5, -0.5, 0, 0.5, 1.5] : [-0.5, 0, 0.5];
  for (const s of fineScales) {
    for (const ddx of fineD) {
      for (const ddy of fineD) {
        const dx = bestDx + ddx, dy = bestDy + ddy;
        let sum = 0, cnt = 0;
        for (let y = y0; y < y1; y += stride) {
          const sy = (y - cy) * s + cy + dy;
          if (sy < 1 || sy >= LH - 2) continue;
          for (let x = x0; x < x1; x += stride) {
            const sx = (x - cx) * s + cx + dx;
            if (sx < 1 || sx >= LW - 2) continue;
            sum += Math.abs(A[y * LW + x] - sampleBilinear(B, sx, sy));
            cnt++;
          }
        }
        const m = sum / Math.max(1, cnt);
        if (m < best) { best = m; bestS = s; bestDx = dx; bestDy = dy; }
      }
    }
  }
  return {
    raw: +raw.toFixed(4),
    local: +best.toFixed(4),
    global: +Math.max(0, raw - best).toFixed(4),
    transform: { s: +bestS.toFixed(3), dx: +bestDx.toFixed(2), dy: +bestDy.toFixed(2) },
  };
}

// V3 Gate 3 演进条 + 差异热图 + 时间切片图（静态 PPT 在时间切片上呈平直横纹，一眼识破！）
window.renderEvolve = async (shotIds = null, cellW = 240) => {
  const { SHOTS } = MV_TIMELINE;
  const list = (SHOTS.length ? SHOTS : [{ id: 's01', at: 0, dur: DUR }]).filter(s => !shotIds || shotIds.includes(s.id));
  const cellH = Math.round((cellW * H) / W);
  const cols = 8; // 6 等距时刻 + 1 差异热图 + 1 时间切片图
  const cv = document.createElement('canvas');
  cv.width = cols * cellW;
  cv.height = Math.max(1, list.length) * (cellH + 26);
  const c = cv.getContext('2d');
  c.fillStyle = '#141720';
  c.fillRect(0, 0, cv.width, cv.height);

  for (let row = 0; row < list.length; row++) {
    const s = list[row];
    const ry = row * (cellH + 26);
    c.fillStyle = '#1e2433';
    c.fillRect(0, ry, cv.width, 26);
    c.fillStyle = '#ffffff';
    c.font = 'bold 14px monospace';
    c.fillText(`${s.id} (${s.at.toFixed(1)}-${(s.at + s.dur).toFixed(1)}s, dur=${s.dur.toFixed(1)}s) | 6帧演进 | 局部差异热图 | 中线时间切片`, 10, ry + 18);

    const y0 = ry + 26;
    const pts6 = Array.from({ length: 6 }, (_, i) => clamp(s.at + s.dur * (0.08 + 0.84 * (i / 5)), s.at, s.at + Math.max(0.01, s.dur - 0.02)));
    let lumaEarly = null, lumaLate = null;
    for (let i = 0; i < 6; i++) {
      await renderFrame(pts6[i]);
      const x = i * cellW;
      c.drawImage(outC, 0, 0, W, H, x, y0, cellW, cellH);
      c.fillStyle = 'rgba(0,0,0,0.68)';
      c.fillRect(x, y0, 62, 20);
      c.fillStyle = '#fff';
      c.font = 'bold 12px monospace';
      c.fillText(`${(pts6[i] - s.at).toFixed(1)}s`, x + 6, y0 + 14);
      if (i === 0) lumaEarly = captureLuma128();
      if (i === 5) lumaLate = captureLuma128();
    }

    // 第 7 格：整体变换补偿后的早晚局部差异热图
    const diffInfo = decomposedDiff(lumaEarly, lumaLate, 'long');
    const hmC = document.createElement('canvas');
    hmC.width = LW; hmC.height = LH;
    const hmX = hmC.getContext('2d');
    const hmData = hmX.createImageData(LW, LH);
    const { s: bs, dx: bdx, dy: bdy } = diffInfo.transform;
    for (let py = 0; py < LH; py++) {
      for (let px = 0; px < LW; px++) {
        const sx = (px - LW * 0.5) * bs + LW * 0.5 + bdx;
        const sy = (py - LH * 0.5) * bs + LH * 0.5 + bdy;
        const v = (sx >= 1 && sx < LW - 2 && sy >= 1 && sy < LH - 2)
          ? Math.abs(lumaEarly[py * LW + px] - sampleBilinear(lumaLate, sx, sy))
          : 0;
        const n = clamp(v * 6.5, 0, 1);
        const o = (py * LW + px) * 4;
        hmData.data[o] = Math.round(clamp(n * 2.2, 0, 1) * 255);
        hmData.data[o + 1] = Math.round(clamp(n * 1.8 - 0.4, 0, 1) * 255);
        hmData.data[o + 2] = Math.round((1 - n) * 90 + (n > 0.75 ? (n - 0.75) * 600 : 0));
        hmData.data[o + 3] = 255;
      }
    }
    hmX.putImageData(hmData, 0, 0);
    c.drawImage(hmC, 0, 0, LW, LH, 6 * cellW, y0, cellW, cellH);
    c.fillStyle = 'rgba(0,0,0,0.75)';
    c.fillRect(6 * cellW, y0, 130, 20);
    c.fillStyle = '#ffe082';
    c.font = 'bold 12px monospace';
    c.fillText(`nov=${diffInfo.local.toFixed(3)}`, 6 * cellW + 6, y0 + 14);

    // 第 8 格：中线时间切片图（48 时刻纵向采样横向拼接；静止/慢推呈平直条纹，真动画呈斜纹曲线！）
    const slices = 48;
    const sw = cellW / slices;
    const midX = Math.floor(W * 0.5);
    for (let k = 0; k < slices; k++) {
      const tk = clamp(s.at + s.dur * (0.04 + 0.92 * (k / (slices - 1))), s.at, s.at + Math.max(0.01, s.dur - 0.02));
      await renderFrame(tk);
      c.drawImage(outC, midX - 2, 0, 4, H, 7 * cellW + k * sw, y0, Math.ceil(sw + 0.5), cellH);
    }
    c.fillStyle = 'rgba(0,0,0,0.72)';
    c.fillRect(7 * cellW, y0, 96, 20);
    c.fillStyle = '#80e5ff';
    c.font = 'bold 12px monospace';
    c.fillText('time-slice', 7 * cellW + 6, y0 + 14);
  }
  return cv.toDataURL('image/jpeg', 0.9);
};

function shotsHaveNext(s) {
  const { SHOTS } = MV_TIMELINE;
  const i = SHOTS.indexOf(s);
  return i >= 0 && i < SHOTS.length - 1;
}

window.auditTimeline = async (planObj = null) => {
  const { SHOTS } = MV_TIMELINE;
  const list = SHOTS.length ? SHOTS : [{ id: 's01', at: 0, dur: DUR, style: PROJECT.style }];
  const shotReports = [];
  const transSummary = [];

  const planShotsById = new Map();
  if (planObj && Array.isArray(planObj.shots)) {
    for (const ps of planObj.shots) planShotsById.set(ps.id, ps);
  }
  window.__MV_PLAN_VISUAL = planObj?.visual || null;
  const PAINTED = isPaintedProject();
  installCanvasWatch();
  const actorFrameSets = [];   // V4 REUSED_SEQUENCE：[{id, keys:Set}]

  // V3 初始标定阈值（将在双样本上做实测校准）
  const TH = {
    motnLocalMin: 0.0085,   // 0.125s 间隔下，扣除整体推镜后的局部真实运动均值
    noveltyMin: 0.036,      // 10% -> 50% -> 90% 扣除整体缩放平移后的画面新意度
    bgNoveltyMin: 0.055,    // 无显眼动体且单底图时，要求更高的新意度（防止纯推镜空景）
    maxShotDur: 8.5,        // 默认单镜上限
    hardShotDur: 12.0,      // 硬上限（写明 long 理由也不可超过）
    maxFrozenSec: 3.5,      // 同一 actor 资产连续不换帧上限
    minMovingArea: 0.08,    // 非静态背景的可动前景/动体面积下限
  };

  for (const s of list) {
    const N = 10;
    const samples = Array.from({ length: N }, (_, i) => clamp(s.at + s.dur * (0.05 + (0.9 * i) / (N - 1)), s.at, s.at + Math.max(0.01, s.dur - 0.02)));
    const msArr = [], lumaArr = [], contArr = [], colArr = [], motArr = [];
    const tagTracks = new Map();
    const rigTracks = new Map();
    const assetTracks = new Map(); // tag -> [{t, id, frameKey, role, area, fromPose, poseMode, poseFps, poseUniqueCount, x, y, scale}]
    const texts = [];
    const codeDraw = { shape: 0, grad: 0, text: 0 }, codeModes = new Set(), missingAssets = new Set();
    let brushLayerHits = 0;
    let midAscii = '', midHist = null, straightLines = [];
    let luma10 = null, luma50 = null, luma90 = null;

    let prevPx = null;
    for (let i = 0; i < samples.length; i++) {
      const st = await renderFrame(samples[i]);
      const img = analyzeCurrentFrame(prevPx);
      prevPx = img.pixels;
      msArr.push(st.ms); lumaArr.push(img.luma); contArr.push(img.contrast); colArr.push(img.colorful);
      if (img.motion != null) motArr.push(img.motion);
      for (const tg of st.tags) {
        if (!tagTracks.has(tg.name)) tagTracks.set(tg.name, []);
        tagTracks.get(tg.name).push({ t: samples[i], cx: tg.cx, cy: tg.cy, area: tg.area, oob: tg.outOfBounds });
      }
      for (const rg of st.rigs) {
        if (!rigTracks.has(rg.id)) rigTracks.set(rg.id, []);
        rigTracks.get(rg.id).push(rg);
      }
      for (const as of (st.assets || [])) {
        if (!assetTracks.has(as.tag)) assetTracks.set(as.tag, []);
        assetTracks.get(as.tag).push({ t: samples[i], ...as });
      }
      for (const tx of st.texts) texts.push(tx);
      if (st.codeDraw && !st.transition) { codeDraw.shape += st.codeDraw.shape; codeDraw.grad += st.codeDraw.grad; codeDraw.text += st.codeDraw.text; }
      for (const m of (st.codeModes || [])) if (m.startsWith(`${s.id}:`)) codeModes.add(m.split(':')[1]);
      if (!st.transition) brushLayerHits += st.brushLayers || 0;
      for (const as of (st.assets || [])) if (as.missing) missingAssets.add(as.id);
      if (i === 1) luma10 = captureLuma128();
      if (i === Math.floor(N / 2)) {
        luma50 = captureLuma128();
        midAscii = img.ascii;
        midHist = img.lumaHist;
        straightLines = detectStraightLines();
      }
      if (i === N - 2) luma90 = captureLuma128();
    }

    // V3 相邻帧对（间隔 0.125s = 8fps 动画一拍三步长，精准捕捉手绘切帧并彻底过滤慢推镜！）
    const motnLocalArr = [], motnGlobalArr = [];
    const pairStep = Math.min(0.125, Math.max(1 / FPS, s.dur * 0.08));
    for (let p = 0; p < 6; p++) {
      const tA = clamp(s.at + s.dur * (0.12 + 0.76 * (p / 5)), s.at, s.at + Math.max(0.01, s.dur - pairStep - 0.02));
      const tB = Math.min(s.at + s.dur - 0.01, tA + pairStep);
      await renderFrame(tA);
      const bufA = captureLuma128();
      await renderFrame(tB);
      const bufB = captureLuma128();
      const dd = decomposedDiff(bufA, bufB, 'short');
      motnLocalArr.push(dd.local);
      motnGlobalArr.push(dd.global);
    }

    // 长基线新意度（10% -> 50% 与 50% -> 90% 扣除整体缩放平移后的残差均值）
    const novA = (luma10 && luma50) ? decomposedDiff(luma10, luma50, 'long').local : 0;
    const novB = (luma50 && luma90) ? decomposedDiff(luma50, luma90, 'long').local : 0;
    const novelty = +(((novA + novB) * 0.5)).toFixed(4);

    // 确定性复渲检验
    const midT = samples[Math.floor(N / 2)];
    await renderFrame(midT);
    const reA = analyzeCurrentFrame(null).pixels;
    await renderFrame(midT);
    const reB = analyzeCurrentFrame(null).pixels;
    let nondetDiff = 0;
    for (let i = 0; i < reA.length; i++) nondetDiff += Math.abs(reA[i] - reB[i]);
    const deterministic = nondetDiff < 200;

    // 停顿 & 锐角折点分析
    const stalls = [], corners = [];
    for (const [name, pts] of tagTracks.entries()) {
      if (pts.length < 5) continue;
      const vels = [];
      for (let i = 1; i < pts.length; i++) {
        const dt = Math.max(1e-4, pts[i].t - pts[i - 1].t);
        const vx = (pts[i].cx - pts[i - 1].cx) / dt;
        const vy = (pts[i].cy - pts[i - 1].cy) / dt;
        vels.push({ t: pts[i].t, vx, vy, sp: Math.hypot(vx, vy) });
      }
      const peakSp = Math.max(...vels.map(v => v.sp));
      if (peakSp < 0.04) continue;
      let lowRun = 0;
      for (let i = 1; i < vels.length - 1; i++) {
        if (vels[i].sp < peakSp * 0.15) {
          lowRun++;
          if (lowRun === 2) stalls.push(`${name}@${vels[i].t.toFixed(1)}s`);
        } else lowRun = 0;
      }
      for (let i = 1; i < vels.length; i++) {
        const a = vels[i - 1], b = vels[i];
        if (a.sp > peakSp * 0.25 && b.sp > peakSp * 0.25) {
          const cos = clamp((a.vx * b.vx + a.vy * b.vy) / (a.sp * b.sp), -1, 1);
          const deg = (Math.acos(cos) * 180) / Math.PI;
          if (deg > 60) corners.push(`${name}@${b.t.toFixed(1)}s(${Math.round(deg)}°)`);
        }
      }
    }

    // 木偶腿分析
    const puppetIssues = [];
    for (const [id, arr] of rigTracks.entries()) {
      if (arr.length < 4) continue;
      const knees = arr.map(a => a.kneeR);
      const kneeRange = Math.max(...knees) - Math.min(...knees);
      const pYs = arr.map(a => a.pelvisY);
      const bobRatio = (Math.max(...pYs) - Math.min(...pYs)) / Math.max(1, arr[0].totalH);
      const avgLean = arr.reduce((s, a) => s + a.leanDeg, 0) / arr.length;
      if (kneeRange < 20) puppetIssues.push(`PUPPET_KNEE(${id} range=${Math.round(kneeRange)}°)`);
      if (bobRatio < 0.015) puppetIssues.push(`PUPPET_PELVIS(${id} bob=${(bobRatio * 100).toFixed(1)}%)`);
      if (avgLean < 4.5) puppetIssues.push(`PUPPET_LEAN(${id} lean=${avgLean.toFixed(1)}°)`);
    }

    // V3 素材与演员动画体检
    const bgIds = new Set();
    let maxBgArea = 0;
    let movingSubjectArea = 0;
    let maxFrozenSec = 0;
    let bestActorFps = 0;
    const frozenActors = [];
    const lowRateActors = [];
    const actorSummary = [];

    for (const [tag, arr] of assetTracks.entries()) {
      const role = arr[0].role;
      const avgArea = arr.reduce((sum, a) => sum + a.area, 0) / arr.length;
      if (role === 'bg') {
        for (const a of arr) bgIds.add(a.frameKey);
        if (avgArea > maxBgArea) maxBgArea = avgArea;
        continue;
      }

      const spanSec = arr.length >= 2 ? (arr[arr.length - 1].t - arr[0].t) : 0;
      const uniqFrames = new Set(arr.map(a => a.frameKey));
      const maxReportedUniq = Math.max(uniqFrames.size, ...arr.map(a => a.poseUniqueCount || 1));

      // 计算同一 frameKey 连续停滞的最长时间
      let curKey = arr[0].frameKey, runStart = arr[0].t, longestHold = 0;
      let switches = 0;
      for (let i = 1; i < arr.length; i++) {
        if (arr[i].frameKey !== curKey) {
          longestHold = Math.max(longestHold, arr[i].t - runStart);
          curKey = arr[i].frameKey;
          runStart = arr[i].t;
          switches++;
        }
      }
      longestHold = Math.max(longestHold, arr[arr.length - 1].t - runStart);

      // 位移幅度
      let disp = 0;
      for (let i = 1; i < arr.length; i++) disp += Math.hypot(arr[i].x - arr[i - 1].x, arr[i].y - arr[i - 1].y);

      const isMoving = uniqFrames.size >= 2 || disp > 0.08;
      if (isMoving) movingSubjectArea = Math.max(movingSubjectArea, avgArea);

      if (role === 'actor') {
        const poseMode = arr.find(a => a.poseMode)?.poseMode || 'manual';
        const repFps = Math.max(0, ...arr.map(a => a.poseFps || 0));
        const estFps = repFps > 0 ? repFps : (spanSec > 0.2 ? switches / spanSec : 0);
        if (estFps > bestActorFps) bestActorFps = estFps;
        if (longestHold > maxFrozenSec) maxFrozenSec = longestHold;

        actorSummary.push({ tag, uniq: maxReportedUniq, switches, hold: +longestHold.toFixed(1), fps: +estFps.toFixed(1), mode: poseMode, area: +avgArea.toFixed(2) });

        // 1) 冻结演员：存在超过 2.5s 且全程只展示 1 张图，或单帧死定格 > 3.5s
        if (spanSec >= 2.5 && maxReportedUniq <= 1) {
          frozenActors.push(`${tag}(1帧静置${spanSec.toFixed(1)}s)`);
        } else if (longestHold > TH.maxFrozenSec && spanSec >= 4.0) {
          frozenActors.push(`${tag}(单帧停滞${longestHold.toFixed(1)}s)`);
        }

        // 2) 换帧不足：区分循环跑跳类（需 >=6fps & >=6帧）与抒情叙事类（精准拦截 2 帧眨眼！）
        if (poseMode === 'loop') {
          if (maxReportedUniq < 6 || estFps < 6) {
            lowRateActors.push(`${tag}(loop:${maxReportedUniq}帧@${estFps.toFixed(1)}fps)`);
          }
        } else if (spanSec >= 3.5 && maxReportedUniq === 2) {
          // 经典 2 帧机械眨眼（如《我记得》s13/s17/s19！）
          lowRateActors.push(`${tag}(2帧机械眨眼${spanSec.toFixed(1)}s)`);
        }
      }
    }
    if (rigTracks.size > 0) movingSubjectArea = Math.max(movingSubjectArea, 0.15);

    // V4 FLOATING_ACTOR：站/走/坐/拥抱的 actor 脚底必须落在本镜底图声明的承托面（groundY）上，或被画面底边裁切
    const floating = [];
    const actorKeys = new Set();
    const planActors = Array.isArray((planShotsById.get(s.id) || {}).actors) ? planShotsById.get(s.id).actors : [];
    const planAllowsAir = planActors.some(a => ['floating', 'flying', 'underwater', 'falling', 'swimming'].includes(a.support) && a.supportReason);
    for (const [tag, arr] of assetTracks.entries()) {
      const recs = arr.filter(a => a.role === 'actor' && !a.missing);
      if (!recs.length) continue;
      for (const a of recs) actorKeys.add(a.frameKey);
      const air = recs.some(a => ['floating', 'flying', 'underwater', 'falling', 'swimming'].includes(a.support));
      if (air) { if (PAINTED && !planAllowsAir) floating.push(`${tag}(代码声明 support=${recs[0].support} 但 shots.plan.json 未写 supportReason)`); continue; }
      const inFrame = recs.filter(a => !a.cropBottom);
      if (!inFrame.length) continue;
      if (inFrame.every(a => a.groundY == null)) { floating.push(`${tag}(本镜底图未声明 groundY，角色无可见承托面)`); continue; }
      const gaps = inFrame.filter(a => a.groundY != null).map(a => a.footY - a.groundY).sort((x, y) => x - y);
      const med = gaps[Math.floor(gaps.length / 2)];
      if (Math.abs(med) > 0.025) floating.push(`${tag}(脚底${med < 0 ? '悬空高于' : '陷入低于'}地面线 ${(Math.abs(med) * 100).toFixed(1)}%H；用 f.pose(..., {ground:true})）`);
    }
    if (actorKeys.size) actorFrameSets.push({ id: s.id, keys: actorKeys });

    const avg = a => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(4) : 0;
    const motnRaw = avg(motArr);
    const motnLocal = avg(motnLocalArr);
    const motnGlobal = avg(motnGlobalArr);
    const beatErr = AUDIO_API ? Math.min(AUDIO_API.beat(s.at).phase, 1 - AUDIO_API.beat(s.at).phase) : 0;
    const planMeta = planShotsById.get(s.id) || {};
    const hasLongReason = Boolean(s.longReason || planMeta.long);

    const issueItems = [];
    const pushIssue = (code, level, detail) => issueItems.push({ code, level, detail });

    if (!deterministic) pushIssue('NON_DETERMINISTIC', 'BLOCK', '同时间点两次渲染像素不一致');
    if (avg(lumaArr) < 0.02 || avg(lumaArr) > 0.98) pushIssue('NEAR_BLANK_FRAME', 'BLOCK', `画面接近纯黑/纯白(luma=${avg(lumaArr).toFixed(2)})`);

    // 1. 单镜超长（默认 8.5s，写明 long 理由最多 12s，超过 12s 一律 BLOCK）
    if (s.dur > TH.hardShotDur) {
      pushIssue('OVERLONG_SHOT', 'BLOCK', `${s.dur.toFixed(1)}s > ${TH.hardShotDur}s 硬上限，必须拆镜`);
    } else if (s.dur > TH.maxShotDur && !hasLongReason) {
      pushIssue('OVERLONG_SHOT', 'WARN', `${s.dur.toFixed(1)}s > ${TH.maxShotDur}s（需在 shots.plan.json 写明 long 理由或拆镜）`);
    }

    // 2. 静态幻灯片检测（扣除整体推镜后的局部运动 + 长基线新意度双低）
    if (s.dur >= 3.0 && motnLocal < TH.motnLocalMin && novelty < TH.noveltyMin) {
      pushIssue('STATIC_SLIDESHOW', 'BLOCK', `motnL=${motnLocal.toFixed(4)}<${TH.motnLocalMin}, nov=${novelty.toFixed(3)}<${TH.noveltyMin}`);
    }

    // 3. 单底图主导静止（无显眼活动主体 + 单张底图 + 低新意度）
    if (PROJECT.assets === 'hybrid' && s.dur >= 4.0 && maxBgArea >= 0.80 && movingSubjectArea < TH.minMovingArea && bgIds.size < 2 && novelty < TH.bgNoveltyMin) {
      pushIssue('BG_DOMINANT_STATIC', 'BLOCK', `单底图占比${Math.round(maxBgArea * 100)}%, 动体仅${Math.round(movingSubjectArea * 100)}%, nov=${novelty.toFixed(3)}`);
    }

    // 4. 演员冻结 / 低频眨眼
    if (frozenActors.length) pushIssue('FROZEN_ASSET', 'BLOCK', frozenActors.join(','));
    if (lowRateActors.length) pushIssue('POSE_RATE_LOW', 'BLOCK', lowRateActors.join(','));

    // 5. V2 原有视觉伪影升级为 BLOCK
    if (straightLines.length) pushIssue('STRAIGHT_LINE', 'BLOCK', straightLines.map(l => `${l.axis}@${l.pos}:${l.span}%`).join(','));
    if (stalls.length) pushIssue('STALL', 'BLOCK', stalls.join(','));
    if (corners.length) pushIssue('SHARP_CORNER', 'BLOCK', corners.join(','));
    for (const tx of texts) if (tx.overflow) { pushIssue('TEXT_OVERFLOW', 'BLOCK', `"${tx.text}"`); break; }

    // 6. V4 绘画 MV 纯度：画面元素 100% 来自 ComfyUI 位图
    if (PAINTED) {
      const isTitle = planMeta.role === 'title' || planMeta.role === 'credits';
      const perFrame = (n) => +(n / samples.length).toFixed(1);
      if (codeDraw.shape > 0) pushIssue('CODE_DRAWING', 'BLOCK', `镜头 draw() 内代码路径填充/描边 ${perFrame(codeDraw.shape)} 次/帧（声波/圆环/丝带/几何日/圆点粒子/色带一律改 ComfyUI 素材）`);
      if (brushLayerHits > 0) pushIssue('CODE_DRAWING', 'BLOCK', `镜头含 p5.brush 代码笔刷层（绘画 MV 画面必须是 ComfyUI 位图）`);
      if (codeDraw.grad / samples.length > 6) pushIssue('CODE_FX_HEAVY', 'WARN', `渐变光效 ${perFrame(codeDraw.grad)} 次/帧（只允许极克制的局部辉光与空气尘）`);
      if (codeDraw.text > 0 && !isTitle) pushIssue('NON_LYRIC_TEXT', 'BLOCK', `镜头层内绘制文字 ${perFrame(codeDraw.text)} 次/帧（歌词只走 tracks 歌词轨；片名/片尾镜头在 plan 标 role:"title"/"credits"）`);
      if (codeModes.size) pushIssue('CODE_MODE_IN_ART', 'BLOCK', [...codeModes].join(','));
      if (missingAssets.size) pushIssue('ASSET_MISSING', 'BLOCK', `${[...missingAssets].slice(0, 6).join(',')}（绘画 MV 不允许以 fallback 代码画面出片）`);
      if (floating.length) pushIssue('FLOATING_ACTOR', 'BLOCK', floating.join(','));
      if (s.out && shotsHaveNext(s)) {
        const ty = s.out.type || 'dissolve';
        if (window.MV_TRANSITIONS.LEGACY_TYPES.has(ty)) pushIssue('BANNED_TRANSITION', 'BLOCK', `${ty} 已废止，改用 occlude(asset 载体)/spread/evolve/matte(asset)/cut/dissolve`);
        else if (ty === 'occlude') {
          const isAsset = Array.isArray(s.out.carrier) || /^asset:/.test(String(s.out.carrier || ''));
          if (!isAsset) pushIssue('BANNED_TRANSITION', 'BLOCK', 'occlude 必须 carrier:"asset:<抠图前景>"（禁止代码画载体）');
          else {
            const cv = window.MV_TRANSITIONS.occludeCoverage(s.out, W, H);
            if (cv.missing) pushIssue('ASSET_MISSING', 'BLOCK', `occlude 载体 ${s.out.carrier} 未生成`);
            else if ((s.out.motion || 'sweep') !== 'mist' && cv.maxCoverage < 0.92) pushIssue('OCCLUDE_GAP', 'BLOCK', `载体最大覆盖率 ${(cv.maxCoverage * 100).toFixed(0)}% < 92%，切点会露出接缝（加大 size/layers 或换更满的前景素材）`);
          }
        } else if (ty === 'matte' && !/^asset:/.test(String(s.out.mask || ''))) pushIssue('BANNED_TRANSITION', 'BLOCK', 'matte 必须 mask:"asset:<灰度遮罩>"（禁止程序噪声色带）');
      }
    }

    // 7. WARN 级提醒
    if (Math.max(...msArr) > 2500) pushIssue('SLOW_FRAME', 'WARN', `${Math.max(...msArr)}ms`);
    for (const p of puppetIssues) pushIssue('PUPPET', 'WARN', p);

    const issues = issueItems.map(it => `[${it.level}] ${it.code}(${it.detail})`);
    if (s.out) transSummary.push({ from: s.id, type: s.out.type || 'matte', dur: s.out.dur || 0.55 });

    shotReports.push({
      id: s.id,
      t0: +s.at.toFixed(2),
      t1: +(s.at + s.dur).toFixed(2),
      dur: +s.dur.toFixed(2),
      ms: Math.round(avg(msArr)),
      luma: +avg(lumaArr).toFixed(2),
      contrast: +avg(contArr).toFixed(2),
      colorful: +avg(colArr).toFixed(2),
      motion: +motnRaw.toFixed(3),
      motnGlobal: +motnGlobal.toFixed(4),
      motnLocal: +motnLocal.toFixed(4),
      novelty,
      actorFps: +bestActorFps.toFixed(1),
      frozenSec: +maxFrozenSec.toFixed(1),
      distinctBg: bgIds.size,
      movingArea: +movingSubjectArea.toFixed(2),
      actors: actorSummary,
      deterministic,
      beatErr: +beatErr.toFixed(2),
      tags: Array.from(tagTracks.entries()).map(([name, arr]) => {
        const last = arr[Math.floor(arr.length / 2)];
        return `${name} ${Math.round(last.area * 100)}% (${last.cx.toFixed(2)},${last.cy.toFixed(2)})`;
      }),
      straightLines,
      stalls,
      corners,
      puppetIssues,
      textCount: texts.length,
      codeDraw,
      issueItems,
      blockCount: issueItems.filter(i => i.level === 'BLOCK').length,
      warnCount: issueItems.filter(i => i.level === 'WARN').length,
      issues,
      ascii: midAscii,
      lumaHist: midHist,
    });
  }

  // V4 REUSED_SEQUENCE：后一镜的演员帧与前面某镜重合 >=60%（同一批图换个位置再用），且 plan 未写 callback 理由
  if (PAINTED) {
    for (let i = 1; i < actorFrameSets.length; i++) {
      const cur = actorFrameSets[i];
      const planActs = (planShotsById.get(cur.id) || {}).actors || [];
      if (planActs.some(a => a.callback && String(a.callback).trim().length >= 4)) continue;
      for (let j = 0; j < i; j++) {
        const prev = actorFrameSets[j];
        let inter = 0;
        for (const k of cur.keys) if (prev.keys.has(k)) inter++;
        const ratio = inter / Math.max(1, Math.min(cur.keys.size, prev.keys.size));
        if (inter >= 2 && ratio >= 0.6) {
          const rep = shotReports.find(r => r.id === cur.id);
          if (rep) {
            rep.issueItems.push({ code: 'REUSED_SEQUENCE', level: 'BLOCK', detail: `与 ${prev.id} 共用 ${inter} 张演员帧（${Math.round(ratio * 100)}%），换机位/景别重新生成、改空镜或特写，或在 plan actor 写 callback 理由` });
            rep.issues = rep.issueItems.map(it => `[${it.level}] ${it.code}(${it.detail})`);
            rep.blockCount = rep.issueItems.filter(it => it.level === 'BLOCK').length;
          }
          break;
        }
      }
    }
  }

  const dissolveCount = transSummary.filter(t => t.type === 'dissolve' || t.type === 'fade').length;
  const transitionWarnings = [];
  if (transSummary.length >= 3 && dissolveCount / transSummary.length > 0.34) {
    transitionWarnings.push(`DISSOLVE_OVERUSE(${dissolveCount}/${transSummary.length} > 1/3，建议混用 occlude(素材载体) / spread / evolve)`);
  }

  const totalBlocks = shotReports.reduce((s, r) => s + r.blockCount, 0);
  const totalWarns = shotReports.reduce((s, r) => s + r.warnCount, 0) + transitionWarnings.length;

  return {
    version: 'v4',
    painted: PAINTED,
    thresholds: TH,
    summary: { blocks: totalBlocks, warns: totalWarns, passed: totalBlocks === 0 },
    meta: { size: `${W}x${H}`, fps: FPS, duration: DUR, bpm: BPM, assets: PROJECT.assets || 'code', fonts: window.__LOADED_FONTS || [] },
    transitions: { list: transSummary, warnings: transitionWarnings },
    shots: shotReports,
  };
};

window.gpuInfo = () => {
  const gl = drawingContext, e = gl.getExtension('WEBGL_debug_renderer_info');
  return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
};

function devUI() {
  const s = document.getElementById('scrub'), lab = document.getElementById('tt');
  if (!s || !lab) return;
  const maxT = window.LOOP ? (window.LOOP.len || 4) : DUR;
  s.max = String(maxT);
  s.step = String((1 / FPS).toFixed(4));
  let busy = false, want = null;
  const go = async () => {
    if (busy) return; busy = true;
    while (want != null) {
      const t = want; want = null;
      const st = await renderFrame(t);
      lab.textContent = `${t.toFixed(2)}s / ${maxT.toFixed(2)}s · ${st.shotId || 'loop'} · ${st.ms}ms`;
    }
    busy = false;
  };
  s.addEventListener('input', () => { want = +s.value; go(); });
  want = +(new URLSearchParams(location.search).get('t') || 0);
  s.value = String(want);
  go();
}
