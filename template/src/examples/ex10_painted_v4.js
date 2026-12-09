// src/examples/ex10_painted_v4.js — V4 绘画 MV 标准示例
// 1) 画面 100% ComfyUI 位图：底图（bg-plate/bg-evolve）、角色多帧、前景遮挡（fg-occluder）、粒子贴图（fx-sprite）、扩散墨迹（matte-mask）
// 2) 角色 ground:true 落地 + 接触阴影；3) 情绪中心 f.spread 扩散；4) 素材载体 occlude 转场；5) 文字只来自 tracks 歌词轨
// 对应素材生成：
//   node tools/comfy_asset.mjs gen  --id=bg_hill_night --kind=bg-sky --ground-y=0.84 --prompt-file=p/hill_night.md
//   node tools/comfy_asset.mjs edit --id=bg_hill_dawn  --kind=bg-evolve --ground-y=0.84 --ref=assets/gen/bg_hill_night/pick.png --ref=@style --prompt-file=p/hill_dawn.md
//   node tools/comfy_asset.mjs action --char=pair --action=hug --ref=assets/gen/pair_sheet/pick.png
//   node tools/comfy_asset.mjs gen  --id=mask_ink_bleed --kind=matte-mask --prompt-file=p/ink.md
//   node tools/comfy_asset.mjs gen  --id=fx_petal_a --kind=fx-sprite --prompt-file=p/petal.md   （b/c 同理，再 matte）
//   node tools/comfy_asset.mjs gen  --id=fg_ginkgo_sweep --kind=fg-occluder --prompt-file=p/ginkgo.md && node tools/comfy_asset.mjs matte --id=fg_ginkgo_sweep
(() => {
  shots([
    // 镜 1（medium）：夜色山丘上两人相拥，晨光从相拥处向外有机洇开（图 5 范式）
    {
      id: 'ex10_hug_spread',
      at: 0,
      dur: 7.5,
      style: 'warm-paper',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            const p = ease(seg(f.lt, 1.2, 6.0));
            // 同构图双底图扩散：原点在相拥处；扩散边缘用 ComfyUI 墨迹灰度图做纸纤维毛边
            f.spread('bg_hill_night', 'bg_hill_dawn', p, {
              origin: [0.5, 0.74], texture: 'asset:mask_ink_bleed', feather: 0.035,
              zoom: lerp(1.03, 1.06, f.k),
              fallback(ctx, fr) { ctx.fillStyle = fr.S.color('ground'); ctx.fillRect(0, 0, fr.W, fr.H); },
            });
            // 多帧相拥：脚底吸附底图 groundY，自动接触阴影
            f.pose('pair_hug', f.lt, {
              keys: [[0, 'f1'], [0.7, 'f2'], [1.5, 'f3'], [2.4, 'f4'], [3.2, 'f5']],
              tailLoop: { at: 4.2, seq: ['f6', 'f5'], fps: 2.2, mode: 'pingpong' },
              x: f.W * 0.5, ground: true, scale: 0.9, edge: 'watercolor', lightWrap: 0.6, warp: false,
              fallback() {},
            });
            // ComfyUI 花瓣贴图：远小慢淡、近大快实、成簇翻飞（不是均匀圆点）
            f.scatter(['fx_petal_a', 'fx_petal_b', 'fx_petal_c'], {
              count: 22, clusters: 3, seed: 7, wind: [0.035, 0.018], depth: [1, 0.3], size: 0.05, alpha: p,
            });
            f.anchor('hug', f.W * 0.5, f.H * 0.7, 120);
          },
        },
      ],
      // 一阵银杏叶从镜前横扫，覆盖率峰值处切到下一镜
      out: { type: 'occlude', carrier: 'asset:fg_ginkgo_sweep', motion: 'sweep', dir: [1, 0], layers: 3, size: 1.7, dur: 0.85 },
    },

    // 镜 2（detail）：两只手的特写 4 帧微动——半身/局部构图裁到画面底边，不需要地面
    {
      id: 'ex10_hands_detail',
      at: 7.5,
      dur: 4.5,
      style: 'warm-paper',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            f.asset('bg_hill_dawn', { x: f.W * 0.5, y: f.H * 0.5, anchor: 'center', edge: 'none', scale: lerp(1.18, 1.22, f.k) });
            f.pose('detail_hands_clasp', f.lt, {
              keys: [[0, 'f1'], [0.9, 'f2'], [1.8, 'f3']], tailLoop: { at: 2.8, seq: ['f4', 'f3'], fps: 2, mode: 'pingpong' },
              x: f.W * 0.5, y: f.H * 1.12, anchor: 'foot', scale: 1.1, edge: 'watercolor', fallback() {},
            });
          },
        },
      ],
    },
  ]);

  // 歌词只走歌词轨（按 LRC 时间轴），不在镜头里写任何自编文字
  tracks([
    { from: 0, to: 'end', finish: 'auto' },
    {
      from: 0, to: 12, mode: 'lyrics',
      draw(g, f) {
        const line = f.L.active(f.t);
        if (line) MV.kit.lyrics.karaokeFill(g, f, line.text, f.W * 0.5, f.H * 0.92, f.L.charProgress(line, f.t));
      },
    },
  ]);
})();
