// src/examples/ex01_watercolor.js — 单模式示例：手绘水彩动画
// 核心底线：1) 输出仅由 t 决定（禁 Math.random/跨帧状态）；2) surface:'brush' 层必须连续位于镜头最底层。
(() => {
  shots([
    {
      id: 'wc_star',
      at: 0,
      dur: 6,
      style: 'warm-paper',
      layers: [
        {
          surface: 'brush',
          draw(g, f) {
            const { washBg, hill, sprite, paint: wPaint, glow: wGlow } = MV.kit.watercolor;
            const u = Math.min(f.W, f.H) * 0.028;
            // 镜头微推，避免死静止
            f.cam.beginP5(f.W * 0.5, f.H * 0.5, lerp(1.0, 1.08, ease(f.k)), 0);
            washBg(f, { seed: 'ex1-bg' });
            hill(f, 0.78, 0.06, f.S.color('main', 1), 'ex1-hill-far', { phase: 0.2 });
            hill(f, 0.86, 0.04, f.S.color('main', 2), 'ex1-hill-near', { phase: 1.9 });

            // 不可逆事件：流星从右上方划落 -> 落在草坡上发光 -> 主角抬头惊奇并跳起接住
            const fallK = easeIn(seg(f.lt, 0.4, 2.1));
            const starPos = arcPt([f.W * 0.85, f.H * 0.14], [f.W * 0.64, f.H * 0.76], -f.H * 0.08, fallK);
            const landed = f.lt >= 2.1;
            const starR = u * (landed ? 1.5 + 0.25 * Math.sin((f.lt - 2.1) * 5) : 1.1);
            wGlow(starPos[0], starPos[1], starR * 4.2, f, { col: f.S.color('accent', 0), a: landed ? 0.9 : 0.65 });
            boilSeed('ex1-star');
            wPaint(starPts(starPos[0], starPos[1], starR, 0.44, 5, f.lt * 1.4), f, { wash: f.S.color('accent', 0), ink: f.S.color('ink'), sw: 1.1 });

            // 主角从平静 -> 看见流星惊奇 -> 开心跳起
            const mood = f.lt < 1.8 ? 'calm' : f.lt < 2.8 ? 'surprised' : 'happy';
            const hop = jump(f.lt, 2.9, 3.6, 2.6);
            const walkX = lerp(f.W * 0.34, f.W * 0.48, ease(seg(f.lt, 2.5, 4.2)));
            sprite(walkX, f.H * 0.81, u, f, {
              boilKey: 'traveler',
              mood,
              lookX: f.lt > 1.3 ? 0.8 : 0,
              dy: hop.dy,
              sq: hop.sq + take(f.lt, 2.1, 0.8).sq,
              walk: seg(f.lt, 2.5, 4.2) * 3.5,
              aR: f.lt > 2.8 ? 1.2 : 0.2,
            });
            f.cam.endP5();
          },
        },
      ],
    },
  ]);
})();
