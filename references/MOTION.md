# 丝滑轨迹、自然人物动作与 V4 自然转场指南

## 1. 轨迹与时间曲线（消灭 V 形锐角与中途停顿）

- **禁止拼接多段 `arcPt()`**。一次连续飞行只用一条向心 Catmull-Rom 弧长样条 `path()`：
```js
const P = path([[160, 420], [560, 250], [980, 470], [1420, 290]], { kind: 'centripetal' });
const sOf = (t) => motion(t, [[0.5, 0], [3.0, 0.55], [6.0, 1]], { ends: 'ease' });
trail(g, f, P, sOf, { secs: 0.7, w0: 12, w1: 0.5, glow: 0.85, wobble: 4 });
```
- **`motion()` 与新版 `kf()`** 使用 Fritsch–Carlson 单调三次插值：中间关键帧速度连续且不归零；只有在起止端缓动，或显式写 `[t, val, { hold: true }]` 才停顿（旧每段停顿行为已改名为 `kfStep()`）。

## 2. 纯代码自然人物奔跑（消灭木偶剪刀腿）

```js
const R = rig({ id: 'hero', unit: 24, proportions: 'adult' }); // 或 'child'
const G = gait(f.t, { kind: 'run', dir: 1, speed: 1.0, cadence: 2.5, stride: 1.05, phase: 0 });
const J = R.solve(x, groundY, G, { handLTarget: claspPt }); // 两段解析 IK，膝肘永远保留自然弯曲
drawFigure(g, f, J, { color: f.S.color('light'), coat: true, hairAnchor: (tt) => ... });
```
- 双人同行时，大人与小孩必须使用**不同步频（`cadence`）、不同步幅（`stride`）与不同相位（`phase`）**。
- 牵手时把双方手部 IK 目标都指向共享 `claspPt`（加微幅弹性晃动），由肘关节 IK 自然吸收距离变化。
- 发丝、围巾、衣摆用 `followChain(f.t, anchorFn, { count: 6, delay: 0.04 })` 做纯函数延迟跟随。

## 3. V4 自然转场（`src/transitions.js`）

> 绘画 MV 只允许下表类型；`carry / push / bloom / flashCut / match / curtain / iris`、代码函数 `carrier`、程序噪声 `matte` 已废止（plan_check/lint/audit 三层 BLOCK，运行时自动降级为溶解）。仅 `visual:"graphic"` 的纯排版/可视化工程可继续用 V2 类型。

| 类型 | 写法 | 典型场景 |
|---|---|---|
| **`occlude` 素材遮挡** | `{ type:'occlude', carrier:'asset:fg_leaves', motion:'sweep'\|'fall'\|'rise'\|'push'\|'mist', dir:[1,0], layers:3, size:1.7, dur:0.85 }` | 枝叶/帘/花瓣团/水花横扫或落下；推过门窗（push）；晨雾漫过（mist）。引擎按覆盖率峰值切镜，峰值 <92% 报 `OCCLUDE_GAP` |
| **`spread` 中心扩散** | `{ type:'spread', at:'anchor:hug' \| [0.5,0.7], texture:'asset:mask_ink', feather:0.035, dur:1.4 }` | 下一镜从情绪中心（拥抱/光源）向外有机洇开 |
| **`evolve` 同构图演化** | `{ type:'evolve', order:'light'\|'dark', dur:1.6 }` | 同一构图的两镜：亮部先显（天亮、灯亮），或暗部先显（入夜） |
| **`matte` 素材遮罩** | `{ type:'matte', mask:'asset:mask_water_wash', dur:1.0 }` | ComfyUI 灰度水洗/墨晕图驱动的擦除 |
| `cut` / `dissolve` | `{ type:'cut' }` / `{ type:'dissolve' }` | 卡点硬切；亮度加权溶解（≤ 1/4） |

镜头内的场景演化用 `f.spread(idA, idB, p, { origin, texture })`（见 HYBRID.md V4.5）。

## 4. 根治莫名直线伪影与廉价 SVG 描边

- 大面积天空/云带/海面禁止用落入画内的 `rectPts()`：改用 `skyWash(f)` 与有机边缘色带 `bandPts(y, amp, seed)`。
- 画面中**每一条可见线条都必须有叙事意图**，禁止画横贯全屏的微幅抖动“装饰细直线”。
- 纯代码工程（`assets:'code'` 或 `visual:'graphic'`）的手绘线条一律用压感墨线 `ink(g, pts, { w0, w1, pressure, wobble })`；绘画 MV 中不画线，线条属于 ComfyUI 素材。
- 第 2 节的 `rig`/`drawFigure` 纯代码人物只用于纯代码工程；绘画 MV 角色一律 ComfyUI 多帧 + `f.pose`。
