// src/modes/watercolor.js — 手绘水彩/水粉模式（surface: 'brush'）
// 约定：brush 层必须连续位于镜头最底层，画在不透明 ground 上；dark ground 自动切高不透明度水粉 + glow。
(() => {
  function stylePaintOpts(f, o = {}) {
    const dark = f.S.isDark();
    const bleed = o.bleed ?? (0.06 + f.S.get('fill.bleed', 0.4) * 0.28);
    const tex = o.tex ?? (0.2 + f.S.get('fill.texture', 0.45) * 0.6);
    const sw = o.sw ?? (0.5 + f.S.get('edge.line.weight', 0.5) * 1.4);
    const out = { ...o, bleed, tex, sw };
    // 实测铁律：深色底上 translucent fill 会被吞没，自动改用不透明 wash
    if (dark && out.fill && !out.wash && !out.forceFill) {
      out.wash = out.fill;
      out.washOp = out.washOp ?? Math.min(255, (out.fillOp ?? 200) + 45);
      delete out.fill;
    }
    if (out.ink === undefined) {
      const pres = f.S.get('edge.line.presence', 0.75);
      out.ink = pres < 0.15 ? null : f.S.color('ink');
    }
    return out;
  }

  function washBg(f, o = {}) {
    const W = f.W, H = f.H;
    const cTop = o.top || f.S.color('ground');
    const cMid = o.mid || f.S.mix(cTop, f.S.color('main', 0), f.S.isDark() ? 0.25 : 0.16);
    boilSeed(o.seed || 'wc-bg');
    if (f.S.isDark()) {
      paint(rectPts(-40, -40, W + 80, H * 0.58), { wash: cMid, washOp: 165, ink: null });
      const gCol = o.glow || f.S.color('accent', 0);
      glow(W * (o.gx ?? 0.5), H * (o.gy ?? 0.38), Math.min(W, H) * 0.55, gCol, f.S.get('light.glow', 0.65) * 0.65);
    } else {
      paint(ellPts(W * 0.5, H * 0.25, W * 0.72, H * 0.48, 28, 12), {
        fill: cMid, fillOp: 110, bleed: 0.25, tex: 0.55, border: 0.2, ink: null,
      });
    }
  }

  function hill(f, yRatio = 0.76, ampRatio = 0.08, col = null, seedKey = 'wc-hill', o = {}) {
    boilSeed(seedKey);
    const W = f.W, H = f.H, y0 = H * yRatio, amp = H * ampRatio;
    const pts = [[-40, H + 40]];
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const x = lerp(-40, W + 40, u);
      const y = y0 + Math.sin(u * Math.PI * (o.freq || 2.1) + (o.phase || 0.7)) * amp + (hash(i * 19 + (o.seedNum || 3)) - 0.5) * amp * 0.35;
      pts.push([x, y]);
    }
    pts.push([W + 40, H + 40]);
    const c = col || f.S.color('main', 1);
    paint(pts, stylePaintOpts(f, {
      wash: f.S.isDark() ? c : undefined,
      washOp: f.S.isDark() ? 235 : undefined,
      fill: f.S.isDark() ? undefined : c,
      fillOp: o.fillOp ?? 175,
      ink: o.ink ?? null,
    }));
  }

  // 可换色轻量手绘圆润角色（团子/小旅人，自动上报 f.tag）
  function sprite(x, y, u, f, o = {}) {
    const id = o.boilKey || 'sprite';
    const mood = o.mood || 'happy';
    const sq = o.sq || 0;
    const dy = (o.dy || 0) * u;
    const rot = o.rot || 0;
    const flip = o.flip ? -1 : 1;
    const bodyCol = o.col || f.S.color('main', 0);
    const inkCol = o.ink || f.S.color('ink');
    const sw = clamp(u / 16, 0.5, 2.2);
    const rx = u * 3.6, ry = u * 3.1;

    boilSeed(`${id}:shadow`);
    if (!o.noShadow) {
      paint(ellPts(x, y + u * 0.12, rx * 0.95, u * 0.7, 20), {
        wash: inkCol, washOp: f.S.isDark() ? 80 : 55, ink: null,
      });
    }

    push();
    translate(x, y + dy);
    if (rot) rotate(rot);
    scale(flip * (1 + sq * 0.55), 1 - sq);

    // 脚
    boilSeed(`${id}:legs`);
    const walk = o.walk || 0;
    const l1 = Math.sin(walk * TAU) * u * 0.55;
    const l2 = -l1;
    paint(ellPts(-u * 1.25, -u * 0.55 + Math.min(0, l1), u * 0.75, u * 0.55, 14), { wash: f.S.mix(bodyCol, inkCol, 0.25), ink: inkCol, sw: sw * 0.9 });
    paint(ellPts(u * 1.25, -u * 0.55 + Math.min(0, l2), u * 0.75, u * 0.55, 14), { wash: f.S.mix(bodyCol, inkCol, 0.25), ink: inkCol, sw: sw * 0.9 });

    // 身体
    boilSeed(`${id}:body`);
    paint(ellPts(0, -ry - u * 0.45, rx, ry, 26, u * 0.08), { wash: bodyCol, washOp: 255, ink: inkCol, sw });

    // 手臂
    boilSeed(`${id}:arms`);
    const aL = o.aL ?? (0.25 + Math.sin(f.t * 3.2) * 0.12);
    const aR = o.aR ?? (0.25 - Math.sin(f.t * 3.2 + 0.6) * 0.12);
    inkLine([[-rx * 0.85, -ry - u * 0.2], [-rx * 1.35, -ry - u * 0.2 - Math.sin(aL) * u * 1.5]], sw * 1.25, inkCol);
    inkLine([[rx * 0.85, -ry - u * 0.2], [rx * 1.35, -ry - u * 0.2 - Math.sin(aR) * u * 1.5]], sw * 1.25, inkCol);

    // 表情
    boilSeed(`${id}:face`);
    const ey = -ry - u * 0.9;
    const lx = (o.lookX || 0) * u * 0.45, ly = (o.lookY || 0) * u * 0.3;
    const blink = hash(Math.floor(f.t * 2.2) + 7) > 0.93;
    if (mood === 'happy' || blink) {
      inkLine([[-u * 1.45 + lx, ey + ly], [-u * 1.05 + lx, ey - u * 0.3 + ly], [-u * 0.65 + lx, ey + ly]], sw * 1.1, inkCol);
      inkLine([[u * 0.65 + lx, ey + ly], [u * 1.05 + lx, ey - u * 0.3 + ly], [u * 1.45 + lx, ey + ly]], sw * 1.1, inkCol);
    } else if (mood === 'surprised') {
      paint(ellPts(-u * 1.05 + lx, ey + ly, u * 0.42, u * 0.55, 14), { wash: f.S.color('light'), ink: inkCol, sw });
      paint(ellPts(u * 1.05 + lx, ey + ly, u * 0.42, u * 0.55, 14), { wash: f.S.color('light'), ink: inkCol, sw });
    } else {
      paint(ellPts(-u * 1.05 + lx, ey + ly, u * 0.28, u * 0.48, 12), { wash: inkCol, ink: null });
      paint(ellPts(u * 1.05 + lx, ey + ly, u * 0.28, u * 0.48, 12), { wash: inkCol, ink: null });
    }
    // 腮红与嘴
    if (mood === 'happy' || mood === 'excited') {
      paint(ellPts(-u * 2.0, ey + u * 0.85, u * 0.55, u * 0.32, 12), { wash: f.S.color('accent', 1), washOp: 120, ink: null });
      paint(ellPts(u * 2.0, ey + u * 0.85, u * 0.55, u * 0.32, 12), { wash: f.S.color('accent', 1), washOp: 120, ink: null });
      inkLine([[-u * 0.6, ey + u * 1.05], [0, ey + u * 1.45], [u * 0.6, ey + u * 1.05]], sw, inkCol);
    } else if (mood === 'sad') {
      inkLine([[-u * 0.55, ey + u * 1.35], [0, ey + u * 1.05], [u * 0.55, ey + u * 1.35]], sw, inkCol);
    } else if (mood === 'surprised') {
      paint(ellPts(0, ey + u * 1.25, u * 0.42, u * 0.5, 12), { wash: inkCol, ink: null });
    }

    pop();
    const [sx, sy] = f.cam.toScreen(x - rx, y + dy - ry * 2.1);
    f.tag(o.tagName || id, [sx, sy, rx * 2 * f.cam.zoom, ry * 2.2 * f.cam.zoom]);
  }

  // 2D 层可用的 Rough.js 确定性手绘封装（seed 锁定到 BOILN）
  function rough(ctx2d, f, seedKey = 'rough') {
    if (typeof window.rough === 'undefined') throw new Error('vendor/rough.js 未加载');
    const rc = window.rough.canvas(ctx2d.canvas);
    let h = 2166136261;
    const s = `${seedKey}|${Math.floor(f.t * f.S.get('motion.boilFps', 12))}`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    const baseSeed = (h >>> 0) % 2147483647 || 1;
    return {
      seed: baseSeed,
      raw: rc,
      opts(extra = {}) {
        return {
          seed: baseSeed,
          roughness: 0.8 + f.S.get('edge.line.wobble', 0.45) * 1.8,
          stroke: f.S.color('ink'),
          strokeWidth: 1.5 + f.S.get('edge.line.weight', 0.5) * 2.5,
          ...extra,
        };
      },
    };
  }

  MV.mode('watercolor', {
    surface: 'brush',
    description: '手绘水彩/水粉动画原语工具箱（支持亮/暗底自适应与轻量手绘角色）',
    params: { mood: 'happy' },
    kit: {
      paint: (pts, f, o) => paint(pts, stylePaintOpts(f, o)),
      stroke: (pts, f, o = {}) => inkLine(pts, o.sw ?? 1.2, o.col || f.S.color('ink'), o.br || 'ink', o.curv ?? 0.5),
      glow: (x, y, r, f, o = {}) => glow(x, y, r, o.col || f.S.color('accent', 0), o.a ?? f.S.get('light.glow', 0.6)),
      washBg,
      hill,
      sprite,
      rough,
    },
    preset(g, f) {
      const { washBg, hill, sprite } = MV.kit.watercolor;
      const u = Math.min(f.W, f.H) * 0.028;
      washBg(f, { seed: 'preset-bg' });
      hill(f, 0.77, 0.06, f.S.color('main', 1), 'preset-hill');
      const hop = jump(f.lt, 1.0, 1.65, 2.5);
      sprite(f.W * 0.5, f.H * 0.78, u, f, {
        mood: f.opts.mood || 'happy',
        dy: hop.dy,
        sq: hop.sq + f.A.env('kick', f.t) * 0.08,
        aR: 0.4 + f.A.env('kick', f.t) * 0.9,
      });
    },
  });
})();
