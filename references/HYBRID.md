# Code + ComfyUI（Qwen-Image 2.1 + BiRefNet）混合渲染规范（V4）

## 1. 资产分工边界、人景分离与媒介一致性（五条硬铁律）

1. **渲染时永不调用 ComfyUI**：所有素材在 Gate 1 过 `plan_check.mjs` 后离线生成并缓存到 `assets/gen/<id>/`。
2. **人景强制分离铁律（零例外，返工同样适用！）**：
   - 背景底图（`role: 'bg'`）提示词必须生成**纯净空景**，**严禁在背景底图里画入任何正在表演的人物或动态主体**（`plan_check.mjs` 的 `BAKED_ACTOR` 会自动拦截，并智能跳过“无人物/不含人影”等否定词）。
   - **严禁返工时偷懒“在背景图上 edit 加人”**！角色和具象道具一律单独生成于纯净纯色底上，经原生 BiRefNet 抠图后交由 `f.pose()` 驱动。
3. **画面 100% ComfyUI 绘制（V4，由 plan_check `CODE_VISUAL_SHOT`/`CODE_DECOR_PLANNED`、lint `CODE_DRAWING`/`CODE_MODE_IN_ART`、audit `CODE_DRAWING`/`ASSET_MISSING` 三层硬阻断）**：
   - 绘画 MV 里**一切可见画面元素**——背景、景物、道具、前景遮挡、角色、转场载体、飘落粒子、扩散墨迹——都是 ComfyUI 位图。V3 的“代码可画光晕/拖尾/星尘/涟漪”与 `@code-prop` 豁免已经**取消**，lint 不再按函数名放行。
   - 代码只能做五件事：① 位移/缩放/旋转/视差（`f.asset` / `f.plate`）；② 多帧驱动（`f.pose`）；③ 同源双底图羽化扩散与自然遮挡转场（`f.spread`、`out:{type:'spread'|'occlude'|'evolve'|'matte'}`）；④ 函数上方标 `// @fx: glow|dust|haze` 的径向渐变局部辉光（不得含 lineTo/bezier 形状）；⑤ `tracks` 里的原词歌词轨。
   - 「A 形态变 B 形态」用 `--kind=bg-evolve` 生成**同构图双状态底图**，再用 `f.spread` 或 `out:{type:'evolve'}`；禁止 `globalAlpha` 整图交叉淡化冒充融变。
   - 声波带、圆环装饰、频谱条、几何太阳、均匀圆点粒子、p5.brush 水彩笔刷、`kit.vinyl/visualizer/kinetic_type/lyrics` 整屏模式都不能出现在绘画 MV 的镜头里。
4. **真多帧表演占满镜头时长、全部统一走 `f.pose()`（由 L1 `MANUAL_POSE_SWITCH` + L2 `FROZEN_ASSET` / `POSE_RATE_LOW` 硬阻断）**：
   - **禁止靠大振幅 `warp` 正弦果冻扭曲冒充动画**，**禁止手写 `if (f.lt < ...)` 或 `Math.floor(f.lt*0.75)%2` 两帧机械眨眼**！
   - V3 的 `f.pose()` 原生支持三种写法：
     - **循环跑跳（`mode: 'loop'`）**：必须 **8 帧左右交替、≥6fps**（`contact_r..up_l`）；
     - **非均匀节奏叙事表演 + 尾段微循环（`keys` + `tailLoop`）**：
       ```js
       f.pose('painter_flick', f.lt, {
         keys: [[0, 'hero_painter_back'], [0.85, 'painter_flick_turn'], [1.45, 'painter_flick_mid'], [2.0, 'painter_flick_peak'], [2.48, 'painter_flick_release']],
         tailLoop: { at: 3.55, seq: ['painter_flick_follow', 'painter_flick_breeze'], fps: 2.2, mode: 'loop' },
         anchor: [0.505, 0.999], warp: false, fallback,
       });
       ```
     - **往返柔动循环（`mode: 'pingpong'`）**：如云鲸摆尾、微风呼吸，至少 **4–6 帧**。
   - 固定锚点防跳动：同构图多帧序列传 `anchor: [ax, ay]`；含腾空帧跑步传 `anchor: 'head'`。
5. **拒绝单一空景尾声 & 每个位图必带 `fallback`**：任何镜头（含尾声）必须具备早/中/后三段推进与局部运动，且纯代码模式下仍能完整出片。

## 2. 通用多帧动作库工作流：锚点帧 + 双干净邻帧中割（杜绝链式漂移）

不要把 6–8 帧做成长链式 `f1→f2→f3→...→f8` 连环 edit（Qwen-Image 2.1 多跳会累积模糊与色彩漂移），也不要全靠单张 ref 孤立 edit。V3 内置 11 种通用动作模板（`run / walk / idle_breath / turn_head / reach / wave / hug / look_up / cut_once / hold_hands_walk / sit_down`），统一走**两段法**并自动归档至 `~/.mv-studio/cast/<char>/<action>/` 跨镜头、跨项目复用：

