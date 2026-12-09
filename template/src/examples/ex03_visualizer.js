// src/examples/ex03_visualizer.js — 单模式示例：音频可视化（分频分工，拒绝彩虹频谱柱）
// 核心底线：1) 输出仅由 t 决定；2) 每层只听一个声部（bass->波形, kick->光环扩张, treble->微粒）。
(() => {
  shots([
    {
      id: 'viz_pulse',
      at: 0,
      dur: 6,
      style: 'dark-neon',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const { ring, wave, dotsField } = MV.kit.visualizer;
            // 背景随长窗能量缓慢呼吸（不可逆：随时间逐渐展开双环层次）
            const e = f.A.energy(f.t);
            const bgGr = g.createRadialGradient(f.W * 0.5, f.H * 0.5, 20, f.W * 0.5, f.H * 0.5, Math.max(f.W, f.H) * 0.7);
            bgGr.addColorStop(0, f.S.mix(f.S.color('ground'), f.S.color('main', 0), 0.18 + e * 0.22));
            bgGr.addColorStop(1, f.S.color('ground'));
            g.fillStyle = bgGr;
            g.fillRect(0, 0, f.W, f.H);

            // 高频驱动稀疏光尘
            dotsField(g, f, { count: 32, reactTo: 'treble', speed: 0.03 });

            // 不可逆展开：0..2.5s 只有细波形，2.5s 起核心环形频谱扩张浮现
            const ringReveal = easeOut(seg(f.lt, 1.8, 3.0));
            const baseR = Math.min(f.W, f.H) * 0.22 * (0.5 + 0.5 * ringReveal);
            if (ringReveal > 0.02) {
              g.save();
              g.globalAlpha = ringReveal;
              ring(g, f, f.W * 0.5, f.H * 0.46, baseR, {
                style: 'ribbon',
                count: 56,
                amp: baseR * (0.28 + f.A.env('kick', f.t) * 0.42),
              });
              g.restore();
            }

            // 低频驱动底部丝带波形
            wave(g, f, f.W * 0.1, f.H * 0.78, f.W * 0.8, f.H * 0.085, { color: f.S.color('accent', 0) });
          },
        },
      ],
    },
  ]);
})();
