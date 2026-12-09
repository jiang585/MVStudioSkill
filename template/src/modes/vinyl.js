// src/modes/vinyl.js — 黑胶/专辑旋转 MV 原语工具箱（surface: '2d'）
(() => {
  function ambientBg(g, f, o = {}) {
    const W = f.W, H = f.H;
    const cover = o.cover || (PROJECT.cover ? f.image(PROJECT.cover) : null);
    g.save();
    if (cover) {
      const scale = Math.max(W / cover.width, H / cover.height) * 1.18;
      const dw = cover.width * scale, dh = cover.height * scale;
      g.filter = `blur(${Math.round(Math.min(W, H) * (o.blur ?? 0.045))}px) saturate(${o.sat ?? 1.2})`;
      g.drawImage(cover, (W - dw) / 2, (H - dh) / 2, dw, dh);
      g.filter = 'none';
      g.fillStyle = f.S.alpha(f.S.color('ground'), o.veil ?? (f.S.isDark() ? 0.55 : 0.42));
      g.fillRect(0, 0, W, H);
    } else {
      const gr = g.createRadialGradient(
        W * (0.5 + 0.08 * Math.sin(f.t * 0.4)),
        H * (0.45 + 0.06 * Math.cos(f.t * 0.33)),
        Math.min(W, H) * 0.08,
        W * 0.5, H * 0.5, Math.max(W, H) * 0.72
      );
      gr.addColorStop(0, f.S.mix(f.S.color('ground'), f.S.color('main', 0), 0.35));
      gr.addColorStop(0.65, f.S.color('ground'));
      gr.addColorStop(1, f.S.mix(f.S.color('ground'), f.S.color('ink'), f.S.isDark() ? 0.45 : 0.14));
      g.fillStyle = gr;
      g.fillRect(0, 0, W, H);
    }
    g.restore();
  }

  function grooveShine(g, f, x, y, r, angle = 0.6, o = {}) {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    const col = o.color || f.S.color('light');
    const alpha = o.alpha ?? (f.S.isDark() ? 0.18 : 0.14);
    for (const a0 of [-0.35, Math.PI - 0.35]) {
      const gr = g.createRadialGradient(0, 0, r * 0.36, 0, 0, r);
      gr.addColorStop(0, f.S.alpha(col, 0));
      gr.addColorStop(0.5, f.S.alpha(col, alpha));
      gr.addColorStop(1, f.S.alpha(col, 0));
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, r, a0, a0 + 0.55);
      g.closePath();
      g.fill();
    }
    g.restore();
  }

  function label(g, f, x, y, r, o = {}) {
    const cover = o.cover || (PROJECT.cover ? f.image(PROJECT.cover) : null);
    g.save();
    g.translate(x, y);
    if (o.angle) g.rotate(o.angle);
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.clip();
    if (cover) {
      const sc = Math.max((r * 2) / cover.width, (r * 2) / cover.height);
      g.drawImage(cover, (-cover.width * sc) / 2, (-cover.height * sc) / 2, cover.width * sc, cover.height * sc);
    } else {
      g.fillStyle = o.col || f.S.color('main', 0);
      g.fillRect(-r, -r, r * 2, r * 2);
      g.strokeStyle = f.S.alpha(f.S.color('light'), 0.45);
      g.lineWidth = Math.max(2, r * 0.04);
      g.beginPath(); g.arc(0, 0, r * 0.72, 0, TAU); g.stroke();
      if (o.title) {
        g.fillStyle = f.S.color('light');
        g.font = f.S.font('display').css(Math.max(14, r * 0.22));
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(o.title, 0, -r * 0.32);
      }
    }
    g.restore();
    // 中心轴孔
    g.save();
    g.fillStyle = f.S.color('ground');
    g.beginPath(); g.arc(x, y, Math.max(4, r * 0.11), 0, TAU); g.fill();
    g.strokeStyle = f.S.color('ink'); g.lineWidth = 2; g.stroke();
    g.restore();
  }

  function record(g, f, x, y, r, o = {}) {
    const rpm = o.rpm ?? 33.3;
    const angle = o.angle ?? ((f.t * rpm) / 60) * TAU;
    const pulse = o.pulse ?? (1 + f.A.env('kick', f.t) * 0.018);
    const rr = r * pulse;

    g.save();
    // 投影
    g.shadowColor = 'rgba(0,0,0,0.42)';
    g.shadowBlur = rr * 0.14;
    g.shadowOffsetY = rr * 0.05;

    // 唱片本体
    const discCol = o.discColor || (f.S.isDark() ? '#12131A' : '#1E1B24');
    g.fillStyle = discCol;
    g.beginPath(); g.arc(x, y, rr, 0, TAU); g.fill();
    g.shadowColor = 'transparent';

    // 沟槽纹理
    g.strokeStyle = f.S.alpha(f.S.color('light'), 0.08);
    g.lineWidth = Math.max(1, rr * 0.004);
    const rings = o.grooves ?? 22;
    for (let i = 0; i < rings; i++) {
      const gr = lerp(rr * 0.42, rr * 0.96, i / Math.max(1, rings - 1));
      g.beginPath(); g.arc(x, y, gr, 0, TAU); g.stroke();
    }

    // 边缘高光
    g.strokeStyle = f.S.alpha(o.rimColor || f.S.color('accent', 0), 0.35);
    g.lineWidth = Math.max(2, rr * 0.012);
    g.beginPath(); g.arc(x, y, rr * 0.985, 0, TAU); g.stroke();

    // 旋转高光扫过
    grooveShine(g, f, x, y, rr, (o.shineAngle ?? 0.55) + Math.sin(f.t * 0.8) * 0.12);

    // 中心标签
    label(g, f, x, y, rr * (o.labelRatio ?? 0.36), { angle, cover: o.cover, title: o.title, col: o.labelColor });
    g.restore();

    f.tag(o.tagName || 'vinyl', [x - rr, y - rr, rr * 2, rr * 2]);
  }

  function tonearm(g, f, pivotX, pivotY, len, angle = 0.42, o = {}) {
    const sway = angle + Math.sin(f.t * 1.4) * 0.012 + f.A.v('bass', f.t) * 0.015;
    const armCol = o.color || f.S.color('light');
    const inkCol = f.S.color('ink');
    g.save();
    g.translate(pivotX, pivotY);
    // 底座
    g.fillStyle = f.S.mix(armCol, inkCol, 0.35);
    g.beginPath(); g.arc(0, 0, len * 0.11, 0, TAU); g.fill();
    g.rotate(sway);
    // 唱臂杆
    g.strokeStyle = armCol;
    g.lineWidth = Math.max(5, len * 0.032);
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(0, -len * 0.16);
    g.lineTo(0, len * 0.78);
    g.lineTo(-len * 0.14, len * 0.96);
    g.stroke();
    // 唱头
    g.fillStyle = f.S.color('accent', 0);
    g.fillRect(-len * 0.21, len * 0.91, len * 0.13, len * 0.12);
    g.restore();
  }

  function sleeve(g, f, x, y, size, o = {}) {
    const cover = o.cover || (PROJECT.cover ? f.image(PROJECT.cover) : null);
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.38)';
    g.shadowBlur = size * 0.08;
    g.shadowOffsetY = size * 0.03;
    g.fillStyle = o.col || f.S.color('main', 0);
    g.fillRect(x, y, size, size);
    if (cover) {
      const sc = Math.max(size / cover.width, size / cover.height);
      g.save();
      g.beginPath(); g.rect(x, y, size, size); g.clip();
      g.drawImage(cover, x + (size - cover.width * sc) / 2, y + (size - cover.height * sc) / 2, cover.width * sc, cover.height * sc);
      g.restore();
    }
    g.strokeStyle = f.S.alpha(f.S.color('light'), 0.25);
    g.lineWidth = 2;
    g.strokeRect(x, y, size, size);
    g.restore();
    f.tag(o.tagName || 'sleeve', [x, y, size, size]);
  }

  MV.mode('vinyl', {
    surface: '2d',
    description: '黑胶/专辑旋转 MV 原语工具箱（唱片/唱针/封套/氛围底/沟槽高光）',
    params: { rpm: 33.3, size: 0.34, title: '' },
    kit: { ambientBg, record, label, tonearm, sleeve, grooveShine },
    preset(g, f) {
      const { ambientBg, record, tonearm, sleeve } = MV.kit.vinyl;
      const portrait = f.H > f.W;
      const r = Math.min(f.W, f.H) * (f.opts.size ?? 0.34);
      const cx = portrait ? f.W * 0.5 : f.W * 0.54;
      const cy = portrait ? f.H * 0.42 : f.H * 0.5;
      ambientBg(g, f);
      if (!portrait) sleeve(g, f, cx - r * 1.68, cy - r * 0.95, r * 1.9);
      record(g, f, cx, cy, r, { rpm: f.opts.rpm, title: f.opts.title || PROJECT.title });
      tonearm(g, f, cx + r * 0.92, cy - r * 0.85, r * 1.15, 0.38);
    },
  });
})();