```text
# 0. 首次在机器上运行测速基准（写入 ~/.mv-studio/bench.json 供 Gate 1 精确预算）
node tools/comfy_asset.mjs bench --bg=110 --actor=170 --render=40

# 1. 一键生成动作（Pass 1 从定妆照+无彩度灰阶引导图出 3-4 个极值锚点 -> Pass 2 用前后干净锚点双参考中割补中间帧 -> BiRefNet 抠图 -> strip 自动质检 -> 存入 cast 库）
node tools/comfy_asset.mjs action --char=hero --action=cut_once --ref=assets/gen/hero_sheet/pick.png

# 2. 若需手动调整跑步 8 帧无彩度灰阶 IK 引导图与审片条（strip 内置外接框跳变与重复帧检测）：
node tools/comfy_asset.mjs pose-guide --id=painter_run --kind=run --frames=8 --dir=1
node tools/comfy_asset.mjs plan assets/gen.plan.json
node tools/comfy_asset.mjs strip --id=painter_run --out=out/check/strip_painter_run.jpg
```

> **提示**：对于跑步/行走等含大跨步的动作，继续采用 **0% 彩度深浅灰木偶骨架引导**（深炭灰白边=近侧右臂右腿，浅银灰=远侧左臂左腿），提示词显式声明裸露皮肤保持自然肤色；若个别帧有残影，用相邻两张干净关键帧双参考中割重绘即可 1 次清零。

## 3. 消除“精致位图 + 廉价矢量”割裂感的 6 项做法

1. **人景分离 + 同风格包生成**：先生成纯净空景底图（绝不包含表演人物），角色在纯浅灰底上以 `@style` + 定妆照同源生成并抠图，靠 `lightWrap` 与 `grade: true` 融入底图光色。
2. **统一色调映射（`grade: true`）**：引擎在成片末尾统一映射位图与代码层色域。
3. **离屏 Alpha 裁剪的水彩边缘与光包裹**：`f.asset(..., { edge: 'watercolor', lightWrap: 0.75, depth: 0.10 })` 在独立离屏画布内以 `source-atop` 严格裁剪到抠图 alpha 像素内，绝不产生外围矩形亮框。
4. **不用代码补笔**：V4 绘画 MV 中 `ink()`/`paint()`/`g.stroke()` 都会被 `CODE_DRAWING` 拦截；需要的笔触直接画进 ComfyUI 素材。
5. **不拼装纸偶部件**：大动作走 3–8 帧完整姿态序列 `f.pose()`，不做分体拼接。
6. **只缩不放**：特写底图可跑 `node tools/comfy_asset.mjs upscale --id=<id>`（RealESRGAN + Z-Image 2K 精修）。

## 4. 离线生成、引导与审片命令（需在沙箱外运行）

```text
node tools/comfy_asset.mjs doctor
node tools/comfy_asset.mjs pose-guide --id=painter_run --kind=run --frames=8 --dir=1
node tools/comfy_asset.mjs plan assets/gen.plan.json
node tools/comfy_asset.mjs strip --id=painter_run --out=out/check/strip_painter_run.jpg
node tools/comfy_asset.mjs pick --id=hero --k=2
node tools/comfy_asset.mjs matte --id=hero
```

- **抠图策略**：优先使用 ComfyUI 原生 `LoadBackgroundRemovalModel`（已兼容 ComfyUI V3 `COMBO` Schema）+ `RemoveBackground`（`birefnet-general.safetensors`）；无权重时自动降级纯色底 OKLab 兜底抠像。
- **队列礼仪**：8GB 显存严禁并发提交；使用独立 `client_id`，绝不调用全局 `/interrupt`。


## V4. 承托面、镜型配比、自然遮挡与中心扩散（新增工作流）

### V4.1 素材种类（`--kind`，自动追加提示词后缀并写入 `asset.json` 的 `role`）

| kind | role | 用途 | 关键要求 |
|---|---|---|---|
| `bg-plate` | bg | 可站立的场景底图 | 画面下部有清晰地面；出图后看 `grid.jpg`，用 `meta --ground-y=0.78` 写入地面线 |
| `bg-sky` | bg | 天空/星空/云海场景 | 底部 20% 画柔软云丘或星海地平线，同样要写 `groundY` |
| `bg-evolve` | bg | 同构图第二状态（夜→晨、枯→荣） | `edit` 以第一状态为 `<image1>`，严格保持构图 |
| `fg-occluder` | fg | 自然遮挡转场载体 | 枝叶/帘/花瓣团/雾/水花/门框，占满画面 70% 以上，抠图 |
| `fx-sprite` | fx | `f.scatter` 粒子贴图 | 单片花瓣/落叶/尘絮/光斑，3–5 种变体 |
| `matte-mask` | mask | `matte` 转场与 `f.spread` 毛边纹理 | 白纸黑墨的灰度晕染图，不抠图 |
| `detail` | prop | 细节特写镜道具 | 单道具，可做 3–4 帧微动 |

