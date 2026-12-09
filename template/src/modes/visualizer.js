// src/modes/visualizer.js — 音频可视化原语工具箱（surface: '2d'，全部由 100Hz 预计算 A API 驱动）
(() => {
  function logBands(f, count = 32) {
    return f.A.bands(f.t, count);
  }

  function bars(g, f, x, y, w, h, o = {}) {
    const n = o.count ?? 32;
    const vals = logBands(f, n);
    const gap = o.gap ?? Math.max(3, (w / n) * 0.28);
    const bw = Math.max(2, (w - gap * (n - 1)) / n);
    const mirror = o.mirror !== false;
    const colA = o.color || f.S.color('main', 0);
    const colB = o.accent || f.S.color('accent', 0);
    const radius = o.radius ?? bw * 0.45;

    g.save();
    for (let i = 0; i < n; i++) {
      const v = clamp(vals[i] * (o.gain ?? 1), 0.04, 1);
      const bh = v * h;
      const bx = x + i * (bw + gap);
      const by = mirror ? y + (h - bh) / 2 : y + h - bh;
      g.fillStyle = f.S.mix(colA, colB, clamp(v * 1.1, 0, 1));
      if (g.roundRect) {
        g.beginPath(); g.roundRect(bx, by, bw, bh, radius); g.fill();
      } else {
        g.fillRect(bx, by, bw, bh);
      }
    }
    g.restore();
    f.tag(o.tagName || 'viz-bars', [x, y, w, h]);
  }

  function ring(g, f, cx, cy, r, o = {}) {
    const n = o.count ?? 48;
    const vals = logBands(f, n);
    const maxSpike = o.amp ?? r * 0.42;
    const colA = o.color || f.S.color('main', 0);
    const colB = o.accent || f.S.color('accent', 0);
    const rot = o.rot ?? f.t * 0.25;
    const style = o.style || 'bars'; // 'bars' | 'ribbon' | 'dots'

    g.save();
    g.translate(cx, cy);
    g.rotate(rot);

    if (style === 'ribbon') {
      g.beginPath();
      for (let i = 0; i <= n; i++) {
        const idx = i % n;
        const a = (idx / n) * TAU;
        const rr = r + vals[idx] * maxSpike;
        const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
        if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath();
      g.strokeStyle = colB;
      g.lineWidth = o.lineWidth ?? Math.max(3, r * 0.022);
      g.stroke();
      g.fillStyle = f.S.alpha(colA, 0.16);
      g.fill();
    } else if (style === 'dots') {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const rr = r + vals[i] * maxSpike;
        const dr = Math.max(2.5, r * 0.018 * (0.6 + vals[i] * 1.4));
        g.fillStyle = f.S.mix(colA, colB, vals[i]);
        g.beginPath(); g.arc(Math.cos(a) * rr, Math.sin(a) * rr, dr, 0, TAU); g.fill();
      }
    } else {
      g.lineCap = 'round';
      g.lineWidth = o.lineWidth ?? Math.max(3, (TAU * r) / (n * 2.4));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const v = vals[i];
        const r0 = r;
        const r1 = r + Math.max(4, v * maxSpike);
        g.strokeStyle = f.S.mix(colA, colB, v);
        g.beginPath();
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        g.stroke();
      }
    }
    g.restore();
    const outer = r + maxSpike;
    f.tag(o.tagName || 'viz-ring', [cx - outer, cy - outer, outer * 2, outer * 2]);
  }

  function wave(g, f, x, y, w, amp, o = {}) {
    const steps = o.steps ?? 72;
    const bass = f.A.v('bass', f.t);
    const mid = f.A.v('mid', f.t);
    const treb = f.A.v('treble', f.t);
    const col = o.color || f.S.color('accent', 0);

    g.save();
    g.strokeStyle = col;
    g.lineWidth = o.lineWidth ?? Math.max(3, f.H * 0.004);
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const env = Math.sin(u * Math.PI); // 两端衰减收拢
      const px = x + u * w;
      const py = y + env * amp * (
        Math.sin(u * TAU * 2 + f.t * 3.2) * (0.25 + bass * 0.75) +
        Math.sin(u * TAU * 5 - f.t * 5.4) * (0.15 + mid * 0.45) +
        Math.sin(u * TAU * 11 + f.t * 9.0) * (treb * 0.25)
      ) * 0.65;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.stroke();
    g.restore();
  }

  function dotsField(g, f, o = {}) {
    const count = o.count ?? 42;
    const r = f.rng(o.seed || 'viz-dots');
    const colA = o.color || f.S.color('main', 0);
    const colB = o.accent || f.S.color('accent', 0);
    const kick = f.A.env(o.reactTo || 'kick', f.t);
    const speed = o.speed ?? 0.04;

    g.save();
    for (let i = 0; i < count; i++) {
      const bx = r(), by = r(), size = 0.4 + r() * 1.1, ph = r() * TAU;
      const px = ((bx + f.t * speed * (0.4 + size * 0.5)) % 1) * f.W;
      const py = ((by - f.t * speed * 0.35 + Math.sin(f.t * 1.1 + ph) * 0.02 + 10) % 1) * f.H;
      const rad = (2.5 + size * 4.5) * (1 + kick * 0.55);
      g.fillStyle = f.S.alpha(i % 5 === 0 ? colB : colA, 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(f.t * 2 + ph)));
      g.beginPath(); g.arc(px, py, rad, 0, TAU); g.fill();
    }
    g.restore();
  }

  MV.mode('visualizer', {
    surface: '2d',
    description: '音频可视化原语工具箱（频谱柱/环形频谱/律动波形/星尘粒子，零实时状态依赖）',
    params: { style: 'bars' },
    kit: { logBands, bars, ring, wave, dotsField },
    preset(g, f) {
      const { bars, ring, wave, dotsField } = MV.kit.visualizer;
      dotsField(g, f, { count: 36, reactTo: 'treble' });
      ring(g, f, f.W * 0.5, f.H * 0.46, Math.min(f.W, f.H) * 0.21, { style: f.opts.style || 'bars' });
      wave(g, f, f.W * 0.12, f.H * 0.80, f.W * 0.76, f.H * 0.075);
      bars(g, f, f.W * 0.24, f.H * 0.86, f.W * 0.52, f.H * 0.07, { count: 24, mirror: true });
    },
  });
})();
