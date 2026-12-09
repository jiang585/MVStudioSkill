// ⚠ V4：本示例中的 matte(程序噪声)/match/代码 carrier occlude 只适用于 visual:'graphic' 的纯代码工程；绘画 MV 请参考 ex10_painted_v4.js
// src/examples/ex09_transitions.js — V2 示例：五类电影级创意转场演示（occlude / matte-wave / match / bloom / carry）
// 核心底线：1) 输出仅由 t 决定；2) 除特殊理由外，全片 dissolve 不超过总转场数的 1/3。
(() => {
  shots([
    // Shot 1 -> 2：海浪有机遮罩推走上一画面（matte: 'wave' + 边缘颜料沉积 + 12fps 沸腾）
    {
      id: 't01_sunset',
      at: 0,
      dur: 3.0,
      style: 'warm-paper',
      layers: [
        {
          surface: 'brush',
          draw(g, f) {
            skyWash(f, null, { seed: 3 });
            const r = Math.min(f.W, f.H) * 0.12;
            const sy = lerp(f.H * 0.38, f.H * 0.62, ease(f.k));
            f.anchor('orb', f.W * 0.5, sy, r);
            glow(f.W * 0.5, sy, r * 3.2, f.S.color('accent', 0), 0.75);
            boilSeed('t01-sun');
            paint(ellPts(f.W * 0.5, sy, r, r, 28), { wash: f.S.color('accent', 0), ink: null });
          },
        },
      ],
      out: { type: 'matte', mask: 'wave', dur: 0.85, edge: { feather: 26, pigment: 0.6, boil: true } },
    },

    // Shot 2 -> 3：形态匹配剪辑（日落圆锚点 -> 黑胶圆锚点对齐 match）
    {
      id: 't02_sea_orb',
      at: 3.0,
      dur: 3.0,
      style: 'dark-neon',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const { ambientBg, record } = MV.kit.vinyl;
            const r = Math.min(f.W, f.H) * 0.24;
            ambientBg(g, f);
            f.anchor('disc', f.W * 0.5, f.H * 0.5, r);
            record(g, f, f.W * 0.5, f.H * 0.5, r, { rpm: 33.3, title: 'WAVE' });
          },
        },
      ],
      out: { type: 'match', from: 'disc', to: 'moon', dur: 0.7 },
    },

    // Shot 3 -> 4：前景大云团/墨影完全遮挡镜头后切镜（occlude）
    {
      id: 't03_moon',
      at: 6.0,
      dur: 3.0,
      style: 'ink-wash',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const r = Math.min(f.W, f.H) * 0.16;
            const mx = lerp(f.W * 0.5, f.W * 0.65, ease(f.k));
            f.anchor('moon', mx, f.H * 0.44, r);
            f.anchor('light_src', mx, f.H * 0.44, r);
            g.fillStyle = f.S.alpha(f.S.color('accent', 0), 0.22);
            g.beginPath(); g.arc(mx, f.H * 0.44, r, 0, TAU); g.fill();
            MV.kit.kinetic_type.slam(g, f, '潮汐推镜', f.W * 0.36, f.H * 0.56, { at: 0.2 });
          },
        },
      ],
      out: {
        type: 'occlude',
        dur: 0.85,
        carrier(g, f, p) {
          // 巨大水墨浪影从右向左掠过整个画幅，在中点覆盖率 >= 98%
          const cx = lerp(f.W * 1.65, -f.W * 0.65, ease(p));
          g.fillStyle = f.S.color('ink');
          g.beginPath();
          g.ellipse(cx, f.H * 0.5, f.W * 0.92, f.H * 0.95, 0.08, 0, TAU);
          g.fill();
        },
      },
    },

    // Shot 4：光源绽放 bloom 收尾呼应
    {
      id: 't04_bloom_end',
      at: 9.0,
      dur: 3.0,
      style: 'warm-paper',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            MV.kit.kinetic_type.split(g, f, 'MV STUDIO V2', f.W * 0.5, f.H * 0.5, { at: 0.4 });
          },
        },
      ],
    },
  ]);
})();