```text
node tools/comfy_asset.mjs gen --id=bg_lane_dusk --kind=bg-plate --ground-y=0.80 --prompt-file=p/lane.md --size=1344x768
node tools/comfy_asset.mjs edit --id=bg_lane_dawn --kind=bg-evolve --ref=assets/gen/bg_lane_dusk/pick.png --ref=@style --prompt-file=p/lane_dawn.md
node tools/comfy_asset.mjs gen --id=fg_ginkgo_sweep --kind=fg-occluder --prompt-file=p/ginkgo.md && node tools/comfy_asset.mjs matte --id=fg_ginkgo_sweep
node tools/comfy_asset.mjs meta --id=bg_lane_dusk --ground-y=0.79
```

### V4.2 不浮空：地面吸附

```js
f.asset('bg_lane_dusk', { x: f.W/2, y: f.H/2, anchor: 'center', edge: 'none', scale: cover });   // 登记 groundY
f.pose('hero_walk', f.lt, { fps: 8, mode: 'loop', x: lerp(f.W*0.2, f.W*0.6, f.k), ground: true, groundOffset: 0 });
```
- `ground: true` 让脚底锚点落在本镜底图的地面线上，并自动画一层柔和接触阴影；`groundOffset` 正值把角色往前景推（略低于地面线以示更近）。
- 审计 `FLOATING_ACTOR`：脚底与地面线偏差 >2.5%H，或本镜底图没有 `groundY`，即 BLOCK。脚底被画面底边裁掉（半身构图）不算。
- 纯天空场景三选一：半身裁到底边（plan 写 `crop:"bottom"`）/ `bg-sky` 云丘地面 / 剧情真在飞或水下（plan 写 `support:"flying"` + `supportReason`，代码 `f.pose(..., {support:'flying'})`）。

### V4.3 不机械复用：镜型配比替代代码填充

- 同一角色同一动作同一机位（plan 的 `char|action|angle`）只生成、只使用一次。审计 `REUSED_SEQUENCE` 会比对各镜实际绘制的演员帧，重合 ≥60% 即 BLOCK。
- 需要再次出现时：换 `angle`（正面/侧面/背面/俯拍）或 `framing` 重新生成；或改成**空镜微动**（只拍环境：`f.spread` 双底图扩散、`f.scatter` 落叶、前景视差）、**细节特写**（握紧的手、吹动的衣角、杯中涟漪，`detail` 3–4 帧）；确为呼应母题时在 plan 的 actor 写 `callback:"理由"`。
- 预算控制靠镜型配比（档位 B：演员多帧镜约 40%），不靠代码画面。

### V4.4 自然遮挡转场

```js
out: { type: 'occlude', carrier: 'asset:fg_ginkgo_sweep', motion: 'sweep', dir: [1, 0], layers: 3, size: 1.7, dur: 0.8 }
out: { type: 'occlude', carrier: ['asset:fg_curtain_l', 'asset:fg_curtain_r'], motion: 'push', from: 0.3, to: 3.4, dur: 0.9 }   // 穿过门窗/帘
out: { type: 'occlude', carrier: 'asset:fg_mist', motion: 'mist', dur: 1.2 }      // 雾/水汽（半透明素材，雾最浓处交叉）
out: { type: 'spread', at: 'anchor:hug', texture: 'asset:mask_ink_bleed', dur: 1.4 }
out: { type: 'evolve', order: 'light', dur: 1.6 }      // 同构图：亮部先显（天亮/灯亮）
out: { type: 'matte', mask: 'asset:mask_water_wash', dur: 1.0 }
```
- `motion`：`sweep`（横/斜扫）、`fall`（落下）、`rise`（升起）、`push`（迎面穿越）、`mist`（雾）。引擎预采样载体覆盖率曲线，在峰值处切镜；峰值 <92% 报 `OCCLUDE_GAP`（加大 `size`/`layers` 或换更满的素材）。
- 载体缺失时引擎降级为亮度溶解并报 `ASSET_MISSING`。

### V4.5 中心扩散范式（图 5 效果标准化）

```js
const p = ease(seg(f.lt, 1.2, 6.0));
f.spread('bg_night_cobalt', 'bg_night_dawn', p, { origin: [0.5, 0.70], texture: 'asset:mask_ink_bleed', feather: 0.035, zoom: 1.04, groundY: 0.86 });
f.pose('pair_hug_side', f.lt, { keys: [...], tailLoop: {...}, x: f.W * 0.5, ground: true });
f.scatter(['fx_petal_a', 'fx_petal_b', 'fx_petal_c'], { count: 22, clusters: 3, wind: [0.04, 0.02], depth: [1, 0.3], size: 0.05 });
```
- 两张底图必须同源（`bg-evolve`），扩散原点放在情绪中心（相拥处、光源处）；`texture` 用 `matte-mask` 墨迹图给扩散边缘加纸纤维洇开的毛边。
- 中心人物照样要 `ground: true`（扩散后的新底图也要有 `groundY`）；粒子用 `f.scatter` 的 ComfyUI 贴图（远小慢淡、近大快实、成簇翻飞），不再画均匀圆点。
