# mv-studio V2 修订方案（基于《橙夏》实测）

> 只出方案，不改代码。所有结论都对照了现场源码：`e:\mvstudiotest\src\scenes\chengxia.js`、`e:\MVSkill\template\src\{core,timeline}.js`、`tools/*.mjs`、`scripts/init.mjs`，以及 `G:\huajing` 的 ComfyUI 调用代码。
> 截图编号沿用你的描述：截图 1 = 光轨折角；截图 2 = 男主侧脸；截图 3 = 双人牵手奔跑。
> 根因标签：**[引擎]** 引擎缺口 / **[边界]** 纯代码绘画的能力边界 / **[引导]** Skill 写法或检测缺失。

---

## 0. 实测中额外查到的两个关键问题（不在你列的清单里）

1. **风格的文字描述在保存时已经乱码。** `styles/wojide-warm-anime/style.json` 里的 `notes.artDirection / avoid / signature` 全是 GBK 乱码（例如 `"��ů�������ֻ�..."`）。中文经 Windows 命令行参数传进 `style_lab` 时被按错误代码页解码。结果是多模态模型提炼的画风描述根本没有保存下来，写场景时手里只剩色板和几个数值。痛点 1"只学到颜色均值"有一半原因在这里。**[引擎]**
2. **`kf()` 默认对每一段单独做 ease。** 多关键帧运动在每个关键帧上速度都会归零，这是全片"中途停顿"的通病来源，不只是截图 1 一处。**[引擎]**

另外参考图只有一张 25KB 的 `ref/01.jpg`。这个分辨率不足以学习笔触。

---

## 1. 三张截图的根因诊断

### 截图 1：光轨 V 形锐角 + 中途停顿

位置：`chengxia.js` 的 s01（约 918–950 行）。

| 现象 | 根因 | 标签 |
|---|---|---|
| V 形锐角 | 轨迹由两段 `arcPt` 抛物线拼接：`[fx,fy]→pMid`（h=-0.06H）和 `pMid→pEnd`（h=-0.08H）。两段在 `pMid` 处切线方向不同，只做到位置连续，切线不连续，于是出现尖角。引擎只提供 `arcPt` 这一种轨迹工具，模型只能拼接 | [引擎] + [引导] |
| 中途停顿 | 第一段 `emergeK = ease(seg(2.2,5.4))` 结尾速度为 0，第二段 `diveK = easeIn(seg(5.2,6.85))` 起步速度为 0，接点处速度归零。5.2–5.4s 两段时间重叠：`diveK>0` 时人物直接切到第二段起点，而第一段只走到约 0.99，还会产生一次微小跳变 | [引擎]（缺少跨关键帧连续速度的时间曲线）|
| 光轨像折线电线 | 用 16+10 个 `lineTo` 画等宽折线，加 `shadowBlur`。正弦抖动只加在第一段，到接点处抖动也断开。画出来的是"走过的整条路径"，不是会渐隐的拖尾 | [引导] |

### 截图 1、2：横贯天空的细直线

| 嫌疑 | 证据 | 结论 |
|---|---|---|
| **`drawSkyWarmStreaks()`（主因）** | 第 88–106 行：在 `y = H*(0.28 + i*0.16)` 画 4 条从 `x=-40` 到 `W+40` 的全宽奶白描边，波动幅度只有 14–30px（相对 1920 宽约 1%），看上去就是直线。s01/s02/s04 都调用了它（第 889、1010、1446 行）。截图 2 中两条线的高度与 0.28H、0.44H 吻合 | **模型自己画的装饰线**。[引导]：Skill 没有说明"可见的线必须有意图"，也没有任何检测 |
| brush 大矩形的直边 | `paint(rectPts(-60,-60,W+120,H*0.50), {border:0.14})`：天空带下沿是一条水平直边，`border` 让边缘加深，镜头缩放时落进画面 | 次要。[引擎]：缺少有机边缘的大面积晕染工具 |
| 2D 硬几何 | s02 远山剪影里 `lineTo(W*0.64, horY+6)` 是一段水平直线；海面 `fillRect` 的上沿；截图 3 背景左右两块的竖直分界和蓝色水带的硬边 | 同类问题 |
| 截图 1 左下、右下角的半透明小方块 | 源码里没有直接对应的绘制；可能是 brush fill 或 glow 贴图越界后被裁切 | **待确认**，由第 5 节的伪影检测器定位 |

