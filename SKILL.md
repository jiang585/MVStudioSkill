---
name: mv-studio
description: Extensible code-driven + ComfyUI hybrid MV studio ("mv-skill" / "mv-studio") for Gemini and DeepSeek (multimodal or text-only). Creates watercolor animation, vinyl record spin, audio visualizer, lyric scroll, kinetic typography, hybrid AI-asset MVs (Qwen-Image 2.1 + BiRefNet), and custom plug-in modes — with image-based style learning & persistent style library, smooth IK/spline motion, cinematic transitions, offline-safe local rendering (Edge/Chrome + FFmpeg), and anti-mechanical creative direction. Use when the user says "使用mv-skill", "用mv-skill", "mv-studio", or asks to create an MV, lyric video, music visualizer, vinyl animation, kinetic-type video, watercolor short, import a visual style from an image, or extend MV modes.
---

# mv-studio (V4)

纯代码 + 本地 ComfyUI（Qwen-Image 2.1 + 原生 BiRefNet）混合渲染的多形态 MV 创作工作室。所有命令均采用单条 `node ...` 形式（PowerShell 5.1 / cmd / bash 通用），模板零外链。V3 引入 Gate 1 分镜产能硬门禁 + L1/L2 自动阻断防 PPT 体系 + `--evolve` 时间切片审片。**V4 再加一道绘画纯度门禁：绘画/叙事 MV 的一切可见画面元素 100% 由 ComfyUI 绘制，代码只搬运位图；禁止自编文字、浮空角色、机械复用和硬转场。**

## 首次触发引导（当用户说“使用 mv-skill”或未给出完整需求时）

不要直接开始写代码，也不要堆砌技术术语。先简明友好地给出以下引导清单，让用户选择或提供信息（若用户已给出部分信息，只追问缺失项）：

1. **先确认本次目标**（可组合）：
   - **做一支 MV / 动画短片**
   - **导入一张或多张参考图学习新风格**（发图片路径 + 风格名，学完永久保存在 `~/.mv-studio/styles/`，支持日/夜多变体）
   - **扩展一种全新的 MV 模式**（描述想要的视觉形态，走 `MV.mode` 插件接入）
2. **如果做 MV，请用户提供（按需提供，缺项都有兜底）**：
   - **音频文件**：`.mp3` / `.wav` / `.m4a`（可选，无音频也能做纯动画）
   - **歌词文件**：标准 `.lrc`、增强逐字 `.lrc`、网易云 `.yrc`、QQ 逐字格式，或直接贴纯歌词（可选）
   - **封面图 / 风格参考图**：做黑胶旋转 MV 或按图学风格时提供（可选；支持多图）
   - **时长与灵感**：做全曲还是副歌/高潮片段（如 20–40 秒）？有没有画面想法或情绪基调？（没想法我可以先出 **3 个完全不同的创意概念** 给你挑）
3. **请用户选择偏好（全部有默认值，可随意混搭）**：
   - **MV 形态（可单选，更鼓励跨段落混搭）**：手绘水彩动画（`watercolor`）、黑胶/专辑旋转（`vinyl`）、音频可视化（`visualizer`）、歌词滚动/卡拉 OK/竖排诗词（`lyrics`）、纯文字动态排版（`kinetic_type`），或自定义新形态
   - **制作管线（铁律：禁止推荐“代码动画为主 + 几张底图”的阉割混合！）**：
     - 只要涉及**人物、叙事、水彩、绘本、剪纸、动漫场景**，**必须默认推荐完整 `hybrid` 多帧模式**（人景强制分离 + 角色 5–8 帧 `f.pose()` 真多帧表演 + 具象道具全走 ComfyUI 抠图）；
     - 只有用户明确只要**纯文字排版 / 黑胶转盘 / 音频频谱可视化**（无具象人物和故事场景）时，才使用 `code` 纯代码模式，并在 `shots.plan.json` 写 `"visual": "graphic"` + `visualApprovedNote`；这类形态**不能与绘画叙事 MV 混剪**；
     - **严禁向用户推荐“轻量混合（代码艺术动画为主 + 4~6 张底图，10~15 分钟）”这类会必然退化成静态图 + 廉价矢量贴片的伪选项！**
   - **时长与多帧档位（长曲 >60s 必须如实提供以下三档；三档画面都 100% 由 ComfyUI 绘制，不存在“代码画面档”）**：
     - **档位 C（精品选段满配，默认首选推荐）**：截取 35–60s 高潮/精华段，全镜人景分离 + 5–8 帧完整多帧演出；
     - **档位 B（镜型配比）**：演员多帧镜约 40%，其余为 **空镜微动**（同构图双底图 `f.spread` 扩散 / 局部流动 / 前景视差）和 **细节特写**（单道具 3–4 帧），角色动作入动作库后**换机位、换景别重新生成**再用；**严禁**用黑胶、声波、频谱、排版镜头填充时长；
     - **档位 A（全曲满配多帧）**：每镜都有多帧表演 + 强制分章并行（按 `bench.json` 如实报出挂机小时数）。
   - **画幅与帧率**：`16:9` 横屏（`1920x1080`，默认）/ `9:16` 竖屏抖音视频号（`1080x1920`）/ `1:1` 方形（`1080x1080`）；帧率默认水彩 `24fps`，可视化/纯文字可选 `30` 或 `60fps`
   - **美术风格**：内置 3 套（`warm-paper` 暖纸水彩 / `dark-neon` 深色霓虹 / `ink-wash` 淡墨宣纸）、已保存的个人风格（先跑 `node tools/style_lab.mjs list` 列出），或发图现学；支持跨段落切换风格
   - **推进节奏**：先看 **3 个差异化概念 + 分镜** 确认后再制作（默认推荐），还是直接一条龙生成

