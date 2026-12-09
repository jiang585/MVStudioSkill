# API 速查表 V2（仅签名 + 一行说明 + 一行示例）

> `f`、`f.A`、`f.S`、`f.L`、`MV.kit.*` 均包有 Proxy，访问拼错成员立即报错并列出正确名称。

## 1. 帧对象 `f`（所有 `draw(g, f)` 唯一数据参数）

| 成员 | 说明 | 示例 |
|---|---|---|
| `f.t / f.lt / f.dur / f.k` | 全局时间 / 镜头内时间 / 镜头时长 / `lt/dur` (0..1) | `const sc = lerp(0.8, 1.2, ease(f.k));` |
| `f.W / f.H / f.fps` | 当前画幅宽、高、帧率 | `const r = Math.min(f.W, f.H) * 0.25;` |
| `f.A / f.S / f.L` | 音频 / 风格 / 歌词查询对象 | `f.A.env('kick', f.t)` / `f.S.color('accent', 0)` |
| `f.cam` | WebGL 与 2D 共享相机 | `f.cam.beginP5(f.W/2, f.H/2, 1.1); ... f.cam.endP5();` |
| `f.anchor(name, x, y, r)` | 声明镜头锚点（供 `match` / `bloom` 转场对齐） | `f.anchor('sun', x, y, 80);` |
| `f.asset(id, opts)` | 渲染离线位图素材（自动上报 `role/frameKey` 遥测；`anchor` 支持 `'foot'\|'center'\|'head'\|[ax,ay]` + 离屏光包裹/`fallback`） | `f.asset('whale', { role:'actor', anchor:[0.5,0.5], warp:false, fallback })` |
| `f.pose(id, t, opts)` | V3 多帧姿态硬切（支持 8 帧循环、`ids` 异名列表、**非均匀时间表 `keys` + 尾段 `tailLoop` (`once+idle`)**） | `f.pose('flick', f.lt, { keys:[[0,'f1'],[0.85,'f2']], tailLoop:{at:3.5, seq:['f6','f7'], fps:2.2}, fallback })` |
| `f.plate(layers, opts)` | 可选多层视差背景合成（`[{id, parallax}, ...]`） | `f.plate([{id:'bg_far', parallax:0.2}, {id:'bg_near', parallax:1.0}], { dx, zoom })` |
| `f.asset/f.pose` 的 V4 选项 | `ground:true` 脚底吸附本镜底图 `groundY` 并加接触阴影；`groundOffset`；`support:'ground'\|'flying'…`；bg 调用可传 `groundY` 覆盖 asset.json | `f.pose('hero_walk', f.lt, { fps:8, mode:'loop', x, ground:true })` |
| `f.spread(idA, idB, p, opts)` | V4 同构图双底图从 `origin` 有机扩散（`texture:'asset:<墨迹灰度图>'` 毛边、`feather`、`zoom`、`groundY`） | `f.spread('bg_night', 'bg_dawn', ease(seg(f.lt,1.2,6)), { origin:[0.5,0.7], texture:'asset:mask_ink' })` |
| `f.scatter(ids, opts)` | V4 ComfyUI 抠图小素材的非均匀景深粒子（`count/clusters/wind/depth/size/region/flutter/alpha`） | `f.scatter(['fx_petal_a','fx_petal_b'], { count:20, wind:[0.04,0.02] })` |
| `f.groundY()` | 本镜承托面屏幕 y（px），需先画带 `groundY` 的底图 | `const gy = f.groundY();` |
| `f.rng(key)` / `f.bake(key, fn, opts)` | 确定性伪随机流 / 离线确定性物理烘焙 | `const r = f.rng('stars');` |
| `f.tag(name, [x,y,w,h])` | 上报运动实体包围盒（驱动 `--audit` 停顿/折角检测） | `f.tag('orb', [x-20, y-20, 40, 40]);` |
| `f.reportText(txt, bbox, font, hex)` | 上报文字区域（溢出检测） | `f.reportText('Hi', [100,100,80,40], font, '#222');` |

## 2. V2 轨迹、时间曲线与自然骨骼动作（`src/motion.js`）