### 截图 2：SVG 感侧脸

| 现象 | 根因 | 标签 |
|---|---|---|
| 圆鼓脑壳、生硬发块 | `defineBoyProfilePath()` 是 20 段手写坐标的贝塞尔闭合路径。LLM 按数字调轮廓，天然得到"数学曲线"式的造型，没有手绘的轻重和不对称 | [边界] |
| 粗黑等宽描边 | Canvas `stroke()` 的 `lineWidth` 恒定；style 里 `edge.line.presence: 0.72, color: ink` 被理解成"画一圈墨线" | [引导] + [引擎]：2D 层没有带压感的墨线工具 |
| 局部渐变贴片 | 第 164–194 行在裁剪区域内用多个 `fillRect` + 径向渐变做明暗，渐变有清晰的几何形状 | [边界] |
| 与水彩背景割裂 | brush 层有水彩肌理，2D 层是平涂矢量加渐变，两种媒介叠在一起，只靠最后一层 multiply 纸纹无法统一 | [引擎]：2D 层缺少统一媒介质感的处理 |
| 字幕灰、对比低、靠右 | lyrics 轨道配色直接取 style 的 ink 透明色 | [引导] |

### 截图 3：木偶剪刀腿

源码 `drawSpiritFigure()` 第 340–400 行：

| 现象 | 根因 |
|---|---|
| 腿是直棍、没有膝盖 | 每条腿是一条 `quadraticCurveTo`，控制点约在髋与脚的中点再加 3–4 个单位，几乎是直线；没有 IK，也没有关节 |
| 重心不起伏 | `hip = [0, -legH]` 固定不变，奔跑时骨盆没有上下运动 |
| 躯干零前倾 | `lean = 0.14` 是常数，与速度和步态相位无关 |
| 剪刀腿 | 两腿位置都是 `±sin(phase)` 对称摆动，没有触地、下压、过渡、腾空四个阶段，脚只抬 4 个单位 |
| 头是正圆、发尾僵硬 | `arc(head, headR)`；发尾只有一个 `sin` 摆动，没有延迟跟随 |
| 牵手手臂僵直 | 手直接对到 `targetHand`，手臂是一条二次曲线，肘部不会弯 |

标签：主要是 [引擎]（没有骨骼、IK、步态库），其次是 [引导]（没有动作原理参考和检测）。纯代码完全能做出自然的奔跑（见第 3 节），这不是能力边界问题。

---

## 2. Code + ComfyUI（Qwen-Image 2.1）混合架构

### 2.1 本机 ComfyUI 现状（来自 `G:\huajing` 的调用代码）

- 实际安装位置是 `E:\ComfyUI`，地址 `http://127.0.0.1:8188`。`G:\comfyui` 只是空目录骨架。
- 启动命令：`E:\ComfyUI\venv\Scripts\python.exe -u start_comfy.py --disable-auto-launch --lowvram --reserve-vram 1.0 --fast-disk --disable-pinned-memory --preview-method none --cache-ram 6 12 --use-sage-attention`。
  - 需设置 `PYTHONUTF8=1`。
  - 输出必须重定向到文件，不能用管道，否则父进程退出后 tqdm 报 `Errno 22`。
  - 机器是 8GB 显存，`--lowvram` 和 `--disable-pinned-memory` 不能去掉。
- 没有 API 格式的工作流 JSON。图结构由 `G:\huajing\src\api\graphs.ts` 在代码里构建（纯 TS、无依赖）：`buildTxt2Img`、`buildEdit`（多参考图，`TextEncodeQwenImage21` 的 `images.image_1..n` 输入，提示词里用 `<image1>` 引用）、`buildUpscale`（RealESRGAN x4 → 0.5 → Z-Image 低噪重采样，约放大 2 倍）。
- 拿结果的方式：`POST /upload/image` → `POST /prompt` → 每秒轮询 `GET /history/{id}` → `GET /view` 下载。WebSocket 只用于显示进度。
- 默认参数：25 steps、cfg 1.0、euler / simple；768² 约 31 秒一张。没有 Qwen LoRA。
- **本机没有抠图模型**：`models/background_removal` 是空的，没有 RMBG / BiRefNet / SAM。也没有 inpaint、ControlNet、分层分解工作流。
- 完整的 Node 参照实现：`G:\huajing\scripts\moss-live-check.mjs`（按需启动、`/system_stats` 就绪检查、提交轮询、临时文件下载后改名、`taskkill /T /F` 清理）。