---

## 能力开关表 & Windows 沙箱命令表

| 当前模型能力 | 必走质检路径 | 额外做法 |
|---|---|---|
| 仅文本（DeepSeek 文本/推理） | **L0 → L1 (`lint`) → L2 (`--audit`)** | 读 V3 体检表（`motnG/motnL/novelty/actorFps/frozen` 与全部 BLOCK 指标）及 32×18 ASCII 图；每轮修改必须引用具体数值 |
| 能看图（DeepSeek 多模态等） | **+ L3 (`--evolve` + `--look`)** | **必看 `--evolve=all`（6帧演进+差异热图+时间切片图，平直横纹即 PPT）**；另抽查动作条（`comfy_asset.mjs strip`）与转场接缝 strip（`--look=a:b`） |
| 能看视频与听音频（Gemini） | **+ L4 (`--preview`)** | 听原曲标段落情绪、试听 `--click` 核对 BPM；MP4（约 1fps 采样）**只判断整体节奏/情绪**，查动态真伪与穿模仍用 `--evolve` / `--look` |

| 命令 | Windows 沙箱内可运行？ | 说明 |
|---|---|---|
| `tools/lint.mjs` / `tools/audio_grid.mjs` / `tools/lyrics.mjs` / `render.mjs --encode` / `--clean` | **是** | 纯 Node / FFmpeg 操作工作区内文件 |
| `render.mjs --audit/--look/--preview/--clip/--frames` | **否（需沙箱外）** | 需拉起无头 Edge（沙箱内 Edge 会报权限/userDataDir 错误） |
| `tools/style_lab.mjs` / `scripts/init.mjs --install` / `--history` | **否（需沙箱外）** | 需拉起 Edge 或读写 `~/.mv-studio` 与家目录 skill 路径 |
| `tools/comfy_asset.mjs` | **否（需沙箱外）** | 需连接本地 `127.0.0.1:8188` 并按需启动 `E:\ComfyUI` |

## 固定术语表（全流程只用一个词）

`shot`（画面镜头） · `track`（跨镜头贯穿层：歌词/全局频谱/finish） · `layer`（镜头内绘制层） · `kit`（模式可组合原语，成片必用） · `preset`（仅示范占位） · `style`（风格包 + `grammar.md`） · `surface`（`'brush'` 或 `'2d'`） · `asset`（离线生成的混合位图素材，必带 `fallback`）

## 5 条技术安全底线（由 L1/L2 硬门禁强制阻断，绝不可自行豁免）

