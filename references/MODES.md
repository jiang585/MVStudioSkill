# 模式架构、合成管线与插件开发规范

## 1. 引擎每帧合成管线（模型无需手管 flush）

1. **找活动镜头**：普通时段 1 个 `shot`，处于 `out` 转场区间时同时渲染 A、B 两个 `shot`。
2. **镜头内分层**：
   - `surface: 'brush'` 层**必须连续位于 `layers` 最底部**，画在 WebGL 画布的不透明 `ground` 上 → 引擎自动 `flushBrush()` → 拷贝到离屏 2D 画布 → 重置 brush 状态。
   - 其余 `surface: '2d'` 层按顺序叠在该离屏 2D 画布上，支持 `blend`（如 `'screen'`、`'multiply'`）与 `opacity`（数值或 `f => 0..1`）。
3. **镜头转场**：在 2D 层用 `out: { type, dur, ... }` 合成 A、B 两张离屏画布。优先使用 5 类 V2/V3 电影级转场：`occlude | matte | match | carry | bloom`（另兼容 `cut | dissolve | iris | curtain | flashCut`，`dissolve` 不超过总数的 1/3）。
   - 提示：两个 `brush` 镜头交叉转场期间单帧需跑两遍 WebGL，建议转场时长控制在 `0.3–0.6s`。
4. **贯穿轨道 `tracks`**：不受切镜重置，按顺序叠在画面之上。`{ from: 0, to: 'end', finish: 'auto' }` 会按当前 `style` 自动叠加 `paper`（multiply 静态纸纹）、`film`（按帧 hash 动态胶片颗粒）或 `none`。放在 `finish` 之后的 `track`（如歌词或高光）保持锐利不被纸纹压暗。

## 2. 镜头与轨道写法

```js
shots([
  {
    id: 's01',
    at: 0,
    dur: 6,
    style: 'warm-paper',
    layers: [
      { surface: 'brush', draw(g, f) { /* 调用 MV.kit.watercolor.* 或任意 brush 绘制 */ } },
      { surface: '2d', draw(g, f) { MV.kit.visualizer.dotsField(g, f); }, blend: 'screen', opacity: 0.7 },
    ],
    out: { type: 'matte', mask: 'wave', dur: 0.75, edge: { feather: 24, pigment: 0.6, boil: true } },
  },
]);

tracks([
  { from: 0, to: 'end', finish: 'auto' },
  { from: 0.5, to: 30, mode: 'lyrics', draw(g, f) { /* 用 MV.kit.lyrics 自由编排 */ } },
]);
```

## 3. 五大内置模式 `kit` 速查

> **铁律**：`preset` 只用于快速占位/样张；成片每个镜头的 `draw(g, f)` 请用下面可组合原语自由拼装，甚至跨模式混搭（如在水彩镜头里让角色抱起旋转黑胶、把频谱画成雨丝）。

| 模式 | `surface` | 核心 `kit` 原语 (`MV.kit.<mode>.*`) |
|---|---|---|
| **`watercolor`** | `brush` | `paint(pts,f,o)` / `stroke(pts,f,o)` / `glow(x,y,r,f,o)` / `washBg(f,o)` / `hill(f,yR,ampR,col,seed)` / `sprite(x,y,u,f,o)` / `rough(ctx2d,f,seed)` |
| **`vinyl`** | `2d` | `ambientBg(g,f,o)` / `record(g,f,x,y,r,o)` / `label(g,f,x,y,r,o)` / `tonearm(g,f,px,py,len,ang,o)` / `sleeve(g,f,x,y,sz,o)` / `grooveShine(g,f,x,y,r,ang,o)` |
| **`visualizer`** | `2d` | `logBands(f,n)` / `bars(g,f,x,y,w,h,o)` / `ring(g,f,cx,cy,r,o)` / `wave(g,f,x,y,w,amp,o)` / `dotsField(g,f,o)` |
| **`lyrics`** | `2d` | `layoutLine(g,txt,maxW,font)` / `charTimes(line,f)` / `scrollY(t,lines,lh)` / `karaokeFill(g,f,txt,x,y,p,o)` / `scrollList(g,f,rect,o)` / `verticalLine(g,f,txt,x,y,p,o)` |
| **`kinetic_type`** | `2d` | `glyphBoxes(g,txt,x,y,font,o)` / `stagger(lt,i,n,step,dur)` / `slam(g,f,txt,x,y,o)` / `split(g,f,txt,x,y,o)` / `marquee(g,f,txt,y,spd,o)` / `pathText(g,f,txt,fn,o)` / `roughBox(g,f,x,y,w,h,o)` |

- **暗底水彩注意**：当 `f.S.isDark()` 为真时，实测 `p5.brush` 半透明水彩 `fill` 会被暗底吞没；`MV.kit.watercolor.paint` 会自动切高不透明度 `wash` 配合 `glow()` 提亮。
- **Rough.js 注意**：`MV.kit.watercolor.rough(g, f, 'seed')` 自动将 seed 绑定到 `BOILN` 避免乱抖；适合涂鸦/素描/动效框，不要在同一物体上与水彩混画。

## 4. 接入新类型 MV（插件协议）

复制 `src/modes/_template.js` 新建 `src/modes/<your_mode>.js`，并在 `studio.html` 引入 `<script src="/src/modes/<your_mode>.js"></script>`：

```js
(() => {
  MV.mode('comic_grid', {
    surface: '2d',
    params: { cols: 3 },
    async setup(env) {
      // 可调用 env.image(...) 或 env.bake('sim', ...) 预计算确定性数据
      return {};
    },
    kit: {
      panel(g, f, x, y, w, h, drawInner) { /* ... */ },
    },
    preset(g, f) { /* 示范用法 */ },
  });
})();
```