### 2.2 分工边界

| 交给 ComfyUI（离线生成，少量、可复用） | 留给代码（每帧计算） |
|---|---|
| 主角立绘与关键姿态（4–8 张姿态表） | 镜头运动、视差、构图调度 |
| 复杂场景背景，按远景 / 中景 / 前景分层分别生成 | 一切与时间和音乐相关的东西：节拍、能量、歌词、粒子 |
| 精细道具（骑楼、灯笼、椰林簇、巨手） | 光：glow、光轨、光柱、闪烁 |
| **质感素材**：水彩纸纹、晕染块、云团、墨点或浪花的灰度遮罩（给转场用）、笔刷笔触贴图 | 转场合成、遮罩推进 |
| 风格样张（给风格学习做对照） | 次级运动：网格形变、呼吸、发丝衣摆延迟、挤压拉伸 |
| | 统一调色、纸纹、颗粒、边缘处理 |

三条铁律：
1. **渲染时永不调用 ComfyUI。** 素材在分镜确认后批量生成，存盘、带记录、可复现。
2. **不逐帧生成。** 逐帧生成前后帧不一致，30 秒一张也算不起。动作靠"关键姿态切换 + 代码形变"完成。
3. **每个位图素材都要有代码兜底。** `f.asset('boy', fallback)` 在素材缺失时调用 `fallback(g, f)`，所以纯代码模式和混合模式共用同一份场景代码。

### 2.3 消除"精致位图 + 廉价矢量"拼贴感的六项技术

按收益从高到低排列。这些处理全部由引擎完成，模型只需开关。

1. **同源生成**：先生成背景底图，再用多参考图编辑生成角色和道具，参考图依次是 `<image1>` 风格参考图、`<image2>` 本镜头背景底图、`<image3>` 角色设定图。这样角色的光照方向和色温天然与背景一致，比事后调色有效得多。
2. **统一调色（grade）**：成片最后一步对整帧做调色。从 style 的 palette 生成 17³ 的 3D LUT，在 WebGL 中逐帧应用；位图和代码层一起被映射到同一套色彩。再加一个按深度变化的大气色（远处变淡、偏 ground 色）。
3. **边缘处理（解决"贴纸感"的关键）**：每个抠图素材在载入时预计算一次：
   - alpha 内缩 1px、羽化 1.5px；
   - 按到边缘的距离加深边缘 2–4px，模拟水彩颜料在边缘的沉积；
   - 渲染时用低频噪声让 alpha 边缘按 12fps"沸腾"，与 brush 线条的 boil 同步；
   - **光包裹**：把背景模糊后的亮部按边缘距离加到素材边缘。这是传统合成里让前景"长在"背景里的标准做法。
4. **代码线条换媒介**：新增 `ink(g, path, {w0, w1, pressure, tex})`，用笔触贴图沿弧长盖印绘制，宽度随压力变化，叠纸纹 alpha。贴图来自 p5.brush 预渲染或 ComfyUI 生成的笔触素材。lint 对"可见层直接 `stroke()` 且 lineWidth 恒定"给出警告。
5. **接触与环境**：角色脚下加柔和的 multiply 阴影；按光源方向给素材加一层渐变色调（暖光一侧更暖）。
6. **清晰度对齐**：位图只缩小、不放大（放大前先跑 2K 放大链）；代码层统一 0.5–0.8px 的轻微模糊，与扩散模型出图的柔和度一致；最后统一叠颗粒（已有）。

**开关**：`PROJECT.assets: 'code' | 'hybrid'`。`doctor` 检测不到 8188 端口时自动降级为 `code`，并提示用户。

### 2.4 抠图方案（本机缺模型，必须定）

| 方案 | 做法 | 裁决 |
|---|---|---|
| A. 安装 BiRefNet | ComfyUI 装 BiRefNet 节点，模型经 `hf-mirror.com` 下载（约 1GB），MIT 许可 | **推荐**，一次性成本 |
| B. 纯色底抠像 | 提示词要求"纯色平涂背景 #F2F2F2，无投影"，在 Edge 里按 OKLab 色距抠出，带软边和去溢色 | **默认兜底**，零安装；对发光、半透明主体效果差 |
| C. 黑白底差分 | 用编辑工作流把同一张图的背景分别换成黑和白，按差值算 alpha，能保留半透明光晕 | 实验性，要求两张图主体像素完全一致，Qwen 编辑做不到严格一致，**不默认** |
| RMBG-2.0 | — | **不用**，CC BY-NC 非商用许可 |

