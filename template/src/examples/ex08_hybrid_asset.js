// src/examples/ex08_hybrid_asset.js — V3 示例：人景分离 + 8 帧左右交替跑步 + 非均匀时间表 f.pose(keys+tailLoop) + 纯代码兜底
// 核心底线：1) 渲染时永不调用 ComfyUI；2) 背景底图严禁画入表演人物；3) 角色走 f.pose() 零果冻 warp，且每项必带 fallback。
(() => {
  shots([
    // 镜 1：非均匀叙事表演 + 尾段海风微循环（once+idle），无果冻 warp，固定画布锚点防跳动
    {
      id: 'ex08_narrative_pose',
      at: 0,
      dur: 6,
      style: 'warm-paper',
      layers: [
        {
          surface: 'brush',
          draw(g, f) {
            skyWash(f, null, { seed: 8 });
            boilSeed('ex08-ground');
            paint(bandPts(f.H * 0.78, f.H * 0.03, 21), { fill: f.S.color('main', 1), fillOp: 150, bleed: 0.18, ink: null });
          },
        },
        {
          surface: '2d',
          draw(g, f) {
            // 1. 纯净空景底图（role:'bg'，绝不包含表演人物；无素材时由底层水彩自然兜底）
            f.asset('bg_empty_rooftop', {
              role: 'bg', x: f.W * 0.5, y: f.H * 0.5, anchor: 'center',
              scale: lerp(1.02, 1.06, ease(f.k)), edge: 'none',
            });

            // 2. 非均匀节奏 6 帧叙事表演 + 尾段 2 帧风动微循环（完全替代手写 if/else 与 2 帧眨眼！）
            const hx = lerp(f.W * 0.44, f.W * 0.48, ease(f.k));
            f.pose('hero_turn', f.lt, {
              role: 'actor',
              keys: [[0, 'f1'], [0.9, 'f2'], [1.6, 'f3'], [2.3, 'f4']],
              tailLoop: { at: 3.2, seq: ['f5', 'f6'], fps: 2.4, mode: 'loop' },
              x: hx, y: f.H * 0.98,
              scale: 0.95,
              anchor: [0.5, 0.99],
              edge: 'watercolor',
              lightWrap: 0.75,
              depth: 0.08,
              warp: false,
              fallback(ctx, fr) {
                const u = Math.min(fr.W, fr.H) * 0.035;
                const R = rig({ id: 'hero_idle_fb', unit: u, proportions: 'adult' });
                const G = gait(fr.t, { kind: 'walk', dir: 1, cadence: 1.2, stride: 0.35 });
                drawFigure(ctx, fr, R.solve(hx, fr.H * 0.86, G), { color: fr.S.color('ink'), coat: true });
              },
            });
          },
        },
      ],
      out: { type: 'spread', at: [0.5, 0.7], dur: 0.9 },   // V4：绘画 MV 禁用程序噪声 matte
    },

    // 镜 2：8 帧完整左右交替跑步循环（10fps 硬切 + anchor:'head' 保留真实腾空 + warp:false）
    {
      id: 'ex08_run8_loop',
      at: 6,
      dur: 6,
      style: 'warm-paper',
      layers: [
        {
          surface: 'brush',
          draw(g, f) {
            skyWash(f, null, { seed: 18 });
            boilSeed('ex08-shore');
            paint(bandPts(f.H * 0.74, f.H * 0.025, 31), { fill: f.S.color('main', 0), fillOp: 165, bleed: 0.2, ink: null });
          },
        },
        {
          surface: '2d',
          draw(g, f) {
            f.asset('bg_empty_shore', {
              role: 'bg', x: f.W * 0.5, y: f.H * 0.5, anchor: 'center',
              scale: lerp(1.04, 1.09, ease(f.k)), edge: 'none',
            });

            const u = Math.min(f.W, f.H) * 0.03;
            const px = lerp(f.W * 0.18, f.W * 0.82, motion(f.lt, [[0, 0], [3, 0.52], [6, 1]]));
            const gRun = gait(f.t, { kind: 'run', dir: 1, cadence: 2.5 });
            const groundY = f.H * 0.84;
            const runSc = 0.6;

            f.pose('hero_run', f.t, {
              role: 'actor',
              fps: 10,
              mode: 'loop',
              sequence: ['contact_r', 'down_r', 'pass_r', 'up_r', 'contact_l', 'down_l', 'pass_l', 'up_l'],
              x: px,
              y: groundY - runSc * 800 * 0.745 + gRun.pelvisY * u * 0.45,
              scale: runSc,
              anchor: 'head',
              edge: 'watercolor',
              shadow: false,
              lightWrap: 0.75,
              depth: 0.08,
              warp: false,
              fallback(ctx, fr) {
                const R = rig({ id: 'hero_run_fb', unit: u, proportions: 'adult' });
                drawFigure(ctx, fr, R.solve(px, groundY, gRun), { color: fr.S.color('ink'), coat: true });
              },
            });
          },
        },
      ],
    },
  ]);
})();
