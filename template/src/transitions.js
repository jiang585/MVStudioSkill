// src/transitions.js — V4 自然遮挡转场引擎
// 绘画 MV（hybrid 且非 visual:'graphic'）只允许：
//   occlude  ComfyUI 抠图前景载体（枝叶/帘/花瓣/雾/水/门窗）扫过、落下、迎面穿越，覆盖率峰值处切镜
//   spread   双镜从锚点有机扩散（图 5 范式）
//   evolve   同构图双底图按亮部→暗部自然演化（天亮、灯亮、花开）
//   matte    ComfyUI 灰度遮罩（水洗/墨晕/雾）阈值推进
//   cut / dissolve（亮度加权）
// carry / push / bloom / flashCut / match / curtain / iris 为 V2 遗留，仅 graphic 工程可用；绘画 MV 中自动降级为 dissolve 并由 L2 审计 BLOCK。
(() => {
  const clamp01 = x => Math.max(0, Math.min(1, x));
  const MATTE_CACHE = new Map();
  let workCv = null, workX = null, thumbCv = null, thumbX = null;

  function ensureWork(W, H) {
    if (!workCv || workCv.width !== W || workCv.height !== H) {
      workCv = document.createElement('canvas'); workCv.width = W; workCv.height = H;
      workX = workCv.getContext('2d', { willReadFrequently: true });
    }
    if (!thumbCv) {
      thumbCv = document.createElement('canvas'); thumbCv.width = 64; thumbCv.height = 36;
      thumbX = thumbCv.getContext('2d', { willReadFrequently: true });
    }
  }

  // 确定性 2D 域扭曲值噪声（生成有机水彩/海浪/云雾灰度遮罩，结果缓存）
  function hash2(x, y, seed) {
    const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  }
  function vnoise(x, y, seed) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
    const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function fbm(x, y, seed) {
    let v = 0, amp = 0.5, freq = 1;
    for (let i = 0; i < 4; i++) { v += amp * vnoise(x * freq, y * freq, seed + i * 19); freq *= 2.02; amp *= 0.5; }
    return v;
  }

  function getProceduralMatte(kind, mw, mh, seed = 7) {
    const key = `${kind}:${mw}x${mh}:${seed}`;
    if (MATTE_CACHE.has(key)) return MATTE_CACHE.get(key);
    const field = new Float32Array(mw * mh);
    for (let y = 0; y < mh; y++) {
      const v = y / (mh - 1);
      for (let x = 0; x < mw; x++) {
        const u = x / (mw - 1);
        const w1 = fbm(u * 3.5, v * 3.5, seed);
        const w2 = fbm(u * 3.5 + w1 * 1.4, v * 3.5 + w1 * 1.1, seed + 41);
        let val;
        if (kind === 'wave') {
          // 海浪从右向左（或底向上）翻卷推走画面
          val = u * 0.72 + w2 * 0.28 + Math.sin(v * Math.PI * 3.2 + w1 * 4) * 0.08;
        } else if (kind === 'ink' || kind === 'radial') {
          // 墨晕从中心有机扩散
          const r = Math.hypot((u - 0.5) * 1.35, v - 0.5);
          val = r * 0.78 + w2 * 0.34;
        } else {
          // 默认域扭曲有机噪声擦除
          val = u * 0.55 + v * 0.15 + w2 * 0.42;
        }
        field[y * mw + x] = clamp01(val);
      }
    }
    MATTE_CACHE.set(key, field);
    return field;
  }

  // 1. occlude: 前景遮挡转场（实测载体覆盖率，峰值/≥98% 时切镜，彻底隐藏接缝）
  function transOcclude(outX, cvA, cvB, cfg, p, W, H, f) {
    ensureWork(W, H);
    workX.clearRect(0, 0, W, H);
    if (typeof cfg.carrier === 'function') {
      cfg.carrier(workX, f, p);
    } else {
      // 默认暖云/暗幕掠过载体
      const x = lerp(-W * 0.65, W * 1.65, ease(p));
      const bw = W * 1.35;
      workX.fillStyle = cfg.color || f.S.color('ink');
      workX.beginPath();
      workX.ellipse(x, H * 0.5, bw * 0.62, H * 0.85, -0.08, 0, TAU);
      workX.fill();
    }
    // 计算 64x36 缩略图上的不透明覆盖率
    thumbX.clearRect(0, 0, 64, 36);
    thumbX.drawImage(workCv, 0, 0, 64, 36);
    const d = thumbX.getImageData(0, 0, 64, 36).data;
    let covered = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 235) covered++;
    const covRatio = covered / (64 * 36);

    const cutAt = cfg.cutAt ?? 0.5;
    const showB = p >= cutAt;
    outX.drawImage(showB ? cvB : cvA, 0, 0);
    outX.drawImage(workCv, 0, 0);
    return { coverage: +covRatio.toFixed(3), cutAt };
  }

  // 2. matte: 有机灰度遮罩擦除（噪声/海浪/墨晕/灰度素材 + 羽化 + 水彩边缘沉积 + 12fps 沸腾）
  function transMatte(outX, cvA, cvB, cfg, p, W, H, styleApi, t) {
    const mw = 160, mh = Math.max(90, Math.round((160 * H) / W));
    const maskKind = typeof cfg.mask === 'string' ? cfg.mask : 'noise';
    const field = (maskKind.startsWith('asset:') && assetLumField(maskKind, mw, mh)) || getProceduralMatte(maskKind, mw, mh, cfg.seed ?? 11);
    const feather = clamp01((cfg.edge?.feather ?? 24) / 220);
    const pigment = cfg.edge?.pigment ?? 0.55;
    const boil = cfg.edge?.boil !== false;
    const boilIdx = boil ? Math.floor(t * 12) : 0;

    const mCv = document.createElement('canvas'); mCv.width = mw; mCv.height = mh;
    const mX = mCv.getContext('2d');
    const imgData = mX.createImageData(mw, mh);
    const data = imgData.data;

    const eCv = document.createElement('canvas'); eCv.width = mw; eCv.height = mh;
    const eX = eCv.getContext('2d');
    const edgeData = eX.createImageData(mw, mh);
    const ed = edgeData.data;
    const [pr, pg, pb] = MV_COLOR.parseColorToRgb(cfg.edge?.color || styleApi.color('main', 0));

    const thresh = lerp(-feather, 1 + feather, ease(p));
    for (let i = 0; i < field.length; i++) {
      const jitter = boil ? (hash(i * 1.37 + boilIdx * 97) - 0.5) * 0.025 : 0;
      const v = field[i] + jitter;
      const a = clamp01((thresh - v + feather) / Math.max(0.01, feather * 2));
      const o = i * 4;
      data[o] = 255; data[o + 1] = 255; data[o + 2] = 255; data[o + 3] = Math.round(a * 255);
      // 边缘颜料沉积带（a 接近 0.5 时最浓）
      const ring = Math.sin(a * Math.PI) * pigment * Math.sin(p * Math.PI);
      ed[o] = pr; ed[o + 1] = pg; ed[o + 2] = pb; ed[o + 3] = Math.round(clamp01(ring) * 190);
    }
    mX.putImageData(imgData, 0, 0);
    eX.putImageData(edgeData, 0, 0);

    ensureWork(W, H);
    workX.clearRect(0, 0, W, H);
    workX.drawImage(cvB, 0, 0);
    workX.globalCompositeOperation = 'destination-in';
    workX.imageSmoothingEnabled = true;
    workX.drawImage(mCv, 0, 0, W, H);
    workX.globalCompositeOperation = 'source-over';

    outX.drawImage(cvA, 0, 0);
    outX.drawImage(workCv, 0, 0);
    if (pigment > 0.02) {
      outX.save();
      outX.globalCompositeOperation = styleApi.isDark() ? 'screen' : 'multiply';
      outX.drawImage(eCv, 0, 0, W, H);
      outX.restore();
    }
  }

  // 3. match: 形态匹配剪辑（对齐两个镜头的锚点，从中心有机扩散）
  function transMatch(outX, cvA, cvB, cfg, p, W, H, anchorsA, anchorsB) {
    const a1 = anchorsA?.[cfg.from] || { x: W * 0.5, y: H * 0.5, r: Math.min(W, H) * 0.15 };
    const a2 = anchorsB?.[cfg.to] || { x: W * 0.5, y: H * 0.5, r: Math.min(W, H) * 0.15 };
    const k = ease(p);
    const scaleAlign = clamp(a1.r / Math.max(10, a2.r), 0.45, 2.2);
    const curScale = lerp(scaleAlign, 1, k);
    const curX = lerp(a1.x - a2.x * curScale, 0, k);
    const curY = lerp(a1.y - a2.y * curScale, 0, k);

    outX.drawImage(cvA, 0, 0);
    outX.save();
    outX.globalAlpha = ease(clamp01((p - 0.12) / 0.76));
    outX.translate(curX, curY);
    outX.scale(curScale, curScale);
    outX.drawImage(cvB, 0, 0);
    outX.restore();
  }

  // 4. carry: 镜头动势衔接（甩镜/摇镜 + 多抽样方向性运动模糊）
  function transCarry(outX, cvA, cvB, cfg, p, W, H) {
    const dir = cfg.dir || [1, 0];
    const len = Math.hypot(dir[0], dir[1]) || 1;
    const dx = dir[0] / len, dy = dir[1] / len;
    const k = ease(p);
    const blurAmt = Math.sin(p * Math.PI) * (cfg.speed ?? 1.8) * 32;
    const taps = 5;

    outX.save();
    for (let i = 0; i < taps; i++) {
      const off = ((i / (taps - 1)) - 0.5) * blurAmt;
      outX.globalAlpha = 1 / taps;
      outX.drawImage(cvA, -dx * W * k + dx * off, -dy * H * k + dy * off);
      outX.drawImage(cvB, dx * W * (1 - k) + dx * off, dy * H * (1 - k) + dy * off);
    }
    outX.restore();
  }

  // 5. bloom: 光源锚点绽放（从真实光源径向扩开，非生硬全屏闪白）
  function transBloom(outX, cvA, cvB, cfg, p, W, H, styleApi, anchorsA) {
    let cx = W * 0.5, cy = H * 0.5;
    if (typeof cfg.at === 'string' && cfg.at.startsWith('anchor:')) {
      const a = anchorsA?.[cfg.at.slice(7)];
      if (a) { cx = a.x; cy = a.y; }
    } else if (Array.isArray(cfg.at)) {
      cx = cfg.at[0] <= 1 ? cfg.at[0] * W : cfg.at[0];
      cy = cfg.at[1] <= 1 ? cfg.at[1] * H : cfg.at[1];
    }
    outX.drawImage(p < 0.5 ? cvA : cvB, 0, 0);
    const bell = Math.sin(p * Math.PI);
    const maxR = Math.hypot(W, H) * (0.35 + 0.85 * bell);
    const col = cfg.color || styleApi.color('light');
    outX.save();
    outX.globalCompositeOperation = 'screen';
    const gr = outX.createRadialGradient(cx, cy, 0, cx, cy, maxR);
    gr.addColorStop(0, styleApi.alpha(col, clamp01(bell * 1.15)));
    gr.addColorStop(0.45, styleApi.alpha(styleApi.color('accent', 0), clamp01(bell * 0.65)));
    gr.addColorStop(1, styleApi.alpha(col, 0));
    outX.fillStyle = gr;
    outX.fillRect(0, 0, W, H);
    outX.restore();
  }

  // 6. 亮度加权溶解（B 先从 A 的亮部长出，比线性透明更有水彩电影感）
  function transLumaDissolve(outX, cvA, cvB, p, W, H) {
    const k = ease(p);
    outX.drawImage(cvA, 0, 0);
    outX.save();
    outX.globalCompositeOperation = 'lighten';
    outX.globalAlpha = clamp01(k * 1.35);
    outX.drawImage(cvB, 0, 0);
    outX.globalCompositeOperation = 'source-over';
    outX.globalAlpha = clamp01((k - 0.18) / 0.82);
    outX.drawImage(cvB, 0, 0);
    outX.restore();
  }

  // 7. 软边有机光圈 iris（默认软羽化；仅 edge:'hard' 为硬边正圆）
  function transIris(outX, cvA, cvB, cfg, p, W, H) {
    const cx = (cfg.cx ?? 0.5) * W, cy = (cfg.cy ?? 0.5) * H;
    const maxR = Math.hypot(W, H);
    const r = maxR * ease(p);
    if (cfg.edge === 'hard') {
      outX.drawImage(cvA, 0, 0);
      outX.save();
      outX.beginPath(); outX.arc(cx, cy, r, 0, TAU); outX.clip();
      outX.drawImage(cvB, 0, 0);
      outX.restore();
      return;
    }
    ensureWork(W, H);
    workX.clearRect(0, 0, W, H);
    workX.drawImage(cvB, 0, 0);
    workX.globalCompositeOperation = 'destination-in';
    const feather = Math.max(36, Math.min(W, H) * 0.14);
    const gr = workX.createRadialGradient(cx, cy, Math.max(0, r - feather), cx, cy, r + feather * 0.5);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    workX.fillStyle = gr;
    workX.fillRect(0, 0, W, H);
    workX.globalCompositeOperation = 'source-over';
    outX.drawImage(cvA, 0, 0);
    outX.drawImage(workCv, 0, 0);
  }

  // ---------- V4：素材载体 ----------
  const assetImg = (ref) => {
    const id = String(ref || '').replace(/^asset:/, '');
    const e = window.MV_ASSETS?.get(id);
    return e ? e.img : null;
  };
  const LUM_FIELD = new Map();
  function assetLumField(ref, mw, mh) {
    const key = `${ref}:${mw}x${mh}`;
    if (LUM_FIELD.has(key)) return LUM_FIELD.get(key);
    const img = assetImg(ref);
    if (!img) return null;
    const c = document.createElement('canvas'); c.width = mw; c.height = mh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, mw, mh);
    const d = x.getImageData(0, 0, mw, mh).data;
    const field = new Float32Array(mw * mh);
    for (let i = 0; i < field.length; i++) field[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
    LUM_FIELD.set(key, field);
    return field;
  }

  // 载体在进度 p 时的绘制（纯函数）。motion: sweep | fall | rise | push | mist
  function drawCarrierAt(ctx, cfg, p, W, H) {
    const refs = Array.isArray(cfg.carrier) ? cfg.carrier : [cfg.carrier];
    const imgs = refs.map(assetImg).filter(Boolean);
    if (!imgs.length) return false;
    const motion = cfg.motion || 'sweep';
    const layers = Math.max(1, cfg.layers ?? (motion === 'push' ? 1 : 3));
    const k = ease(p);
    for (let li = layers - 1; li >= 0; li--) {
      const img = imgs[li % imgs.length];
      const depth = layers === 1 ? 1 : 0.6 + 0.4 * (1 - li / (layers - 1));     // li=0 最近
      const size = (cfg.size ?? 1.7) * depth;
      const sc = Math.max((W * size) / img.width, (H * size * 0.9) / img.height);
      const dw = img.width * sc, dh = img.height * sc;
      const lag = li * 0.06;
      const kk = clamp01((k - lag) / (1 - lag * 0.5));
      let cx = W / 2, cy = H / 2, s = 1, alpha = 1;
      const dir = cfg.dir || [1, 0];
      if (motion === 'sweep') {
        cx = W / 2 + dir[0] * lerp(-(W + dw) / 2, (W + dw) / 2, kk);
        cy = H / 2 + dir[1] * lerp(-(H + dh) / 2, (H + dh) / 2, kk) + Math.sin(kk * Math.PI) * H * 0.03 * (li - 1);
      } else if (motion === 'fall' || motion === 'rise') {
        const sgn = motion === 'fall' ? 1 : -1;
        cy = H / 2 + sgn * lerp(-(H + dh) / 2, (H + dh) / 2, kk);
        cx = W / 2 + Math.sin(kk * Math.PI * 1.3 + li) * W * 0.04;
      } else if (motion === 'push') {
        s = lerp(cfg.from ?? 0.25, cfg.to ?? 3.2, Math.pow(kk, 1.6));
      } else if (motion === 'mist') {
        cx = W / 2 + lerp(-W * 0.18, W * 0.18, kk) * (li % 2 ? -1 : 1);
        s = 1.1 + 0.25 * kk;
        alpha = Math.sin(p * Math.PI);
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx, cy);
      if (cfg.flip) ctx.scale(-1, 1);
      ctx.drawImage(img, (-dw * s) / 2, (-dh * s) / 2, dw * s, dh * s);
      ctx.restore();
    }
    return true;
  }

  // 预采样覆盖率曲线，确定性地选出覆盖率峰值作为切点（≥98% 时接缝完全不可见）
  const COVER_CACHE = new Map();
  function occludeCoverage(cfg, W, H) {
    const key = JSON.stringify([cfg.carrier, cfg.motion, cfg.layers, cfg.size, cfg.dir, cfg.from, cfg.to, cfg.flip, W, H]);
    if (COVER_CACHE.has(key)) return COVER_CACHE.get(key);
    const tw = 64, th = 36;
    const c = document.createElement('canvas'); c.width = tw; c.height = th;
    const x = c.getContext('2d', { willReadFrequently: true });
    let best = { p: 0.5, cov: 0 };
    const curve = [];
    for (let i = 0; i <= 32; i++) {
      const p = i / 32;
      x.clearRect(0, 0, tw, th);
      x.save(); x.scale(tw / W, th / H);
      const ok = drawCarrierAt(x, cfg, p, W, H);
      x.restore();
      if (!ok) { const r = { missing: true, cutAt: 0.5, maxCoverage: 0, curve: [] }; COVER_CACHE.set(key, r); return r; }
      const d = x.getImageData(0, 0, tw, th).data;
      let cov = 0;
      for (let j = 3; j < d.length; j += 4) if (d[j] > 235) cov++;
      cov /= tw * th;
      curve.push(+cov.toFixed(3));
      if (cov > best.cov + 1e-6) best = { p, cov };
    }
    const r = { missing: false, cutAt: best.p, maxCoverage: +best.cov.toFixed(3), curve };
    COVER_CACHE.set(key, r);
    return r;
  }

  function transOccludeAsset(outX, cvA, cvB, cfg, p, W, H) {
    const info = occludeCoverage(cfg, W, H);
    if (info.missing) { transLumaDissolve(outX, cvA, cvB, p, W, H); return { type: 'occlude', missingCarrier: true }; }
    if ((cfg.motion || 'sweep') === 'mist') {
      // 雾/水汽：在雾最浓处完成交叉，雾自身是 ComfyUI 抠图的半透明素材
      transLumaDissolve(outX, cvA, cvB, clamp01((p - 0.32) / 0.36), W, H);
    } else {
      const cutAt = cfg.cutAt ?? info.cutAt;
      outX.drawImage(p >= cutAt ? cvB : cvA, 0, 0);
    }
    drawCarrierAt(outX, cfg, p, W, H);
    return { type: 'occlude', coverage: info.maxCoverage, cutAt: cfg.cutAt ?? info.cutAt };
  }

  function transSpread(outX, cvA, cvB, cfg, p, W, H, anchorsA, t) {
    let cx = W * 0.5, cy = H * 0.62;
    if (typeof cfg.at === 'string' && cfg.at.startsWith('anchor:')) {
      const a = anchorsA?.[cfg.at.slice(7)];
      if (a) { cx = a.x; cy = a.y; }
    } else if (Array.isArray(cfg.at)) {
      cx = cfg.at[0] <= 1 ? cfg.at[0] * W : cfg.at[0];
      cy = cfg.at[1] <= 1 ? cfg.at[1] * H : cfg.at[1];
    }
    ensureWork(W, H);
    if (!spreadMaskCv || spreadMaskCv.width !== Math.ceil(W / 3)) {
      spreadMaskCv = document.createElement('canvas'); spreadMaskCv.width = Math.ceil(W / 3); spreadMaskCv.height = Math.ceil(H / 3);
      spreadMaskX = spreadMaskCv.getContext('2d');
    }
    window.MV_ASSETS.spreadMask(spreadMaskX, spreadMaskCv.width, spreadMaskCv.height, cx / 3, cy / 3, p, t, cfg);
    workX.save();
    workX.clearRect(0, 0, W, H);
    workX.drawImage(cvB, 0, 0);
    workX.globalCompositeOperation = 'destination-in';
    workX.drawImage(spreadMaskCv, 0, 0, W, H);
    workX.restore();
    outX.drawImage(cvA, 0, 0);
    outX.drawImage(workCv, 0, 0);
    return { type: 'spread' };
  }
  let spreadMaskCv = null, spreadMaskX = null;

  // 同构图双底图自然演化：B 先从自身亮部（或暗部）显现，如天光渐亮、窗灯逐盏亮起
  let evoCv = null, evoX = null;
  function transEvolve(outX, cvA, cvB, cfg, p, W, H) {
    const mw = 160, mh = Math.max(90, Math.round((160 * H) / W));
    if (!evoCv) { evoCv = document.createElement('canvas'); evoCv.width = mw; evoCv.height = mh; evoX = evoCv.getContext('2d', { willReadFrequently: true }); }
    evoX.clearRect(0, 0, mw, mh);
    evoX.filter = 'blur(3px)';
    evoX.drawImage(cvB, 0, 0, mw, mh);
    evoX.filter = 'none';
    const id = evoX.getImageData(0, 0, mw, mh);
    const d = id.data;
    const feather = 0.14;
    const thresh = lerp(-feather, 1 + feather, ease(p));
    const darkFirst = cfg.order === 'dark';
    for (let i = 0; i < d.length; i += 4) {
      const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
      const v = darkFirst ? lum : 1 - lum;
      const a = clamp01((thresh - v + feather) / (feather * 2));
      d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(a * 255);
    }
    evoX.putImageData(id, 0, 0);
    ensureWork(W, H);
    workX.save();
    workX.clearRect(0, 0, W, H);
    workX.drawImage(cvB, 0, 0);
    workX.globalCompositeOperation = 'destination-in';
    workX.drawImage(evoCv, 0, 0, W, H);
    workX.restore();
    outX.drawImage(cvA, 0, 0);
    outX.drawImage(workCv, 0, 0);
    return { type: 'evolve' };
  }

  const LEGACY_TYPES = new Set(['carry', 'push', 'bloom', 'flashCut', 'match', 'curtain', 'iris', 'maskWipe']);

  function compositeTransition(outX, cvA, cvB, outCfg, progress, W, H, styleApi, ctx = {}) {
    const p = clamp01(progress);
    const type = outCfg?.type || 'dissolve';
    const P = typeof PROJECT !== 'undefined' ? PROJECT : {};
    const painted = ctx.painted ?? (P.assets === 'hybrid' && P.visual !== 'graphic');

    if (type === 'cut') { outX.drawImage(p < 0.5 ? cvA : cvB, 0, 0); return { type }; }
    if (type === 'spread') return transSpread(outX, cvA, cvB, outCfg, p, W, H, ctx.anchorsA, ctx.t || 0);
    if (type === 'evolve') return transEvolve(outX, cvA, cvB, outCfg || {}, p, W, H);
    if (type === 'occlude' && typeof outCfg.carrier === 'string' && outCfg.carrier.startsWith('asset:')) return transOccludeAsset(outX, cvA, cvB, outCfg, p, W, H);
    if (type === 'occlude' && Array.isArray(outCfg.carrier)) return transOccludeAsset(outX, cvA, cvB, outCfg, p, W, H);
    if (type === 'matte' && typeof outCfg.mask === 'string' && outCfg.mask.startsWith('asset:')) {
      return transMatte(outX, cvA, cvB, { ...outCfg, edge: { pigment: 0, ...(outCfg.edge || {}) } }, p, W, H, styleApi, ctx.t || 0);
    }
    if (painted && (LEGACY_TYPES.has(type) || type === 'occlude' || type === 'matte')) {
      // 绘画 MV：废止的硬转场/代码色带转场一律降级为亮度溶解，并在 L2 审计中 BLOCK
      transLumaDissolve(outX, cvA, cvB, p, W, H);
      return { type, banned: true };
    }
    if (type === 'occlude') return transOcclude(outX, cvA, cvB, outCfg, p, W, H, ctx.f);
    if (type === 'matte' || type === 'maskWipe') return transMatte(outX, cvA, cvB, outCfg || {}, p, W, H, styleApi, ctx.t || 0);
    if (type === 'match') return transMatch(outX, cvA, cvB, outCfg, p, W, H, ctx.anchorsA, ctx.anchorsB);
    if (type === 'carry' || type === 'push') return transCarry(outX, cvA, cvB, outCfg || {}, p, W, H);
    if (type === 'bloom' || type === 'flashCut') return transBloom(outX, cvA, cvB, outCfg || {}, p, W, H, styleApi, ctx.anchorsA);
    if (type === 'iris') return transIris(outX, cvA, cvB, outCfg || {}, p, W, H);
    if (type === 'curtain') {
      const col = outCfg?.color || styleApi.color('ink');
      outX.drawImage(p < 0.5 ? cvA : cvB, 0, 0);
      const h = (p < 0.5 ? p * 2 : (1 - p) * 2) * (H / 2 + 40);
      outX.save(); outX.fillStyle = col;
      outX.fillRect(0, 0, W, h); outX.fillRect(0, H - h, W, h);
      outX.restore();
      return;
    }
    transLumaDissolve(outX, cvA, cvB, p, W, H);
    return { type: 'dissolve' };
  }

  window.MV_TRANSITIONS = { compositeTransition, occludeCoverage, LEGACY_TYPES };
})();
