// src/modes/kinetic_type.js — 纯文字动态排版原语工具箱（surface: '2d'）
(() => {
  function glyphBoxes(g, text, x, y, fontCss, o = {}) {
    const chars = [...String(text || '')];
    const tracking = o.tracking ?? 0;
    g.save();
    g.font = fontCss;
    const widths = chars.map(ch => g.measureText(ch).width);
    const total = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * tracking;
    let cx = o.align === 'left' ? x : o.align === 'right' ? x - total : x - total / 2;
    const out = chars.map((ch, i) => {
      const w = widths[i];
      const box = { ch, i, x: cx + w / 2, y, w };
      cx += w + tracking;
      return box;
    });
    g.restore();
    return { total, boxes: out };
  }

  function stagger(lt, idx, count, step = 0.045, dur = 0.28, easeFn = backOut) {
    return easeFn(seg(lt, idx * step, idx * step + dur));
  }

  function slam(g, f, text, x, y, o = {}) {
    if (!text) return;
    const t0 = o.at ?? 0;
    const age = f.lt - t0;
    if (age < 0) return;
    const size = o.size ?? Math.round(Math.min(f.W, f.H) * 0.115);
    const fontCss = o.font || f.S.font('display').css(size);
    const k = clamp(age / (o.dur ?? 0.24), 0, 1);
    const sc = lerp(o.fromScale ?? 2.4, 1, backOut(k));
    const alpha = easeOut(clamp(age / 0.08));
    const col = o.color || f.S.color('ink');
    const acc = o.accent || f.S.color('accent', 0);

    g.save();
    g.translate(x, y);
    if (o.rot) g.rotate(o.rot);
    g.scale(sc, sc);
    g.globalAlpha = alpha;
    g.font = fontCss;
    g.textAlign = 'center';
    g.textBaseline = 'middle';

    const tw = g.measureText(text).width;
    // 撞击回声残影
    if (age < 0.35 && o.echo !== false) {
      const ek = age / 0.35;
      g.save();
      g.globalAlpha = (1 - ek) * 0.45;
      g.scale(1 + ek * 0.25, 1 + ek * 0.25);
      g.strokeStyle = acc;
      g.lineWidth = Math.max(2, size * 0.03);
      g.strokeText(text, 0, 0);
      g.restore();
    }

    if (o.shadow !== false) {
      g.fillStyle = f.S.alpha(acc, 0.35);
      g.fillText(text, size * 0.05, size * 0.05);
    }
    g.fillStyle = col;
    g.fillText(text, 0, 0);
    g.restore();

    f.reportText(text, [x - tw / 2, y - size / 2, tw, size], fontCss, col);
    f.tag(o.tagName || 'type-slam', [x - tw / 2, y - size / 2, tw, size]);
  }

  function split(g, f, text, x, y, o = {}) {
    if (!text) return;
    const size = o.size ?? Math.round(Math.min(f.W, f.H) * 0.095);
    const fontCss = o.font || f.S.font('display').css(size);
    const spread = o.spread ?? (ease(seg(f.lt, o.at ?? 0.4, (o.at ?? 0.4) + 0.35)) * size * 0.42);
    const col = o.color || f.S.color('ink');
    const acc = o.accent || f.S.color('accent', 0);

    g.save();
    g.font = fontCss;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const tw = g.measureText(text).width;

    // 上半切片
    g.save();
    g.beginPath(); g.rect(x - tw, y - size - spread, tw * 2, size); g.clip();
    g.fillStyle = col;
    g.fillText(text, x - spread * 0.35, y - spread * 0.5);
    g.restore();

    // 下半切片
    g.save();
    g.beginPath(); g.rect(x - tw, y + spread * 0.2, tw * 2, size); g.clip();
    g.fillStyle = acc;
    g.fillText(text, x + spread * 0.35, y + spread * 0.5);
    g.restore();

    g.restore();
    f.reportText(text, [x - tw / 2, y - size / 2, tw, size], fontCss, col);
  }

  function marquee(g, f, text, y, speed = 160, o = {}) {
    if (!text) return;
    const size = o.size ?? Math.round(Math.min(f.W, f.H) * 0.055);
    const fontCss = o.font || f.S.font('display').css(size);
    const col = o.color || f.S.alpha(f.S.color('ink'), 0.22);
    const unit = text + '   ·   ';
    g.save();
    g.font = fontCss;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillStyle = col;
    const uw = Math.max(40, g.measureText(unit).width);
    const shift = ((f.t * speed) % uw + uw) % uw;
    for (let px = -shift - uw; px < f.W + uw; px += uw) {
      g.fillText(unit, px, y);
    }
    g.restore();
  }

  function pathText(g, f, text, pathFn, o = {}) {
    const chars = [...String(text || '')];
    if (!chars.length) return;
    const size = o.size ?? Math.round(Math.min(f.W, f.H) * 0.068);
    const fontCss = o.font || f.S.font('display').css(size);
    const col = o.color || f.S.color('ink');
    g.save();
    g.font = fontCss;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = col;
    for (let i = 0; i < chars.length; i++) {
      const u = chars.length === 1 ? 0.5 : i / (chars.length - 1);
      const [px, py, ang = 0] = pathFn(u, i, chars.length);
      g.save();
      g.translate(px, py);
      g.rotate(ang);
      g.fillText(chars[i], 0, 0);
      g.restore();
    }
    g.restore();
  }

  function roughBox(g, f, x, y, w, h, o = {}) {
    const rh = MV.kit.watercolor.rough(g, f, o.seed || 'kt-box');
    rh.raw.rectangle(x, y, w, h, rh.opts({
      fill: o.fill || undefined,
      fillStyle: o.fillStyle || 'hachure',
      stroke: o.stroke || f.S.color('accent', 0),
      strokeWidth: o.strokeWidth ?? 3,
    }));
  }

  MV.mode('kinetic_type', {
    surface: '2d',
    description: '纯文字动态排版原语工具箱（逐字弹入/节拍撞击/切片/路径文字/跑马灯/手绘框）',
    params: { text: '' },
    kit: { glyphBoxes, stagger, slam, split, marquee, pathText, roughBox },
    preset(g, f) {
      const { slam, marquee, pathText, roughBox } = MV.kit.kinetic_type;
      const line = f.L.active(f.t);
      const txt = f.opts.text || (line ? line.text : 'KEEP MOVING');
      marquee(g, f, txt, f.H * 0.18, 120);
      roughBox(g, f, f.W * 0.18, f.H * 0.36, f.W * 0.64, f.H * 0.28);
      slam(g, f, txt, f.W * 0.5, f.H * 0.50, { at: 0.05 });
      pathText(g, f, '· RHYTHM ·', u => [lerp(f.W * 0.28, f.W * 0.72, u), f.H * 0.76 + Math.sin(u * Math.PI + f.t * 3) * 28, 0], { size: Math.round(Math.min(f.W, f.H) * 0.04) });
    },
  });
})();