1. **输出只由 `t` 决定**：任意顺序、任意 worker 渲染第 N 帧结果一致。确定性缓存与离线烘焙 `bake()` 允许；禁止依赖上一帧状态及 `Math.random / Date.now / performance.now / requestAnimationFrame`。
2. **不污染 p5 全局**：场景代码必须包裹在 IIFE `(() => { ... })()` 内，顶层禁止定义与 p5 同名的全局符号。
3. **合成与几何安全**：同一 `shot` 内 `surface:'brush'` 层必须连续位于最底层且画在不透明 ground 上；`cam.beginP5()` / `cam.endP5()` 成对；禁止 `NaN` 几何。
4. **离线素材不阻塞渲染**：渲染时永不调用 ComfyUI；每个 `f.asset` / `f.pose` 必须提供代码 `fallback`。
5. **人景强制分离（V3 新增铁律）**：**背景底图（`role: 'bg'`）中严禁出现任何需要表演的角色或主体**（包括返工阶段也严禁在底图上 `edit` 加人）；所有演员和会动的具象道具一律单独生成多帧透明序列 + BiRefNet 抠图，由 `f.pose()` 驱动。

## V4 绘画纯度铁律（绘画/叙事/艺术 MV 默认生效；由 plan_check + lint + audit 三层 BLOCK）

| # | 铁律 | 检测代码 |
|---|---|---|
| 1 | **画面 100% ComfyUI 绘制**：背景、景物、道具、前景遮挡、角色、转场载体、飘落粒子、扩散墨迹全部是 ComfyUI 位图。代码只允许：位移/缩放/旋转、`f.pose` 多帧驱动、`f.spread` 同源双底图羽化扩散、`@fx` 极克制局部辉光与空气尘、原词歌词轨。声波带、圆环装饰、频谱条、几何太阳、均匀圆点粒子、p5.brush 笔刷一律禁止；素材缺失不得用 fallback 出片 | `CODE_VISUAL_SHOT` `CODE_DECOR_PLANNED` `CODE_DRAWING` `CODE_MODE_IN_ART` `ASSET_MISSING` |
| 2 | **不编文字**：画面上只能出现片名/片尾（plan 标 `role:"title"/"credits"`）和按 LRC 时间轴出现的原词歌词（`tracks` 歌词轨）。自编标语、方案名、提前展示歌词、竖排信笺小字全部禁止 | `TEXT_OVERLAY` `NON_LYRIC_TEXT` |
| 3 | **不浮空**：站/走/坐/拥抱的角色必须踩在可见承托面上：底图声明 `groundY`，角色用 `f.pose(..., {ground:true})` 吸附并自动加接触阴影。纯天空场景用三种解法之一：①半身裁到画面底边（`crop:"bottom"`）②底图画出云丘/星海地面（`--kind=bg-sky`）③剧情真在飞/漂/水下时写 `support` + `supportReason` | `FLOATING_ACTOR` |
| 4 | **不机械复用**：同角色同动作同机位只能用一次；再次出现必须换机位/景别重新生成，或在 plan 写 `callback` 说明呼应意图 | `REUSED_SEQUENCE` `FRAMING_MONOTONE` |
| 5 | **自然转场**：`carry/push/bloom/flashCut/match/curtain/iris` 与代码色带幕布全部废止。只用 `occlude`（ComfyUI 抠图前景：枝叶/帘/花瓣/雾/水/门窗穿越，`carrier:"asset:<id>"`，覆盖率需 ≥92%）、`spread`、`evolve`、`matte`（`mask:"asset:<灰度图>"`）、`cut`、`dissolve`（≤1/4） | `BANNED_TRANSITION` `OCCLUDE_GAP` |
| 6 | **中心扩散范式**：情绪转折（相拥、相认、天亮）优先用同构图双底图 `f.spread(idA, idB, p, {origin, texture})` 从情绪中心有机扩散；中心人物照样必须落地，周围粒子用 `f.scatter` 的 ComfyUI 花瓣/尘絮贴图 | 同上 |

## 6 条导演原则（默认遵循，打破时在分镜旁写明理由）