### 2.5 `tools/comfy_asset.mjs` 接口设计

配置文件 `~/.mv-studio/comfy.json`（`doctor` 首次运行时从 huajing 的默认值生成）：
```json
{ "url": "http://127.0.0.1:8188", "root": "E:\\ComfyUI",
  "python": "E:\\ComfyUI\\venv\\Scripts\\python.exe",
  "launch": ["-u","start_comfy.py","--disable-auto-launch","--lowvram","--reserve-vram","1.0","--fast-disk",
             "--disable-pinned-memory","--preview-method","none","--cache-ram","6","12","--use-sage-attention"],
  "log": "E:\\ComfyUI\\mvstudio_console.log",
  "models": { "unet": "qwen_image_2.1_int8_convrot.safetensors",
              "clip": "qwen3vl_8b_int8_convrot.safetensors",
              "vae":  "qwen_image_2.1_vae_bf16.safetensors" },
  "matte": "auto" }
```

子命令：
```
node tools/comfy_asset.mjs doctor                    # 端口/模型/抠图能力自检，必要时按 launch 启动（日志写文件）
node tools/comfy_asset.mjs plan  assets/gen.plan.json # 批量执行素材计划（可缓存、可续跑）
node tools/comfy_asset.mjs gen   --id=bg_s03 --prompt-file=p.md --size=1344x768 --n=4
node tools/comfy_asset.mjs edit  --id=boy_run --ref=styles/x/ref/01.jpg --ref=assets/gen/boy/pick.png --prompt-file=p.md --n=4
node tools/comfy_asset.mjs pick  --id=boy_run --k=2    # 从变体里选定一张
node tools/comfy_asset.mjs matte --id=boy_run          # BiRefNet 或纯色底抠像，并预计算边缘距离图
node tools/comfy_asset.mjs upscale --id=bg_s03
node tools/comfy_asset.mjs grid  --id=boy_run          # 输出带 10% 网格坐标的图，供多模态模型标注锚点
```

素材计划 `assets/gen.plan.json`，每项一条：
```jsonc
{ "id": "boy_run", "kind": "pose-sheet",          // bg-plate | character | pose-sheet | prop | texture | matte-mask
  "op": "edit", "refs": ["@style", "assets/gen/boy_design/pick.png"],
  "prompt": "…", "negative": "…", "size": "1024x1024", "n": 4, "seed": 1234,
  "matte": "auto", "anchors": "auto" }
```
`@style` 会被展开成当前 style 的参考图。提示词前面自动拼上 style 的 artDirection，以及从 palette 生成的颜色描述。

输出结构：
```
assets/gen/<id>/
  v1.png … vN.png      # 变体
  contact.jpg          # 变体接触表（给模型挑选）
  pick.png             # 选定图
  pick.alpha.png       # 抠图结果
  pick.edge.png        # 边缘距离图
  asset.json           # 完整复现信息
```
`asset.json` 内容：`{prompt, negative, seed, steps, cfg, model, size, refs:[{path, sha1}], graphHash, matte, anchors:{foot, hip, hand_l, head…}, pivots}`。

调用约定：
- 缓存键 = sha1（图结构 JSON 去掉文件名前缀 + 各参考图的 sha1）。命中缓存直接跳过，`--force` 才重新生成。
- 串行队列（8GB 显存）；使用自己的 `client_id`；**禁止全局 `/interrupt`**（huajing 可能同时在用同一个队列）；取消时用 `/queue {delete}` 并轮询确认已停止。
- 上传文件名 `mvs_<sha1前8位>_<原名>`；尺寸为 8 的倍数；编辑输入的长边 ≤1024。
- 图结构构建函数复制为 `tools/comfy/graphs.mjs`（从 `graphs.ts` 转写，文件头记录来源版本），**不在运行时依赖 `G:\huajing` 路径**。
- 锚点：`anchors:"auto"` 按 alpha 外接框估算（脚 = 底边中点，头 = 顶部区域质心）；多模态模型可以看 `grid` 输出的图修正，纯文本模型只用自动值。
- 沙箱：需要访问 localhost 和启动 Python，必须在沙箱外运行。报错信息里要写明这一点（见第 6 节 Bug 6）。