| 函数 | 说明 | 示例 |
|---|---|---|
| `path(pts, { kind:'centripetal', closed })` | 向心 Catmull-Rom 弧长样条（`.at(s)` / `.tangent(s)` / `.length`） | `const P = path([[100,400],[600,200],[1500,380]]);` |
| `motion(t, keys, { ends:'ease' })` | Fritsch–Carlson 连续速度时间曲线（中间帧不归零，`{hold:true}` 才停） | `motion(f.t, [[0,0],[3,0.55],[6,1]])` |
| `kf(t, keys)` / `kfStep(t, keys, ease)` | `kf` 默认同 `motion` 连续速度；`kfStep` 为旧逐段停顿 | `kf(f.lt, [[0,0],[2,0.5],[4,1]])` |
| `trail(g, f, P, sOf, opts)` | 渐细柔光填充拖尾（纯函数，弧长连续波动） | `trail(g, f, P, sOf, { secs:0.7, w0:12, glow:0.85 })` |
| `rig({ id, unit, proportions })` | 创建双关节解析 IK 骨骼（`'adult' \| 'child'`） | `const R = rig({ id:'boy', unit:24, proportions:'adult' });` |
| `gait(t, { kind, dir, cadence, stride, phase })` | 四阶段跑步/行走步态（含骨盆双频起伏与动态前倾） | `const G = gait(f.t, { kind:'run', cadence:2.5 });` |
| `R.solve(x, groundY, G, { handLTarget })` | 求解全身关节坐标（膝肘永不拉直） | `const J = R.solve(x, y, G, { handRTarget: claspPt });` |
| `drawFigure(g, f, J, opts)` | 有机渐细四肢 + 侧脸颅骨 + 延迟发尾，自动上报骨骼遥测 | `drawFigure(g, f, J, { coat:true, hairAnchor })` |
| `followChain(t, anchorFn, opts)` | 纯函数延迟跟随点链（发丝/衣摆/丝带） | `followChain(f.t, tt => headOf(tt), { count:6 })` |

## 3. V2 有机绘画与防直线原语（`src/core.js`）

| 函数 | 说明 | 示例 |
|---|---|---|
| `ink(g, pts, { w0, w1, pressure, color, wobble })` | 2D 层压感可变宽有机墨线（替代恒宽 `g.stroke()`） | `ink(g, pts, { w0:5, w1:1.2, wobble:1.5 });` |
| `skyWash(f, stops, { seed })` | 整屏有机水彩晕染（边界全在画外，绝无横直边） | `skyWash(f, null, { seed: 7 });` |
| `bandPts(y, amp, seed, opts)` | 有机波动边缘色带（替代 `rectPts` 画海面/云带/地平线） | `paint(bandPts(f.H*0.78, 28, 9), { fill: c, ink: null });` |
| `paint(pts, o)` / `inkLine(pts, sw, col)` / `glow(x, y, r, col, a)` | p5.brush 原生绘制与加法光晕 | `paint(ellPts(x,y,80,80), { wash: c });` |
| `rectPts / ellPts / rrPts / starPts / heartPts / through / ribbon` | 几何点列 | `ribbon(hPts, 14, 2)` |
| `boilSeed(key) / jit(amt) / hash(i) / springTo(t, evs)` | 沸腾种子 / 抖动 / 确定性哈希 / 闭式弹簧阶跃 | `boilSeed('cloud-1');` |

## 4. 音频 `f.A` · 风格 `f.S` · 歌词 `f.L`

- **`f.A`**：`v(band, t)` / `raw(band, t)` / `bands(t, n)` / `env('kick'|'snare'|'vocal'|'onset', t)` / `since(name, t)` / `beat(t)` / `bar(t)` / `energy(t)` / `section(t)`
- **`f.S`**：`color('ground'|'ink'|'main'|'accent'|'light', idx)` / `colors(role)` / `get(path, fallback)` / `isDark()` / `font('display'|'lyric').css(px)` / `mix(a,b,k)` / `alpha(c,a)` / `contrast(a,b)` / `blend(otherId, k)`
- **`f.L`**：`lines` / `active(t)` / `near(t, b, a)` / `charProgress(line, t)` / `charTimes(line)`
