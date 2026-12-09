// src/examples/ex07_run_cycle.js — V2 示例：纯代码自然双人牵手奔跑（两段 IK + 骨盆起伏 + 发尾延迟跟随 + 无折角光轨）
// 核心底线：1) 输出仅由 t 决定；2) 禁止拼接多段 arcPt，一条平滑飞行用 path() + motion() + trail()。
(() => {
  const flightPath = path([
    [160, 420], [560, 250], [980, 470], [1420, 290], [1780, 380],
  ], { kind: 'centripetal' });

  shots([
    {
      id: 'ex07_run',
      at: 0,
      dur: 6,
      style: 'warm-paper',
      layers: [
        {
          surface: 'brush',
          draw(g, f) {
            skyWash(f, null, { seed: 7 });
            // 有机海面与海岸色带（用 bandPts 替代 rectPts，绝不出现水平直边）
            boilSeed('ex07-coast');
            paint(bandPts(f.H * 0.78, f.H * 0.025, 19), {
              fill: f.S.color('main', 1), fillOp: 165, bleed: 0.16, tex: 0.5, border: 0.1, ink: null,
            });
          },
        },
        {
          surface: '2d',
          draw(g, f) {
            // 1. 丝滑弧长轨迹 + 连续速度曲线（中间关键帧 0.52 绝不停顿）+ 渐细柔光拖尾
            const sOf = (tt) => motion(tt, [[0.3, 0], [3.0, 0.52], [5.7, 1]], { ends: 'ease' });
            trail(g, f, flightPath, sOf, { secs: 0.75, w0: 14, w1: 0.5, glow: 0.9, wobble: 5 });
            const orb = flightPath.at(sOf(f.t));
            f.tag('orb', [orb[0] - 24, orb[1] - 24, 48, 48]);

            // 2. 双人牵手奔跑（大人步频 2.4 / 小孩步频 3.1，相位与步幅错开，杜绝木偶剪刀腿）
            const uAdult = Math.min(f.W, f.H) * 0.028;
            const uChild = Math.min(f.W, f.H) * 0.022;
            const adultRig = rig({ id: 'adult', unit: uAdult, proportions: 'adult' });
            const childRig = rig({ id: 'child', unit: uChild, proportions: 'child' });
            const groundY = f.H * 0.80;

            const baseX = (tt) => lerp(f.W * 0.18, f.W * 0.78, motion(tt, [[0, 0], [3, 0.52], [6, 1]]));
            const curX = baseX(f.t);
            const gAdult = gait(f.t, { kind: 'run', dir: 1, speed: 1.0, cadence: 2.35, stride: 1.08, phase: 0 });
            const gChild = gait(f.t, { kind: 'run', dir: 1, speed: 1.05, cadence: 3.05, stride: 0.92, phase: 0.37 });

            // 共享牵手点（带微幅自然晃动，由双臂 IK 自动弯曲肘部，绝不拉直）
            const claspPt = [curX - uAdult * 2.15, groundY - uAdult * 4.5 + Math.sin(f.t * 11) * 5];
            const jAdult = adultRig.solve(curX, groundY, gAdult, { handLTarget: claspPt });
            const jChild = childRig.solve(curX - uAdult * 4.2, groundY, gChild, { handRTarget: claspPt });

            drawFigure(g, f, jChild, {
              color: f.S.color('light'),
              glow: 1.2,
              hairAnchor: (tt) => childRig.solve(baseX(tt) - uAdult * 4.2, groundY, gait(tt, { kind: 'run', dir: 1, cadence: 3.05, stride: 0.92, phase: 0.37 })).head,
            });
            drawFigure(g, f, jAdult, {
              color: f.S.color('light'),
              coat: true,
              glow: 1.3,
              hairAnchor: (tt) => adultRig.solve(baseX(tt), groundY, gait(tt, { kind: 'run', dir: 1, cadence: 2.35, stride: 1.08, phase: 0 })).head,
            });
          },
        },
      ],
    },
  ]);
})();