运行时 API（`src/assets.js`）：
```js
f.asset(id, { x, y, scale, rot, anchor: 'foot', depth: 0.3, warp, edge: 'watercolor', fallback })
f.pose(id, f.t, { fps: 8, sequence: ['contact','down','pass','up'] })   // 关键姿态按 8fps 切换（一拍三）
```

---

## 3. 角色自然动作与丝滑轨迹

### 3.1 新模块 `src/motion.js`（纯函数，全部由 t 决定）

**轨迹**
```js
const P = path([[x0,y0], [x1,y1], …], { kind: 'centripetal' })  // 向心 Catmull-Rom：无尖点、无过冲；整段一条曲线
P.at(s)        // s ∈ [0,1] 按弧长参数化（预建弧长查找表）
P.tangent(s)   // 单位切线
P.length
```
规范要求：一次连续的飞行只用一条 `path` 穿过所有途经点，**禁止拼接多段 `arcPt`**。

**时间曲线（修复停顿的核心）**
```js
const s = motion(t, [[2.2, 0], [5.3, 0.55], [6.85, 1]], { ends: 'ease', interior: 'smooth' })
```
- 用单调三次插值（Fritsch–Carlson）：中间关键帧处速度连续且不为 0，只在起点和终点 ease。
- 要停顿必须显式写 `{hold: true}`。
- **`kf()` 默认行为改为同样的逻辑**。原来"每段 smoothstep"的写法改名为 `kfStep()`，保留给确实需要逐段停顿的场合。

**拖尾**
```js
trail(g, f, P, sOf, { secs: 0.6, w0: 10, w1: 0, glow: 0.8, wobble: 4, samples: 24 })
```
- 按时间取历史位置 `P.at(sOf(t - i*dt))`（纯函数）；
- 用中点二次曲线平滑后，生成**渐细的填充带**（不是等宽描边）；
- 透明度沿长度衰减，叠加加法混合的柔光；
- 抖动按弧长计算，整条路径连续。

### 3.2 纯代码模式：骨骼 + IK + 步态（`motion.js` 中的 `rig`）

```js
const R = rig({ unit: u, proportions: 'child' | 'adult', bendKnee: 'forward', bendElbow: 'back' })
const G = gait(t, { speed, cadence, stride, phase, kind: 'run' | 'walk' | 'skip' })
// G 返回：脚目标点（含抬脚弧线）、骨盆偏移（每个周期上下两次，落地后最低）、骨盆侧摆、
//         躯干前倾（随速度与加速度变化）、与腿反向的手臂摆动、头部稳定补偿
const J = R.solve(G, { handTarget })   // 两段解析 IK（余弦定理），膝肘自然弯曲；超出长度时保持弯曲而不拉直
drawFigure(g, f, J, { body: 'ribbon', ink: true })   // 四肢用渐细带穿过关节画成一个整体，不画直棍
```
- 设计依据是标准跑步四个阶段：触地、下压、过渡、腾空。
- 大人和小孩的步频、步幅、相位必须不同（小孩步频高、步幅短）。
- **牵手约束**：两只手的 IK 目标设为共享中点，加一个带松弛量的弹簧；手臂长度约束会让肘部自然弯曲。
- **跟随运动**：发丝和衣摆是一条点链，第 i 个点取 `anchor(t - i*Δ)`（延迟跟随，纯函数），停止时叠加阻尼弹簧，用 `ribbon` 画出来。
- **头部**：用角色定义的颅骨加下颌轮廓，不用 `arc`。
- 遥测：`rig` 自动上报关节角度，供 audit 检测"木偶腿"（见 3.4）。

### 3.3 混合模式：关键姿态 + 代码形变

1. 用 `edit` 以角色设定图为参考，生成**姿态表**：奔跑 4 帧（触地 / 下压 / 过渡 / 腾空）、牵手、伸手、站立。全部要求纯色底、无投影，然后抠图。
2. 播放：按 8fps 硬切姿态（动画里的"一拍三"），**不在姿态之间交叉淡化**，否则会出现重影。切换时让边缘沸腾，掩盖跳变。
3. 姿态之间的柔和感由代码负责：
   - 对素材做 **2D 网格形变**（三角网格，按三角形做仿射 `drawImage`，或在 WebGL 中完成）；
   - 用骨骼控制点驱动呼吸、挤压拉伸、身体倾斜；
   - 头发和衣摆所在的网格行按高度加权，施加延迟摆动（与纯代码模式同一套跟随函数）。
