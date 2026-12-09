// src/examples/ex05_kinetic_type.js — 单模式示例：纯文字动态排版 MV
// 核心底线：1) 输出仅由 t 决定；2) 强对比构图 + 节拍撞击，绝不居中匀速淡入。
(() => {
  shots([
    {
      id: 'kt_open',
      at: 0,
      dur: 3,
      style: 'warm-paper',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const { slam, marquee, roughBox } = MV.kit.kinetic_type;
            marquee(g, f, 'BREAK THE GRID', f.H * 0.16, 180);
            marquee(g, f, 'NO TEMPLATES', f.H * 0.84, -150);

            const boxK = easeOut(seg(f.lt, 0.35, 0.85));
            const bw = f.W * 0.56 * boxK;
            if (bw > 20) roughBox(g, f, f.W * 0.5 - bw / 2, f.H * 0.38, bw, f.H * 0.24, { seed: 'ex5-box' });

            slam(g, f, '打破常规', f.W * 0.5, f.H * 0.5, { at: 0.15, rot: -0.03 });
          },
        },
      ],
      out: { type: 'flashCut', dur: 0.28 },
    },
    {
      id: 'kt_split',
      at: 3,
      dur: 3,
      style: 'dark-neon',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const { split, pathText } = MV.kit.kinetic_type;
            split(g, f, '全速坠落', f.W * 0.5, f.H * 0.48, { at: 0.35 });
            pathText(g, f, '— LET THE BEAT HIT —', u => [
              lerp(f.W * 0.16, f.W * 0.84, u),
              f.H * 0.74 + Math.sin(u * Math.PI * 2 + f.t * 4) * (f.H * 0.03),
              0,
            ], { size: Math.round(Math.min(f.W, f.H) * 0.038), color: f.S.color('accent', 0) });
          },
        },
      ],
    },
  ]);
})();
