// src/scenes/demo.js — 默认示范场景（复制自 examples/ex06_hybrid.js，验证全管线与 5 大模式）
// 核心底线：1) 输出仅由 t 决定；2) surface:'brush' 层必须连续位于镜头最底层。
(() => {
  MV_LYRICS.setLines([
    { start: 0.4, end: 4.0, text: '手绘的纸页在风里轻轻翻动' },
    { start: 4.0, end: 8.0, text: '黑胶转出整片夜色的回声' },
    { start: 8.0, end: 11.6, text: '在下一拍彻底点亮星空' },
  ]);

  shots([
    {
      id: 's01_watercolor',
      at: 0,
      dur: 4.0,
      style: 'warm-paper',
      layers: [
        {
          surface: 'brush',
          draw(g, f) {
            const { washBg, hill, sprite, glow: wGlow } = MV.kit.watercolor;
            const u = Math.min(f.W, f.H) * 0.028;
            f.cam.beginP5(f.W * 0.5, f.H * 0.5, lerp(1.0, 1.07, ease(f.k)), 0);
            washBg(f, { seed: 'd-s1-bg' });
            hill(f, 0.78, 0.06, f.S.color('main', 1), 'd-s1-hill');
            const sunY = lerp(f.H * 0.72, f.H * 0.34, easeOut(f.k));
            wGlow(f.W * 0.66, sunY, u * 7, f, { col: f.S.color('accent', 0), a: 0.75 });
            boilSeed('d-s1-orb');
            MV.kit.watercolor.paint(ellPts(f.W * 0.66, sunY, u * 1.9, u * 1.9, 24), f, { wash: f.S.color('accent', 0), sw: 1.1 });

            const hop = jump(f.lt, 2.0, 2.65, 2.4);
            sprite(lerp(f.W * 0.32, f.W * 0.42, ease(f.k)), f.H * 0.80, u, f, {
              boilKey: 'hero',
              mood: f.lt > 1.8 ? 'happy' : 'calm',
              lookX: 0.7,
              dy: hop.dy,
              sq: hop.sq,
              walk: f.k * 2.5,
            });
            f.cam.endP5();
          },
        },
        {
          surface: '2d',
          draw(g, f) {
            MV.kit.visualizer.dotsField(g, f, { count: 18, reactTo: 'treble', speed: 0.025 });
          },
          opacity: 0.75,
        },
      ],
      out: { type: 'maskWipe', dur: 0.45, mask: 'brushStroke' },
    },
    {
      id: 's02_vinyl_viz',
      at: 4.0,
      dur: 4.0,
      style: 'dark-neon',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const { ambientBg, record, tonearm } = MV.kit.vinyl;
            const { ring, wave } = MV.kit.visualizer;
            const r = Math.min(f.W, f.H) * 0.27;
            const cx = f.W * 0.5, cy = f.H * 0.45;
            ambientBg(g, f);
            const scaleIn = lerp(0.55, 1.0, backOut(seg(f.lt, 0, 0.75)));
            ring(g, f, cx, cy, r * scaleIn * 1.06, { style: 'bars', count: 44, amp: r * 0.28 * easeOut(seg(f.lt, 0.2, 1.2)) });
            record(g, f, cx, cy, r * scaleIn, { rpm: 33.3, title: 'SIDE A' });
            tonearm(g, f, cx + r * 0.96, cy - r * 0.82, r * 1.12, lerp(0.08, 0.39, ease(seg(f.lt, 0.5, 1.4))));
            wave(g, f, f.W * 0.14, f.H * 0.78, f.W * 0.72, f.H * 0.05);
          },
        },
      ],
      out: { type: 'iris', dur: 0.45 },
    },
    {
      id: 's03_kinetic_ink',
      at: 8.0,
      dur: 4.0,
      style: 'ink-wash',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const { slam, split, roughBox } = MV.kit.kinetic_type;
            const r = Math.min(f.W, f.H) * lerp(0.06, 0.13, easeOut(seg(f.lt, 0.2, 1.4)));
            g.fillStyle = f.S.alpha(f.S.color('accent', 0), 0.18);
            g.beginPath(); g.arc(f.W * 0.5, f.H * 0.45, r, 0, TAU); g.fill();
            if (f.lt < 2.0) {
              roughBox(g, f, f.W * 0.22, f.H * 0.33, f.W * 0.56, f.H * 0.24, { seed: 'd-s3-box' });
              slam(g, f, '点亮星空', f.W * 0.5, f.H * 0.45, { at: 0.12 });
            } else {
              split(g, f, 'MV STUDIO', f.W * 0.5, f.H * 0.45, { at: 2.15 });
            }
          },
        },
      ],
    },
  ]);

  tracks([
    { from: 0, to: 'end', finish: 'auto' },
    {
      from: 0.3,
      to: 11.8,
      mode: 'lyrics',
      draw(g, f) {
        const line = f.L.active(f.t);
        if (!line) return;
        MV.kit.lyrics.karaokeFill(g, f, line.text, f.W * 0.5, f.H * 0.90, f.L.charProgress(line, f.t));
      },
    },
  ]);
})();