1. **每个镜头有持续演化与丰富内容**：严禁单张静态空景或动作 2 秒播完就定格到底！每个镜头（含尾声）必须规划**早/中/后三段递进变化**，且包含**前景动态事件 + 中景环境生机 + 远景光色演化**至少 3 层内容；混合模式人物表演需用 **5–8 帧完整动作弧线 + 尾段风动微循环** 占满镜头时长（单帧静置 ≤ 1.5–2s）。
2. **能量映射**：副歌在密度、尺度、对比度或剪辑频率至少一项明显高于主歌。
3. **分频分工**：每层只听一个声部，不要全员每拍一起弹。
4. **一帧一个焦点**：中文歌词约 4–6 字/秒，关键内容在安全区内。
5. **限色克制与 100% 原创叙事**：主色板 + 一个强调色，明度对比优先；无叙事意图的横贯直线禁止出现；**参考图只学习配色/笔触/光影语法，严禁机械复制参考图中的人物、建筑、道具或剧情桥段**。
6. **整体性与自然转场**：贯穿母题 + 色彩弧线 + 首尾呼应；转场只用 V4 自然类型（`occlude` 素材载体 / `spread` / `evolve` / `matte` 素材遮罩 / `cut`），`dissolve` 不超过总数的 1/4；每个转场在分镜里写明**载体是什么画面元素**（“一阵银杏叶从镜前扫过”而不是“转场”）。

---

## 工作流与门禁

### Gate 0：初始化、环境自检、风格与音频准备
```text
node <skill>/scripts/init.mjs <project-dir> --size=1920x1080 --fps=24 --style=warm-paper --assets=hybrid
node tools/doctor.mjs
node <skill>/scripts/init.mjs --history
```
- **导入参考图学风格**：阅读 [references/STYLE.md](references/STYLE.md)，支持多参考图与 `--variant=night`，**中文描述必须直接写 UTF-8 的 `grammar.md`，禁止经 Windows 命令行传长中文**。
- **处理歌曲/歌词**：阅读 [references/MUSIC.md](references/MUSIC.md)，运行 `audio_grid.mjs`（含 `--click` 核对 BPM）与 `lyrics.mjs --subset-font`。

### Gate 1：三概念发散 + 机器可读分镜 + 真实产能预算（硬门禁）
阅读 [references/CREATIVE_PLAYBOOK.md](references/CREATIVE_PLAYBOOK.md)：
1. 先输出 **3 个在“视觉隐喻 / 模式组合 / 镜头语法”三项上均不同的概念**，避开 `history.jsonl` 最近 5 条与陈词滥调清单。
2. 编写 `STORYBOARD.md` **并配套机器可读的 `shots.plan.json`**（V4 每镜必填 `framing`（empty/detail/close/medium/wide…）、`bg.groundY`（有角色站立时）、actor 的 `support`/`angle`、`out` 的载体；单镜时长默认 ≤ 8s，写明 `long` 理由最多 12s，超过 12s 必须拆镜；相邻事件 ≤ 3s；循环动作 ≥ 8 帧、叙事表演 ≥ `max(4, min(8, ceil(dur/1.5)))` 帧；背景提示词禁含表演人物；总时长 > 60s 必须按 [references/PARALLEL.md](references/PARALLEL.md) 划分 30–45s 章节）。
3. 运行 Gate 1 强制校验并测算真实显卡耗时：
```text
node tools/plan_check.mjs shots.plan.json assets/gen.plan.json
```
4. **超预算分流（严禁静默降级，严禁用代码画面填时长）**：若预计显卡耗时超过预算，必须按 `bench.json` 向用户如实报告真实耗时并给出 **A（全曲满配多帧分章挂机）/ B（镜型配比：演员多帧镜约 40% + ComfyUI 空镜微动 + 细节特写，动作库换机位复用）/ C（缩短为 35–60s 高潮精华满配多帧版）** 三选一，用户确认后将 `tier` 与 `tierApprovedNote` 写入 `shots.plan.json` 重跑 `plan_check.mjs` 通过，才允许进入离线生图。
5. 若走 `hybrid` 模式，按 [references/HYBRID.md](references/HYBRID.md) 跑 `node tools/comfy_asset.mjs plan assets/gen.plan.json` 或 `action` 动作库。

### Gate 2：复制示例并逐镜构建
- 阅读 [references/API.md](references/API.md)、[references/MODES.md](references/MODES.md) 与 [references/MOTION.md](references/MOTION.md)。
- **先复制 `src/examples/` 中最接近的示例再改**（含 `ex07_run_cycle.js`、`ex08_hybrid_asset.js`、`ex09_transitions.js`）。
- 所有多帧角色切换统一走 `f.pose()`（原生支持非均匀时间表 `keys` + 尾段微循环 `tailLoop`），严禁手写 `if (f.lt < ...)` 或 `Math.floor(f.lt*k)%2` 眨眼。
- 每次修改后先跑 L1 静态阻断检查：`node tools/lint.mjs`（拦截 `CODE_DRAWING` / `NON_LYRIC_TEXT` / `CODE_MODE_IN_ART` / `BANNED_TRANSITION` / `MANUAL_POSE_SWITCH` / `SHOT_PLAN_MISMATCH`；V4 不再有函数名白名单，`@code-prop` 豁免已取消）。
- 角色一律 `f.pose(id, f.lt, { ..., ground: true })`；情绪转折用 `f.spread()`；飘落物用 `f.scatter()`（见 [references/HYBRID.md](references/HYBRID.md) 第 V4 节）。