4. 整体运动（位移、骨盆起伏、前倾）仍由 `gait()` 驱动，作用在素材的锚点上。所以即使姿态只有 4 张，重心和速度仍然自然。
5. **不推荐把身体部位单独生成再拼成纸偶**：AI 生成的部件接缝对不上。大动作靠整姿态切换，小动作靠网格形变。

### 3.4 检测（让文本模型也能发现问题）

`--audit` 对所有打了 `f.tag` 的运动实体逐帧采样，新增三项指标：
- **停顿**：镜头中段速度降到峰值的 15% 以下并持续超过 3 帧，报出时间区间；
- **折角**：2 帧之内运动方向变化超过 60°，报出时间和位置；
- **木偶腿**（来自 rig 遥测）：一个步态周期内膝角变化小于 25°，或骨盆起伏小于身高的 2%，或奔跑时躯干前倾小于 5°。

---

## 4. 创意转场体系（替换 `maskWipe` / `iris` 的现有实现）

### 4.1 统一模型

```
转场 = 遮罩来源（mask） × 遮罩推进方式 × 边缘处理（edge） + 可选的载体（carrier，画在两个镜头之上的物体）
```
- 从 `timeline.js` 拆出新文件 `src/transitions.js`。
- 遮罩是 p 的纯函数，遮罩贴图缓存。
- 转场可以在镜头边界之前开始，此时同时渲染 A、B 两个镜头（现有机制）。

### 4.2 内置五类

| 类型 | 写法 | 说明 |
|---|---|---|
| `occlude` 前景遮挡 | `{type:'occlude', carrier:(g,f,p)=>{…}, dur:.8}` | 载体（人物掠过、树影、飞鸟、浪头）从镜头前扫过；引擎在缩略图上实时计算载体覆盖率，**覆盖率 ≥98% 的那一帧切换**，保证看不到接缝。载体可以是 ComfyUI 生成的前景素材 |
| `matte` 有机遮罩擦除 | `{type:'matte', mask:'noise' \| 'asset:ink_bloom' \| fn, edge:{feather:24, pigment:.6, boil:true}}` | 灰度图按阈值推进（经典的亮度遮罩转场）。一张由 ComfyUI 生成的墨晕、浪花或云雾灰度图，就是一个有机转场。`noise` 使用域扭曲 fbm 噪声。边缘做羽化、颜料沉积加深和沸腾 |
| `match` 形态匹配剪辑 | 两个镜头各自声明锚点：`f.anchor('sun', x, y, r)` / `f.anchor('moon', …)`，转场写 `{type:'match', from:'sun', to:'moon'}` | 引擎缩放、平移 B 镜头，使两个锚点在切点完全重合，之后再缓动回 B 原本的构图；可选在锚点区域内用遮罩从中心扩散，或对简单形状用 flubber 变形 |
| `carry` 镜头动势衔接 | `{type:'carry', dir:[1,0], speed:2.4}` | A 的镜头速度延续到 B（甩镜头 / 摇镜头），合成时按方向叠加多次位移的低透明拷贝，近似运动模糊 |
| `bloom` 光源绽放 | `{type:'bloom', at:'anchor:beam'}` | 从光源锚点开始径向扩散的光，不是全屏一闪 |

- 保留 `dissolve`，但改成**亮度加权溶解**：B 先从 A 的亮部长出来，比线性透明度过渡更有水彩感。
- `iris` 保留，但默认改为软边加有机形状；硬边正圆需显式写 `edge:'hard'`。
- 删除"锯齿波浪 + 色条"的默认 `maskWipe`。

### 4.3 导演规范（写入 `CREATIVE_PLAYBOOK.md`）

- 分镜的 `out` 一栏必须写明**载体或锚点**，例如"灵体从镜头前掠过，带出海面"、"落日 → 灯笼"。只写 `dissolve` 视为没有设计。
- 全片转场类型至少用到三类；`dissolve` 不超过总数的三分之一。
- `audit` 增加转场检查：每个转场报出类型、实际时长，以及切点附近有没有出现空帧或接缝。

---

## 5. 真正学会风格 + 根治直线伪影

### 5.1 风格包 v2（`style_lab`）

现状：只有一张小参考图；只有全局统计；文字描述已乱码。改为四层：

