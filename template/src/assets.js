// src/assets.js — V4 混合渲染素材引擎（角色/帧键遥测、多帧 f.pose、f.plate 视差、地面吸附+接触阴影、f.spread 双底图有机扩散、f.scatter 素材粒子、纯代码自动兜底）
// 渲染时永不调用 ComfyUI；只读取预先生成在 assets/gen/<id>/ 的离线文件，不存在或 assets==='code' 时自动走 fallback。
(() => {
  const CACHE = new Map();
  let fxCv = null, fxX = null;
  // V4：当前镜头的承托面（最近一次绘制的、声明了 groundY 的 bg 底图在屏幕上的地面线 y，单位 px）
  let SHOT_GROUND = null;
  const AIR_SUPPORTS = new Set(['floating', 'flying', 'underwater', 'falling', 'swimming']);
  const enterEngine = () => { window.__MV_ENGINE_DEPTH = (window.__MV_ENGINE_DEPTH || 0) + 1; };
  const leaveEngine = () => { window.__MV_ENGINE_DEPTH = Math.max(0, (window.__MV_ENGINE_DEPTH || 1) - 1); };

  function ensureFxCanvas(w, h) {
    const iw = Math.max(2, Math.ceil(w)), ih = Math.max(2, Math.ceil(h));
    if (!fxCv || fxCv.width < iw || fxCv.height < ih) {
      fxCv = document.createElement('canvas');
      fxCv.width = iw; fxCv.height = ih;
      fxX = fxCv.getContext('2d');
    }
    fxX.clearRect(0, 0, iw, ih);
    return { cv: fxCv, ctx: fxX, w: iw, h: ih };
  }

  async function tryLoadImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  function inferRole(id, meta, o, area) {
    if (o && o.role) return o.role;
    if (meta && meta.role) return meta.role;
    if (/^(bg_|ref_|plate_)/i.test(id)) return 'bg';
    if (o && o.edge === 'none' && area >= 0.78 && !meta?.matte) return 'bg';
    if (/^(prop_|obj_|cloud_|leaf_|bird_|boat_|fx_)/i.test(id)) return 'prop';
    if (meta?.matte || (o && o.edge === 'watercolor')) return 'actor';
    return area >= 0.78 ? 'bg' : 'prop';
  }

  // 预计算水彩边缘沉积 + 轻微内缩羽化版本（消除 AI 抠图“硬贴纸感”）
  function buildWatercolorEdgeCanvas(img, styleApi) {
    const w = img.width, h = img.height;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.drawImage(img, 0, 0);
    const id = c.getImageData(0, 0, w, h);
    const d = id.data;
    const alphaCopy = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) alphaCopy[i] = d[i * 4 + 3];
    const [ir, ig, ib] = MV_COLOR.parseColorToRgb(styleApi.color('ink'));
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const a = alphaCopy[idx];
        if (a < 10) continue;
        const minN = Math.min(alphaCopy[idx - 1], alphaCopy[idx + 1], alphaCopy[idx - w], alphaCopy[idx + w]);
        const minN2 = (x > 2 && x < w - 3 && y > 2 && y < h - 3)
          ? Math.min(alphaCopy[idx - 2], alphaCopy[idx + 2], alphaCopy[idx - w * 2], alphaCopy[idx + w * 2])
          : minN;
        const o = idx * 4;
        if (minN < 180) {
          d[o] = Math.round(d[o] * 0.86 + ir * 0.14);
          d[o + 1] = Math.round(d[o + 1] * 0.86 + ig * 0.14);
          d[o + 2] = Math.round(d[o + 2] * 0.86 + ib * 0.14);
          d[o + 3] = Math.round(a * 0.88);
        } else if (minN2 < 180) {
          d[o] = Math.round(d[o] * 0.93 + ir * 0.07);
          d[o + 1] = Math.round(d[o + 1] * 0.93 + ig * 0.07);
          d[o + 2] = Math.round(d[o + 2] * 0.93 + ib * 0.07);
        }
      }
    }
    c.putImageData(id, 0, 0);
    return cv;
  }

  function drawTexturedTri(g, img, sx0, sy0, sx1, sy1, sx2, sy2, dx0, dy0, dx1, dy1, dx2, dy2) {
    g.save();
    g.beginPath();
    g.moveTo(dx0, dy0); g.lineTo(dx1, dy1); g.lineTo(dx2, dy2);
    g.closePath();
    g.clip();
    const denom = sx0 * (sy2 - sy1) - sx1 * sy2 + sx2 * sy1 + (sx1 - sx2) * sy0;
    if (Math.abs(denom) < 1e-4) { g.restore(); return; }
    const m11 = -(sy0 * (dx2 - dx1) - sy1 * dx2 + sy2 * dx1 + (sy1 - sy2) * dx0) / denom;
    const m12 = (sy1 * dy2 + sy0 * (dy1 - dy2) - sy2 * dy1 + (sy2 - sy1) * dy0) / denom;
    const m21 = (sx0 * (dx2 - dx1) - sx1 * dx2 + sx2 * dx1 + (sx1 - sx2) * dx0) / denom;
    const m22 = -(sx1 * dy2 + sx0 * (dy1 - dy2) - sx2 * dy1 + (sx2 - sx1) * dy0) / denom;
    const dx = (sx0 * (sy2 * dx1 - sy1 * dx2) + sy0 * (sx1 * dx2 - sx2 * dx1) + (sx2 * sy1 - sx1 * sy2) * dx0) / denom;
    const dy = (sx0 * (sy2 * dy1 - sy1 * dy2) + sy0 * (sx1 * dy2 - sx2 * dy1) + (sx2 * sy1 - sx1 * sy2) * dy0) / denom;
    g.transform(m11, m12, m21, m22, dx, dy);
    g.drawImage(img, 0, 0);
    g.restore();
  }

  // V3：默认网格形变克制为极轻微呼吸辅助（防止果冻扭曲），真正表演动作应交给多帧 f.pose() 序列！
  function drawMeshWarped(g, img, dw, dh, f, warp) {
    const cols = warp.cols ?? 4;
    const rows = warp.rows ?? 6;
    const breathe = warp.breathe ?? 0.006;
    const sway = warp.sway ?? 0.008;
    const tilt = warp.tilt ?? 0;
    const sw = img.width, sh = img.height;

    const grid = [];
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const rowPts = [];
      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const weightTop = 1 - v;
        const br = 1 + Math.sin(f.t * 2.4) * breathe * weightTop;
        const delayedPhase = f.t * 3.6 - v * 2.0;
        const swOff = Math.sin(delayedPhase) * sway * dw * weightTop;
        const tiltOff = tilt * dh * weightTop;
        const px = (u - 0.5) * dw * br + dw * 0.5 + swOff + tiltOff;
        const py = v * dh;
        rowPts.push([px, py, u * sw, v * sh]);
      }
      grid.push(rowPts);
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = grid[r][c], b = grid[r][c + 1], d = grid[r + 1][c], e = grid[r + 1][c + 1];
        drawTexturedTri(g, img, a[2], a[3], b[2], b[3], d[2], d[3], a[0], a[1], b[0], b[1], d[0], d[1]);
        drawTexturedTri(g, img, b[2], b[3], e[2], e[3], d[2], d[3], b[0], b[1], e[0], e[1], d[0], d[1]);
      }
    }
  }

  async function preloadAsset(id, styleApi) {
    if (CACHE.has(id)) return CACHE.get(id);
    if (PROJECT.assets !== 'hybrid') { CACHE.set(id, null); return null; }

    let meta = null;
    try {
      const res = await fetch(`/assets/gen/${id}/asset.json`);
      if (res.ok) meta = await res.json();
    } catch (_) {}

    const img = (meta?.matte ? await tryLoadImage(`/assets/gen/${id}/pick.alpha.png`) : null)
      || (await tryLoadImage(`/assets/gen/${id}/pick.png`));
    if (!img) { CACHE.set(id, null); return null; }

    const entry = {
      id,
      img,
      edgeImg: buildWatercolorEdgeCanvas(img, styleApi),
      meta: meta || { anchors: { foot: [0.5, 0.96], center: [0.5, 0.5], head: [0.5, 0.18] } },
    };
    CACHE.set(id, entry);
    return entry;
  }

  function resolvePoseFrameId(baseId, token) {
    if (!token) return baseId;
    if (CACHE.get(token)) return token;
    const prefixed = `${baseId}_${token}`;
    if (CACHE.get(prefixed)) return prefixed;
    return prefixed;
  }

  // V4 接触阴影：柔和径向渐变（引擎内置，不计入代码绘图）
  function drawContactShadow(g, f, x, y, dw, dh, o) {
    const rx = dw * (o.shadowW ?? 0.22), ry = Math.max(4, dh * (o.shadowH ?? 0.028));
    g.save();
    g.globalCompositeOperation = 'multiply';
    g.translate(x, y + ry * 0.25);
    g.scale(1, ry / rx);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
    gr.addColorStop(0, f.S.alpha(f.S.color('ink'), o.shadowAlpha ?? 0.30));
    gr.addColorStop(0.55, f.S.alpha(f.S.color('ink'), (o.shadowAlpha ?? 0.30) * 0.45));
    gr.addColorStop(1, f.S.alpha(f.S.color('ink'), 0));
    g.fillStyle = gr;
    g.fillRect(-rx, -rx, rx * 2, rx * 2);
    g.restore();
  }

  function drawAsset(g, f, id, o = {}) {
    const entry = CACHE.get(id);
    if (!entry || PROJECT.assets !== 'hybrid') {
      if (typeof f.reportAsset === 'function' && PROJECT.assets === 'hybrid') f.reportAsset({ tag: o.tagName || id, id, frameKey: id, role: o.role || 'missing', missing: true, area: 0, x: 0, y: 0 });
      if (typeof o.fallback === 'function') o.fallback(g, f);
      return false;
    }
    enterEngine();
    try {
      const src = o.edge === 'none' ? entry.img : entry.edgeImg;
      const sc = o.scale ?? 1;
      const dw = src.width * sc, dh = src.height * sc;
      const anc = Array.isArray(o.anchor)
        ? o.anchor
        : (entry.meta?.anchors?.[o.anchor || 'foot'] || (o.anchor === 'center' ? [0.5, 0.5] : [0.5, 0.96]));
      const ax = anc[0] * dw, ay = anc[1] * dh;
      const area = Math.max(0, (dw * dh) / (f.W * f.H));
      const role = inferRole(id, entry.meta, o, area);
      const support = o.support || entry.meta?.support || (role === 'actor' ? 'ground' : null);
      const onAir = AIR_SUPPORTS.has(support);

      const x = o.x ?? f.W * 0.5;
      let y = o.y ?? f.H * 0.82;
      // V4 地面吸附：o.ground:true 时脚底锚点自动落在本镜底图声明的 groundY 上（可用 groundOffset 微调前后景深）
      if (o.ground && !onAir && SHOT_GROUND) y = SHOT_GROUND.y + (o.groundOffset ?? 0);

      const boilIdx = Math.floor(f.t * f.S.get('motion.boilFps', 12));
      const bx = o.edge === 'none' ? 0 : (hash(boilIdx * 17 + id.length) - 0.5) * 1.2;
      const by = o.edge === 'none' ? 0 : (hash(boilIdx * 31 + id.length) - 0.5) * 1.2;

      const footAnc = entry.meta?.anchors?.foot || [0.5, 0.96];
      const footY = (y - ay) + footAnc[1] * dh;
      if ((o.shadow || o.ground) && role === 'actor' && !onAir) drawContactShadow(g, f, x - ax + footAnc[0] * dw, footY, dw, dh, o);

      g.save();
      g.translate(x + bx, y + by);
      if (o.rot) g.rotate(o.rot);
      if (o.flip) g.scale(-1, 1);
      g.translate(-ax, -ay);

      const needsFx = (o.depth && o.depth > 0.02) || o.lightWrap;
      if (needsFx) {
        const fx = ensureFxCanvas(dw, dh);
        const fg = fx.ctx;
        fg.save();
        fg.globalCompositeOperation = 'source-over';
        if (o.warp) drawMeshWarped(fg, src, dw, dh, f, o.warp === true ? {} : o.warp);
        else fg.drawImage(src, 0, 0, dw, dh);
        if (o.depth && o.depth > 0.02) {
          fg.globalCompositeOperation = 'source-atop';
          fg.fillStyle = f.S.alpha(f.S.color('ground'), clamp(o.depth * f.S.get('depth.atmosphere', 0.45), 0, 0.45));
          fg.fillRect(0, 0, dw, dh);
        }
        if (o.lightWrap) {
          fg.globalCompositeOperation = 'source-atop';
          const gr = fg.createRadialGradient(dw * 0.5, dh * 0.45, dw * 0.22, dw * 0.5, dh * 0.5, Math.max(dw, dh) * 0.62);
          gr.addColorStop(0, 'rgba(255,255,255,0)');
          gr.addColorStop(1, f.S.alpha(f.S.color('accent', 0), clamp(o.lightWrap * 0.26, 0, 0.30)));
          fg.fillStyle = gr;
          fg.fillRect(0, 0, dw, dh);
        }
        fg.restore();
        g.drawImage(fx.cv, 0, 0, dw, dh, 0, 0, dw, dh);
      } else if (o.warp) {
        drawMeshWarped(g, src, dw, dh, f, o.warp === true ? {} : o.warp);
      } else {
        g.drawImage(src, 0, 0, dw, dh);
      }
      g.restore();

      // V4：bg 底图登记承托面（asset.json 的 groundY 或调用时 o.groundY，0~1 为底图内归一化高度）
      const gyNorm = o.groundY ?? entry.meta?.groundY;
      if (role === 'bg' && typeof gyNorm === 'number') SHOT_GROUND = { y: (y - ay) + gyNorm * dh, id };

      const tag = o.tagName || id;
      f.tag(tag, [x - ax, y - ay, dw, dh]);
      if (typeof f.reportAsset === 'function') {
        f.reportAsset({
          tag,
          id,
          frameKey: id,
          role,
          area,
          fromPose: !!o.__fromPose,
          poseMode: o.__poseMode || null,
          poseFps: o.__poseFps || null,
          poseUniqueCount: o.__poseUniqueCount || 1,
          x: x / f.W,
          y: y / f.H,
          scale: sc,
          rot: o.rot || 0,
          flip: !!o.flip,
          support,
          footY: footY / f.H,
          groundY: SHOT_GROUND ? SHOT_GROUND.y / f.H : null,
          cropBottom: footY > f.H * 1.005 || (y - ay + dh) > f.H * 1.08,
          grounded: !!o.ground,
        });
      }
      return true;
    } finally {
      leaveEngine();
    }
  }

  // ---------- V4 有机扩散遮罩（图 5 范式：从拥抱/光源中心向外有机生长） ----------
  const TEX_ALPHA = new Map();
  function textureAlpha(id) {
    if (TEX_ALPHA.has(id)) return TEX_ALPHA.get(id);
    const entry = CACHE.get(id);
    if (!entry) return null;
    const w = 256, h = Math.max(16, Math.round(256 * entry.img.height / entry.img.width));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.drawImage(entry.img, 0, 0, w, h);
    const d = c.getImageData(0, 0, w, h);
    for (let i = 0; i < d.data.length; i += 4) {
      const lum = (d.data[i] * 0.299 + d.data[i + 1] * 0.587 + d.data[i + 2] * 0.114) / 255;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
      d.data[i + 3] = Math.round((1 - lum) * 255 * (d.data[i + 3] / 255));   // 深色墨迹 = 不透明
    }
    c.putImageData(d, 0, 0);
    TEX_ALPHA.set(id, cv);
    return cv;
  }

  // 在 ctx（尺寸 w×h）上绘制白色有机扩散遮罩：低频多瓣边缘 + 12fps 沸腾 + 羽化；可选 ComfyUI 墨迹灰度图做毛边
  function spreadMask(ctx, w, h, cx, cy, p, t, o = {}) {
    const maxR = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) * 1.08;
    const k = clamp(p, 0, 1);
    const r = maxR * (k * k * (3 - 2 * k));
    const seed = o.seed ?? 3;
    const boil = Math.floor(t * (o.boilFps ?? 12));
    const feather = Math.max(6, (o.feather ?? 0.035) * Math.min(w, h) * 2);
    const lobePath = (c, rr) => {
      c.beginPath();
      const n = 72;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const n1 = Math.sin(a * 3 + seed + k * 2.3) * 0.10;
        const n2 = Math.sin(a * 5 - seed * 1.7 + k * 1.4) * 0.055;
        const n3 = Math.sin(a * 11 + seed * 0.6) * 0.022;
        const nb = (hash(boil * 13 + i * 7 + seed) - 0.5) * 0.018;
        const q = Math.max(2, rr * (1 + n1 + n2 + n3 + nb));
        const px = cx + Math.cos(a) * q, py = cy + Math.sin(a) * q * (o.squash ?? 0.92);
        if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
      }
      c.closePath();
    };
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    ctx.filter = `blur(${Math.round(feather)}px)`;
    const tex = o.texture ? textureAlpha(String(o.texture).replace(/^asset:/, '')) : null;
    if (tex) {
      // 实心内核 + 墨迹纹理毛边（颜料沿纸纤维洇开）
      lobePath(ctx, r * 0.86); ctx.fill();
      const ring = document.createElement('canvas'); ring.width = w; ring.height = h;
      const rc = ring.getContext('2d');
      rc.fillStyle = '#fff';
      rc.filter = `blur(${Math.round(feather * 0.5)}px)`;
      lobePath(rc, r * 1.16); rc.fill();
      rc.filter = 'none';
      rc.globalCompositeOperation = 'destination-in';
      const drift = (boil % 4) * 3;
      rc.drawImage(tex, -drift, -drift, w + drift * 2, h + drift * 2);
      ctx.filter = 'none';
      ctx.drawImage(ring, 0, 0);
    } else {
      lobePath(ctx, r); ctx.fill();
    }
    ctx.restore();
    return r / maxR;
  }

  const SPREAD_CV = { cv: null, x: null, m: null, mx: null };
  function spreadCanvases(W, H) {
    if (!SPREAD_CV.cv || SPREAD_CV.cv.width !== W || SPREAD_CV.cv.height !== H) {
      SPREAD_CV.cv = document.createElement('canvas'); SPREAD_CV.cv.width = W; SPREAD_CV.cv.height = H;
      SPREAD_CV.x = SPREAD_CV.cv.getContext('2d');
      SPREAD_CV.m = document.createElement('canvas'); SPREAD_CV.m.width = Math.ceil(W / 3); SPREAD_CV.m.height = Math.ceil(H / 3);
      SPREAD_CV.mx = SPREAD_CV.m.getContext('2d');
    }
    return SPREAD_CV;
  }

  function coverScale(entry, f, zoom = 1) {
    return Math.max(f.W / entry.img.width, f.H / entry.img.height) * zoom;
  }

  // V4 f.spread(idA, idB, p, { origin:[0.5,0.66], zoom, zoomB, texture:'asset:ink_bleed', feather, seed })
  // 同构图双底图（ComfyUI 同源 edit 生成：夜→晨、枯→荣、旧→新）从锚点向外有机扩散。代码只做遮罩合成，画面全部来自位图。
  function drawSpread(g, f, idA, idB, p, o = {}) {
    const eA = CACHE.get(idA), eB = CACHE.get(idB);
    const plateOpts = (id, e, zoom) => ({ x: f.W * 0.5 + (o.dx || 0), y: f.H * 0.5 + (o.dy || 0), anchor: 'center', edge: 'none', role: 'bg', scale: e ? coverScale(e, f, zoom) : 1, groundY: o.groundY, tagName: id, fallback: o.fallback });
    const k = clamp(p, 0, 1);
    if (!eA || !eB || k <= 0.002) return drawAsset(g, f, idA, plateOpts(idA, eA, o.zoom ?? 1.04));
    if (k >= 0.998) return drawAsset(g, f, idB, plateOpts(idB, eB, o.zoomB ?? o.zoom ?? 1.04));
    enterEngine();
    try {
      drawAsset(g, f, idA, plateOpts(idA, eA, o.zoom ?? 1.04));
      const S = spreadCanvases(f.W, f.H);
      const ox = Array.isArray(o.origin) ? o.origin : [0.5, 0.62];
      const cx = ox[0] <= 1 ? ox[0] * f.W : ox[0], cy = ox[1] <= 1 ? ox[1] * f.H : ox[1];
      spreadMask(S.mx, S.m.width, S.m.height, cx / 3, cy / 3, k, f.t, o);
      S.x.save();
      S.x.clearRect(0, 0, f.W, f.H);
      drawAsset(S.x, f, idB, plateOpts(idB, eB, o.zoomB ?? o.zoom ?? 1.04));
      S.x.globalCompositeOperation = 'destination-in';
      S.x.imageSmoothingEnabled = true;
      S.x.drawImage(S.m, 0, 0, f.W, f.H);
      S.x.restore();
      g.drawImage(S.cv, 0, 0);
      return true;
    } finally {
      leaveEngine();
    }
  }

  // V4 f.scatter(['fx_petal_a','fx_petal_b'], { count, seed, wind:[0.06,-0.01], depth:[0.35,1], clusters, region:[x,y,w,h], flutter, alpha })
  // ComfyUI 抠图小素材（花瓣/落叶/尘絮/光斑）做非均匀景深粒子：远小慢淡、近大快实、成簇出现、翻转飘摆。禁止用代码圆点代替。
  function drawScatter(g, f, ids, o = {}) {
    const list = (Array.isArray(ids) ? ids : [ids]).map(id => CACHE.get(id)).filter(Boolean);
    if (!list.length) {
      if (typeof f.reportAsset === 'function' && PROJECT.assets === 'hybrid') f.reportAsset({ tag: 'scatter', id: String(ids), frameKey: String(ids), role: 'missing', missing: true, area: 0, x: 0, y: 0 });
      return false;
    }
    enterEngine();
    try {
      const count = o.count ?? 18;
      const seed = o.seed ?? 11;
      const wind = o.wind || [0.05, 0.012];
      const [zNear, zFar] = o.depth || [1, 0.3];
      const clusters = Math.max(1, o.clusters ?? 3);
      const [rx, ry, rw, rh] = o.region || [0, 0, 1, 1];
      const baseSize = (o.size ?? 0.05) * f.H;
      let areaSum = 0;
      for (let i = 0; i < count; i++) {
        const h1 = hash(seed * 101 + i * 7.13), h2 = hash(seed * 37 + i * 3.71), h3 = hash(seed * 13 + i * 11.3), h4 = hash(seed * 59 + i * 5.9);
        const z = zFar + (zNear - zFar) * Math.pow(h1, 1.8);             // 多数在远处，少量近景大片
        const cl = Math.floor(h2 * clusters);
        const cxC = hash(seed * 7 + cl * 19.1), cyC = hash(seed * 3 + cl * 23.7);
        const spread = 0.22 + 0.25 * hash(cl * 5.5 + seed);
        let u = cxC + (h3 - 0.5) * spread, v = cyC + (h4 - 0.5) * spread * 0.8;
        const speed = 0.35 + 0.65 * z;
        u += wind[0] * f.t * speed * (0.8 + 0.4 * h2);
        v += wind[1] * f.t * speed + Math.sin(f.t * (0.6 + h3 * 0.9) + i) * 0.012 * z;
        u = ((u % 1.2) + 1.2) % 1.2 - 0.1;
        v = ((v % 1.2) + 1.2) % 1.2 - 0.1;
        const px = (rx + u * rw) * f.W, py = (ry + v * rh) * f.H;
        const e = list[i % list.length];
        const sz = baseSize * (0.35 + 1.25 * z) * (0.75 + 0.5 * h4);
        const sc = sz / Math.max(e.img.width, e.img.height);
        const flut = o.flutter === false ? 1 : Math.cos(f.t * (1.4 + h1 * 2.2) + i * 1.7);
        g.save();
        g.globalAlpha = (o.alpha ?? 0.9) * (0.35 + 0.65 * z);
        g.translate(px, py);
        g.rotate(h2 * 6.28 + f.t * (h3 - 0.5) * 1.6);
        g.scale(sc * (0.25 + 0.75 * Math.abs(flut)), sc);
        g.drawImage(e.img, -e.img.width / 2, -e.img.height / 2);
        g.restore();
        areaSum += (sz * sz) / (f.W * f.H);
      }
      if (typeof f.reportAsset === 'function') {
        f.reportAsset({ tag: o.tagName || 'scatter', id: list[0].id, frameKey: `scatter:${list.map(e => e.id).join('+')}`, role: 'fx', area: areaSum, x: 0.5, y: 0.5, scale: 1 });
      }
      return true;
    } finally {
      leaveEngine();
    }
  }

  // V3：多帧手绘动画播放器
  // 支持：
  // 1) 8 帧完整交替步态 / 匀速序列：f.pose('painter_run8', f.t, { fps: 10, mode: 'loop'|'once'|'pingpong', sequence/ids })
  // 2) 非均匀节奏关键帧时间表 + 尾段微循环（once+idle）：
  //    f.pose('painter_flick', f.lt, {
  //      keys: [[0,'hero_painter_back'], [0.85,'painter_flick_turn'], [1.45,'painter_flick_mid'], [2.0,'painter_flick_peak'], [2.48,'painter_flick_release']],
  //      tailLoop: { at: 3.55, seq: ['painter_flick_follow', 'painter_flick_breeze'], fps: 2.2, mode: 'loop' }
  //    })
  function drawPose(g, f, baseId, t, o = {}) {
    const localT = Math.max(0, (t ?? f.t) - (o.startTime ?? 0));
    let poseId = baseId;
    let poseMode = o.mode || 'loop';
    let poseFps = o.fps ?? 8;
    let uniqueCount = 1;

    if (Array.isArray(o.keys) && o.keys.length > 0) {
      // 非均匀时间轴 + 可选 tailLoop
      poseMode = o.tailLoop ? 'once+idle' : 'once';
      const uniq = new Set(o.keys.map(k => resolvePoseFrameId(baseId, k[1])));
      if (o.tailLoop && Array.isArray(o.tailLoop.seq)) {
        for (const s of o.tailLoop.seq) uniq.add(resolvePoseFrameId(baseId, s));
      }
      uniqueCount = uniq.size;

      if (o.tailLoop && Array.isArray(o.tailLoop.seq) && o.tailLoop.seq.length > 0 && localT >= (o.tailLoop.at ?? Infinity)) {
        const tl = o.tailLoop;
        const tlFps = tl.fps ?? 2.4;
        const tlMode = tl.mode || 'loop';
        const tlStep = Math.floor(Math.max(0, localT - tl.at) * tlFps);
        const n = tl.seq.length;
        let idx = 0;
        if (tlMode === 'pingpong' && n > 1) {
          const span = (n - 1) * 2;
          const p = tlStep % span;
          idx = p < n ? p : span - p;
        } else {
          idx = tlStep % n;
        }
        poseId = resolvePoseFrameId(baseId, tl.seq[idx]);
        poseFps = tlFps;
      } else {
        let picked = o.keys[0][1];
        for (let i = 0; i < o.keys.length; i++) {
          if (localT >= o.keys[i][0]) picked = o.keys[i][1];
          else break;
        }
        poseId = resolvePoseFrameId(baseId, picked);
        poseFps = o.keys.length / Math.max(0.5, (o.tailLoop?.at ?? f.dur ?? 4));
      }
    } else {
      const defaultRun8 = ['contact_r', 'down_r', 'pass_r', 'up_r', 'contact_l', 'down_l', 'pass_l', 'up_l'];
      const fallbackRun4 = ['contact', 'down', 'pass', 'up'];
      const seq = o.ids || o.sequence || (CACHE.get(`${baseId}_contact_r`) ? defaultRun8 : fallbackRun4);
      const step = Math.floor(localT * poseFps);
      const n = Math.max(1, seq.length);
      uniqueCount = new Set(seq.map(s => resolvePoseFrameId(baseId, s))).size;

      let idx = 0;
      if (poseMode === 'once') {
        idx = Math.min(n - 1, step);
      } else if (poseMode === 'pingpong' && n > 1) {
        const span = (n - 1) * 2;
        const p = step % span;
        idx = p < n ? p : span - p;
      } else {
        idx = step % n;
      }
      poseId = resolvePoseFrameId(baseId, seq[idx]);
    }

    const drawOpts = {
      ...o,
      role: o.role || 'actor',
      tagName: o.tagName || baseId,
      __fromPose: true,
      __poseMode: poseMode,
      __poseFps: poseFps,
      __poseUniqueCount: uniqueCount,
    };
    if (CACHE.get(poseId)) return drawAsset(g, f, poseId, drawOpts);
    return drawAsset(g, f, baseId, drawOpts);
  }

  // V3 可选多层视差背景辅助：f.plate([{id, parallax, scale, yOff}, ...], { dx, dy, zoom })
  function drawPlate(g, f, layers, o = {}) {
    if (!Array.isArray(layers) || !layers.length) return false;
    const dx = o.dx ?? 0, dy = o.dy ?? 0, zoom = o.zoom ?? 1.06;
    let ok = false;
    for (let i = 0; i < layers.length; i++) {
      const L = typeof layers[i] === 'string' ? { id: layers[i], parallax: (i + 1) / layers.length } : layers[i];
      const p = L.parallax ?? ((i + 1) / layers.length);
      const entry = CACHE.get(L.id);
      const cover = entry ? Math.max(f.W / entry.img.width, f.H / entry.img.height) : 1;
      const sc = (L.scale ?? cover) * (1 + (zoom - 1) * (0.4 + 0.6 * p));
      const drawn = drawAsset(g, f, L.id, {
        x: f.W * 0.5 + dx * p + (L.xOff || 0),
        y: f.H * 0.5 + dy * p + (L.yOff || 0),
        anchor: L.anchor || 'center',
        scale: sc,
        rot: (o.rot || 0) * (0.5 + 0.5 * p),
        edge: i === 0 ? 'none' : (L.edge || 'watercolor'),
        role: i === 0 ? 'bg' : (L.role || 'prop'),
        tagName: L.tagName || L.id,
        fallback: i === 0 ? o.fallback : undefined,
      });
      if (drawn) ok = true;
    }
    return ok;
  }

  window.MV_ASSETS = {
    beginShot: () => { SHOT_GROUND = null; },
    groundY: () => (SHOT_GROUND ? SHOT_GROUND.y : null),
    spread: drawSpread,
    spreadMask,
    scatter: drawScatter,
    preload: preloadAsset,
    preloadList: async (ids, styleApi) => { for (const id of ids) await preloadAsset(id, styleApi); },
    has: (id) => Boolean(CACHE.get(id)),
    get: (id) => CACHE.get(id) || null,
    draw: drawAsset,
    pose: drawPose,
    plate: drawPlate,
  };
})();