### Gate 3：分级阻断质检 + `--evolve` 动态真伪审片
```text
node render.mjs --audit
node render.mjs --evolve=all --out=out/check/evolve.jpg
node render.mjs --look=3.5:4.4 --cols=6 --w=260 --out=out/check/seam.jpg
node render.mjs --preview=0:12 --out=out/check/preview.mp4
```
- **动态真伪审片（禁止只看每镜 1 格静图接触表）**：必须查看 `render.mjs --evolve` 生成的 **6 时刻演进 + 局部差异热图 + 中线时间切片图**（静态 PPT 在时间切片图上呈平直横纹）。每镜审片必须点名“具体哪个元素在哪两个时间戳发生了什么变化”，回答“镜头缓慢推进”一律视为不合格。
- **硬完成判据（取消“补一句解释即放行”豁免）**：`--audit` 必须输出 **`0 项 BLOCK`（退出码 `0`）**，包括 `STATIC_SLIDESHOW`、`BG_DOMINANT_STATIC`、`FROZEN_ASSET`、`POSE_RATE_LOW`、`OVERLONG_SHOT`、`STRAIGHT_LINE`、`STALL`、`SHARP_CORNER`，以及 V4 的 `CODE_DRAWING`、`NON_LYRIC_TEXT`、`CODE_MODE_IN_ART`、`ASSET_MISSING`、`FLOATING_ACTOR`、`REUSED_SEQUENCE`、`BANNED_TRANSITION`、`OCCLUDE_GAP`。**模型主观觉得“画面很美”绝不能推翻 BLOCK**；纠错连错 2 次必重读 `API.md`，单镜 ≥ 5 轮未过则向用户汇报。

### Gate 4：成片渲染与记录历史（带源码指纹硬门禁）
```text
# 修改场景后务必先清理旧帧缓存再渲染，防止续传机制复用旧 PNG！
node render.mjs --clean=frames
node render.mjs --frames --workers=4
node render.mjs --encode --audio=assets/clip.m4a --out=out/video.mp4
node <skill>/scripts/init.mjs --record-history --concept="..." --motif="..." --modes="..." --opening="..." --transition="..." --style="..."
```
- `--frames` / `--clip` 开渲前会自动核对 `out/check/audit.json` 是否存在、源码指纹是否最新、且 `BLOCK == 0`，任一不满足直接拒绝渲染。
- **严禁 Agent 擅自使用 `--override="原因"`**：只有在用户在对话中明确批准放行某个镜头时才可使用 `--override`，所有记录写入 `out/check/overrides.log` 且必须在最终交付报告中原样列出。

## 按需查阅文档
- [references/API.md](references/API.md) — 帧对象 `f`、`A/S/L/cam`、轨迹/IK/压感墨线/素材渲染精确签名
- [references/MODES.md](references/MODES.md) — 合成管线、5 大模式 `kit` 与自定义模式插件协议
- [references/MOTION.md](references/MOTION.md) — V2 弧长样条、双关节 IK 步态、5 类创意转场与防直线伪影
- [references/HYBRID.md](references/HYBRID.md) — Code + ComfyUI（Qwen-Image 2.1 + BiRefNet）混合架构与无缝融合技术
- [references/STYLE.md](references/STYLE.md) — 四层风格包、`grammar.md` 视觉语法清单与 `test` 闭环
- [references/CREATIVE_PLAYBOOK.md](references/CREATIVE_PLAYBOOK.md) — 6 条导演原则、陈词滥调清单与天马行空技法
- [references/MUSIC.md](references/MUSIC.md) — 100Hz 音频分析、多格式歌词与字体子集化
- [references/PARALLEL.md](references/PARALLEL.md) — 长 MV 分章并行协作契约
