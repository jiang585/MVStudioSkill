// src/modes/_template.js — 自定义 MV 模式插件开发样板
// 接入新类型 MV 只需 3 步：
//   1. 复制本文件为 src/modes/my_mode.js
//   2. 实现 kit（可组合原语）与 preset（示范用法），调用 MV.mode('my_mode', ...)
//   3. 在 studio.html 中引入 <script src="/src/modes/my_mode.js"></script>
(() => {
  MV.mode('my_mode_template', {
    surface: '2d', // 'brush'（必须放镜头底层）| '2d'
    description: '自定义模式样板：把模式拆成可组合原语 kit，而不是死板模板',
    params: {
      scale: 1,
    },
    // setup 每次页面加载执行一次，只做确定性准备（加载图片、离线 bake 模拟等），返回值冻结为 f.cache
    async setup(env) {
      return {
        seedReady: true,
      };
    },
    // kit 暴露给任何镜头通过 MV.kit.my_mode_template.xxx(...) 自由调用
    kit: {
      emblem(g, f, x, y, r, o = {}) {
        const kick = f.A.env('kick', f.t);
        const rr = r * (1 + kick * 0.15);
        g.save();
        g.strokeStyle = o.color || f.S.color('accent', 0);
        g.lineWidth = Math.max(3, rr * 0.06);
        g.beginPath();
        g.arc(x, y, rr, 0, TAU);
        g.stroke();
        g.restore();
        f.tag('emblem', [x - rr, y - rr, rr * 2, rr * 2]);
      },
    },
    // preset 仅用于草稿/占位，成片请用 kit 在各镜头 draw(g, f) 中自由组合
    preset(g, f) {
      MV.kit.my_mode_template.emblem(g, f, f.W * 0.5, f.H * 0.5, Math.min(f.W, f.H) * 0.18 * (f.opts.scale ?? 1));
    },
  });
})();