| 层 | 内容 | 用途 |
|---|---|---|
| 1. 统计（保留并修正） | 多参考图；底色按画面边框像素加权判断（Bug 5）；支持日 / 夜等变体：`variants: { night: {...覆盖字段} }` | 调色 LUT、自动检查 |
| 2. 参考图库（新增，最关键） | `ref/` 存长边 ≥1024 的原图，外加分类截取的局部：`ref/crops/{sky, figure, edge, texture}/` | **直接作为 ComfyUI 多参考图编辑的输入**。混合模式"学风格"的主要途径就是让 Qwen 照着参考图画 |
| 3. 质感素材（新增） | 从参考图截取局部，用 Qwen 生成可无缝平铺的纸纹、晕染块、笔触贴图，存入 `textures/` | 代码层的图案填充和笔触盖印直接使用，让代码画出来的东西也带上参考图的质感 |
| 4. 视觉语法（重写） | 多模态模型按固定问题清单回答：造型语言、线条的有无 / 粗细 / 颜色、光源与明暗分层、构图与留白、人物比例、**参考图里没有什么**；写成 `grammar.md`（UTF-8 文件，由模型直接写入，**不经过命令行参数**） | 写场景时必读；例如"人物是无描边的发光纯白剪影"这类判断应写在这里 |

验收闭环：`style_lab test <id>` 用三种测试镜头（人物、风景、文字）各渲染一帧，与参考图拼成并排对照图，加上数值距离。多模态模型逐项对照 `grammar.md` 打分；不合格的项回到第 3、4 层修改。

说明：在 8GB 显存上训练 Qwen 风格 LoRA 不现实，不列入方案。

### 5.2 直线伪影根治

1. **引擎检测（任何模型都能读）**：`--audit` 新增长直线检测器。对每个关键帧计算逐行、逐列的梯度绝对值均值，找出跨越超过 60% 画幅、宽度不超过 6px 的突变行或列，报出 `shot, t, y/x, 长度占比`。同一检测顺带发现矩形块伪影（截图 1 角落的小方块）。
2. **lint 规则**：2D 层里，路径跨度超过画面宽度 50% 且整体曲率很小的 `stroke` 给出警告"疑似横贯直线"；brush 层的 `rectPts` 如果有一条边落在画面内（考虑镜头缩放后的可视范围）也给出警告。
3. **新工具**：
   - `skyWash(f, stops, {seed})`：整屏晕染，所有边界都放在画面外，内部用噪声打散色带分界；
   - `bandPts(y, amp, seed)`：有机波动边缘的色带，替代 `rectPts` 画大面积色块。
4. **规范**：画面里每一条可见的线都必须有叙事意图；装饰线不得横贯全屏；超过画宽 30% 的线必须有宽度和曲率变化（用 `ink()` 画）。
5. **场景层面**：删除 `drawSkyWarmStreaks`；地平线、海面、背景分界一律用 `bandPts` 或 ComfyUI 生成的背景图。

---

## 6. 工程 Bug 修复与落地路线图

### 6.1 Bug 修复清单

| # | 问题 | 文件 | 修法 |
|---|---|---|---|
| 1 | `init.mjs` 静默 `exit 1` | `scripts/init.mjs` | ① 全部逻辑包进 `main()`，加 `try/catch` 输出完整堆栈，并注册 `process.on('uncaughtException' / 'unhandledRejection')`；每一步打印进度。② 复制过滤器改为按相对路径的第一段判断：现在的 `includes('/out')` 会误伤 `outro.js`、`outline.js`、`output_*` 等文件。③ 调用 `npm.cmd` 时加 `shell: true`：Node ≥18.20.2 起，不经 shell 直接 spawn `.cmd` 会报 `EINVAL`，返回 `status: null`。④ 跨盘复制失败时打印源路径、目标路径和错误码。根因需在修复后重跑确认 |
| 2 | 切含封面图的 MP3 报错 | `tools/audio_grid.mjs` | 切片和解码 PCM 两处都加 `-vn -sn -dn -map 0:a:0` |
| 3 | 随机端口命中 Chromium 禁用端口 | 新建 `tools/lib/server.mjs`，`render.mjs` 和 `style_lab.mjs` 共用 | 端口在 20000–45000 之间随机选，排除 Chromium 禁用端口表（内置完整表，包括 6566、6665–6669、6697、10080 等）；遇到 `EADDRINUSE` 自动重试 |
| 4 | 片头闪现极短的残留字幕 | `tools/lyrics.mjs` | 一句歌词原本在 offset 之前开始，且裁剪后剩余时长小于 max(0.6s, 原时长的 40%) 时丢弃；片尾同理；输出被丢弃的行，供核对 |
| 5 | 暗底亮主体被判为亮底 | `tools/style_lab.mjs` | 判断底色时外圈 8% 的边框像素权重 ×4；面积最大的簇只作参考；支持多张参考图和 `--variant=night` |
| 6 | 沙箱提示缺失 | `tools/doctor.mjs`、`render.mjs`、`style_lab.mjs`、`comfy_asset.mjs`、`SKILL.md` | `doctor` 实测三件事：能否启动 Edge、能否写 `~/.mv-studio`、能否连接 8188。失败时明确提示"此命令需在沙箱外运行"；SKILL.md 加一张表，列出每个命令是否需要沙箱外 |
| 7 | **（新）** 风格文字描述乱码 | `tools/style_lab.mjs` | 中文内容只从 UTF-8 文件读取（`--notes=notes.md`）；写入前检测 U+FFFD 和典型乱码字符，发现即拒绝；`list` 时发现乱码给出警告 |
| 8 | **（新）** `kf` 在关键帧处停顿 | `src/core.js` | 见 3.1：默认改为连续速度，原行为改名 `kfStep` |

