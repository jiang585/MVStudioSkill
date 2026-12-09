// src/examples/ex02_vinyl.js — 单模式示例：黑胶/专辑旋转 MV
// 核心底线：1) 输出仅由 t 决定；2) 用 kit 自由编排，避免直接套用 preset 模板。
(() => {
  shots([
    {
      id: 'vinyl_drop',
      at: 0,
      dur: 6,
      style: 'dark-neon',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const { ambientBg, sleeve, record, tonearm } = MV.kit.vinyl;
            const { ring } = MV.kit.visualizer;
            const portrait = f.H > f.W;
            const r = Math.min(f.W, f.H) * (portrait ? 0.31 : 0.33);

            ambientBg(g, f);
            // 不可逆变化：唱片从封套里缓缓滑出，唱针在第 1.6 秒稳稳落盘，光环随鼓点亮起
            const slide = easeOut(seg(f.lt, 0.2, 1.5));
            const baseCx = portrait ? f.W * 0.5 : f.W * 0.55;
            const baseCy = portrait ? f.H * 0.44 : f.H * 0.5;
            const discX = lerp(baseCx - r * 0.85, baseCx, slide);

            // 分频：只让 kick 驱动外圈淡淡脉冲光环
            const kick = f.A.env('kick', f.t);
            ring(g, f, discX, baseCy, r * 1.04, {
              style: 'dots',
              count: 40,
              amp: r * (0.08 + kick * 0.14),
              rot: -f.t * 0.15,
            });

            if (!portrait) sleeve(g, f, baseCx - r * 1.72, baseCy - r * 0.94, r * 1.88);
            record(g, f, discX, baseCy, r, { rpm: 33.3, title: PROJECT.title || 'SIDE A' });

            // 唱针从停泊位旋转落到唱片上
            const armAngle = lerp(0.06, 0.40, ease(seg(f.lt, 1.3, 2.2)));
            tonearm(g, f, discX + r * 0.94, baseCy - r * 0.86, r * 1.16, armAngle);
          },
        },
      ],
    },
  ]);
})();