### 6.2 改动文件清单（控制体积）

| 类别 | 文件 |
|---|---|
| 新增 | `src/motion.js`（path / motion / trail / rig / gait / follow）<br>`src/transitions.js`<br>`src/assets.js`（f.asset / f.pose / 网格形变 / 边缘处理 / 光包裹）<br>`tools/comfy_asset.mjs`<br>`tools/comfy/graphs.mjs`<br>`tools/lib/server.mjs`<br>`references/HYBRID.md`<br>`references/MOTION.md`（含转场）<br>示例 `ex07_run_cycle.js`、`ex08_hybrid_asset.js`、`ex09_transitions.js` |
| 修改 | `src/core.js`：`kf`、`ink()`、调色 LUT、`skyWash` / `bandPts`、遥测<br>`src/timeline.js`：转场逻辑移出<br>`render.mjs`：audit 新增停顿 / 折角 / 木偶腿 / 直线 / 转场五项检测<br>`tools/lint.mjs`：直线、恒定线宽、`arcPt` 拼接、`rectPts` 边缘入画<br>`tools/style_lab.mjs`<br>`tools/lyrics.mjs`<br>`tools/audio_grid.mjs`<br>`tools/doctor.mjs`<br>`scripts/init.mjs`<br>`SKILL.md`：新增"代码还是混合"决策表、沙箱表，主角默认走混合<br>`references/STYLE.md`<br>`references/CREATIVE_PLAYBOOK.md` |
| 不做 | Qwen LoRA 训练、逐帧生成、身体部位拼接纸偶、Three.js 层 |

### 6.3 落地顺序（每步都有验收标准）

| 步 | 内容 | 验收 |
|---|---|---|
| A | Bug 1–8，加上直线和停顿检测器 | 《橙夏》现有源码跑 `--audit`，能报出 `drawSkyWarmStreaks` 那几条线的高度，以及 s01 在 5.2–5.4s 的停顿和折角 |
| B | `motion.js`：path / motion / trail / kf 修复 | 用 `path` 加 `trail` 重写 s01 光轨，逐帧拼图里看不到折角，audit 报告无停顿 |
| C | `rig` / `gait` / follow，以及 `ex07` | 双人牵手奔跑 audit 无木偶腿告警；逐帧拼图中膝盖有弯曲，骨盆有起伏 |
| D | `transitions.js` 五类转场与 `ex09` | 《橙夏》重做的五个转场中，`dissolve` ≤1 个 |
| E | `ink()`、边缘处理、调色 LUT、光包裹 | 同一帧里位图与代码层的接缝，在多模态模型的并排对照中判为"融合" |
| F | `comfy_asset.mjs`，加 BiRefNet 或纯色底兜底，以及 `ex08` | 一条命令从素材计划生成背景加角色姿态表，带缓存、可复现；ComfyUI 不在线时场景自动走代码兜底 |
| G | 风格包 v2 与 `style_lab test` | wojide 风格重新导入：底色判断正确、无乱码、有 `grammar.md` 和质感素材 |
| H | 文档定稿后，用混合模式重做《橙夏》 | 三张截图对应的问题全部消失；同一份场景代码在 `assets:'code'` 下也能完整出片 |

每一步完成后都应能单独交付使用，不依赖后续步骤。
