# mv-studio 修订版设计方案（基于评审）

> 本文是对 `design_plan.md` 的逐项修改方案，只描述"改成什么样"，不含实现代码。理由与坑点详见 `REVIEW_mv-studio.md`。
> 标记：【改】= 替换原方案，【增】= 新增，【删】= 移除，【延】= 延后到 v2。

---

## 一、设计哲学（替换原第一节）

### 1. 技术底线：仍是 4 条，但改写措辞【改】

| # | 底线 | 检测方式 |
|---|---|---|
| 1 | **输出只由 `t` 决定**：任意顺序、任意 worker 渲染第 N 帧结果一致。确定性缓存（memo）允许；依赖上一帧的状态、`Math.random/Date.now/performance.now/requestAnimationFrame` 禁止 | acorn 静态检查 + `--audit` 抽帧重渲比对 |
| 2 | 不在顶层定义与 p5 同名的全局 | 运行时从 `window` 取 p5 全局名单比对；pageerror 即时报错 |
| 3 | 一个 shot 内 brush 层连续且位于底部；`cam` 成对；无 NaN 几何 | 引擎运行时校验，报出 shot id + layer 序号 |
| 4 | 单帧耗时超阈值只提醒，不阻断 | `--audit` 输出每 shot ms/frame |

### 2. 导演原则：6 条"默认做法，违反需写理由"【增】

不是禁令，是在 `STORYBOARD.md` 和 `--audit` 里各过一遍的检验问题。任何一条都可以违反，只要在分镜对应镜头旁写一句"故意违反，因为……"。

1. 每个镜头都有不可逆变化（同镜头相隔 2 秒的两帧，除镜头运动与节拍脉冲外必须不同）。
2. 能量映射：副歌在密度/尺度/对比/剪辑频率至少一项明显高于主歌。
3. 分频分工：每一层只听一个声部，不要全员每拍都弹。
4. 一帧一个焦点；歌词可读时长按中文约 4–6 字/秒；关键内容在安全区内。
5. 限色：主色板 + 一个强调色，明度对比优先；纯黑纯白与满屏 glow 只在有意时使用。
6. 整体性：一个贯穿母题 + 一条色彩弧线 + 结尾呼应开头；转场有动机。

### 3. 反千篇一律机制【增】

- **陈词滥调清单**（clichés，写在 `CREATIVE_PLAYBOOK.md`）：星空粒子开场、匀速缓推 >3 秒、每拍闪白、居中逐字淡入、彩虹渐变频谱柱、所有元素同频呼吸。撞了就换，或写理由。
- **三概念发散**：分镜前必须给出 3 个在"视觉隐喻 / 模式组合 / 镜头语法"三项上都不同的概念，再选一个。
- **跨项目去重**：`~/.mv-studio/history.jsonl` 每支 MV 一行 `{date, concept, motif, modes, opening, mainTransition, style}`；新项目与最近 5 条比对，重复项要换。

---

## 二、架构（替换原第二节）

### 1. 模式 = 工具箱 + 示范，而不是模板【改】

- 每个模式导出 **kit**（可组合原语）和一个 **preset**（示范用法）。
- SKILL.md 明写：preset 只用于草稿/占位；成片每个镜头的 `draw` 由模型用 kit 自己组合。
- 任何镜头都能调用任何模式的 kit（水彩镜头里可以出现黑胶唱片、频谱可以变成雨丝）。

V1 五个内置模式与其 kit 范围：

| 模式 | surface | kit 原语（V1） |
|---|---|---|
| watercolor | brush | `paint / inkLine / ribbon / glow / boilSeed`（沿用原版）+ 一个可换色示例角色 |
| vinyl | 2d | `record / label / tonearm / sleeve / grooveShine` |
| visualizer | 2d | `logBands / bars / ring / wave / dotsField`（衰减"弹道"来自预计算包络） |
| lyrics | 2d | `layoutLine / charTimes / karaokeFill / scrollY(闭式弹簧) / verticalLine` |
| kinetic_type | 2d | `glyphBoxes / stagger / slam / split / pathText`（链式时间轴写法借鉴 Motion Canvas） |

### 2. 时间轴：shots + tracks【改】

- **shots**：画面主体，每个 shot 有 `at / dur / style / layers / out`。
- **tracks**：跨镜头的覆盖层，有独立的 `from / to`：歌词、全局频谱、finish（纸纹/胶片颗粒）。
- 原 `karaoke.js` 并入 lyrics 模式作为 preset【删】。

### 3. 合成管线（由引擎负责，模型不碰）【增】

每帧：
1. 找活动 shot（转场期 2 个）。
2. 每个 shot：brush 层在 WebGL 画布上、画于不透明 ground → 拷贝到该 shot 的离屏 2D 画布 → 依次叠 2D 层（`blend` / `opacity`）。brush→2D 边界自动 flush。
3. 转场：2D 遮罩/透明度合成两个 shot 画布；两遍 brush 之间重置 `brush` 状态。文档提示 brush↔brush 转场尽量短（成本 ×2）。
4. 叠 tracks；finish 层按 style 选择 `paper(multiply,静态) / film(soft-light,按帧变化) / none`。
5. 校验：NaN、cam 配对、耗时、语义实体越界。

统一相机对象 `f.cam`：`apply(ctx2d)`、`toScreen(x, y)`，WebGL 与 2D 共用同一世界坐标。

### 4. 帧对象与模式协议【改】

单参数帧对象 `f` 取代 `render(ctx,t,lt,dur,opts,api)` 6 个位置参数：

```
f.t  f.lt  f.dur  f.k(=lt/dur)  f.W  f.H
f.A（音频） f.S（风格） f.L（歌词） f.cam
f.rng(key)  f.tag(name,bbox)  f.opts  f.cache
```

模式注册：`MV.mode(name, { surface, params, setup(env), kit, preset })`。
- `setup` 每次页面加载执行一次，只做确定性准备，可调用 `env.bake(key, fn)` 离线烘焙模拟。
- `f` 与 `MV.kit.*` 包 Proxy，访问不存在成员时抛错并列出可用成员。
- 【删】`layer: 'hybrid'`；【延】`surface: 'gl'`（Three.js / hydra / gl-transitions 走这里）。

镜头写法示意：

```js
shots([
  { at: 0, dur: 8.2, style: 'warm-paper',
    layers: [
      { surface: 'brush', draw(g, f) { /* 自写场景 */ } },
      { mode: 'visualizer', draw(g, f) { MV.kit.visualizer.ring(g, f, { band: 'bass' }) },
        blend: 'screen', opacity: f => .6 + .4 * f.A.env('kick', f.t) } ],
    out: { type: 'maskWipe', dur: .5 } },
]);
tracks([
  { from: 3, to: 60, mode: 'lyrics', draw(g, f) { /* 用 MV.kit.lyrics */ } },
  { from: 0, to: 'end', finish: 'auto' },
]);
```

### 5. 音频接口【改】

`tools/audio_grid.mjs`（ffmpeg 解 PCM + fft.js）输出，特征固定 100 Hz 采样，与视频 fps 解耦：

| API | 含义 |
|---|---|
| `A.v(band,t)` / `A.raw(band,t)` | 预平滑值 / 原始值（band: rms/bass/mid/treble/bands[i]） |
| `A.env(name,t)` | 预计算 attack-release 包络（kick/snare/vocal 近似） |
| `A.since(name,t)` | 距上一次事件秒数 → 真鼓点驱动的纯函数脉冲 |
| `A.beat(t)` / `A.bar(t)` | 拍相位 / 小节 |
| `A.energy(t)` | 长窗能量（用于能量映射） |
| `A.section(t)` | 段落（LRC 重复行 + 能量曲线推断；Gemini 可听歌人工标注覆盖） |

- BPM 输出多个候选（含半速/倍速），`--click` 生成"原曲+节拍器"供核对。
- 数据经本地 http 服务加载（见第五节），不走 `file://` fetch。

### 6. 歌词接口【改】

- 解析器支持：标准 LRC、增强 LRC（`<mm:ss.xx>` 逐字）、网易云 yrc、QQ 音乐逐字格式。
- 无逐字时间：均分，可选吸附到行内人声 onset。
- 中文字体按本项目歌词自动子集化（subset-font）。
- 【延】stable-ts 强制对齐作为外挂，仅在只有纯文本歌词时调用。

### 7. 画幅与帧率【增】

- `config.size`: `1920x1080 | 1080x1920 | 1080x1080`；所有 kit 用 `f.W / f.H` 相对布局，preset 必须三种画幅都可用。
- `config.fps`: 水彩默认 24（可 onTwos），可视化/歌词可设 30/60；文档注明 brush 镜头 60fps 成本约 ×2.5。

---

## 三、风格系统（替换原第三节）

### 1. 存放位置【改】

| 位置 | 内容 |
|---|---|
| skill 内 `styles/` | 内置风格（只读），V1 三个：暖纸水彩 / 深色霓虹 / 淡墨宣纸 |
| `~/.mv-studio/styles/<id>/` | 用户风格库唯一位置：`style.json` + `ref/`（参考图缩略图）+ `swatch.jpg` |
| 项目 `styles/<id>/` | `useStyle` 时复制冻结；`style_lab pull <id>` 显式更新 |

【删】`index.json`（list 时扫目录）、`import-pack`、双路径同步；导出 = 复制文件夹。

### 2. 学风格闭环【改】

1. `style_lab import <img...> --id=x`：在 Edge 页面内 `getImageData` → OKLab k-means（带面积权重）+ 明度/饱和度直方图 + 边缘密度 + 高频颗粒能量 → 填数值字段，复制参考缩略图到 `ref/`。
2. 多模态模型看参考图，补 edge/fill/shape/motion/notes。
3. `style_lab swatch x`：渲染综合样张（五个模式各一小格）。
4. `style_lab compare x`：输出数值距离（调色板 ΔE、明度直方图差、饱和度分布差、边缘密度差、颗粒能量差）+ "参考 | 样张"并排图；差距大的维度回到第 2 步。纯文本模型只用数值。

### 3. Schema 原则【改】

- 所有字段可选，`f.S.get(path, default)` 缺省回退，永不报错。
- 用跨模式语义旋钮（0–1）而非模式私有参数，由各模式自行映射。
- 分组：`palette`（带面积权重的色彩角色，OKLCH）/ `tone`（ground light|dark、key、contrast、satProfile、lumaHist）/ `surface` / `edge` / `fill` / `light` / `depth` / `shape` / `motion`（energy、boilFps、camera、cutRate）/ `type`（本地字体文件）/ `notes`（artDirection、avoid、signature）/ `modeHints`（自由文本）。
- `tone.ground: dark` 时 watercolor 自动改用高不透明度水粉 + glow。
- 混合：`S.blend(a,b,k)` 只插值数值与颜色（OKLab），离散字段取占比大的一方；风格切换主要发生在 shot 边界。【删】全字段 `mixStyle`。

完整 Schema 示例见 `REVIEW_mv-studio.md` 第 5.3 节。

---

## 四、质检与审片（替换原 L1/L2/L3）

| 层 | 工具 | 输出 | 适用模型 |
|---|---|---|---|
| L0 环境 | `tools/doctor.mjs` | node/ffmpeg/Edge/字体/各 agent 的 skill 安装路径 | 全部 |
| L1 静态 | `tools/lint.mjs`（acorn） | `文件:行:列 + 错误 + 一行修复提示`；外链检测 | 全部 |
| L1.5 加载 | render.mjs fail-fast | pageerror / 脚本加载失败 / 字体 `fonts.check` 失败立即退出 | 全部 |
| L2 体检 | `--audit` | 每 shot 一行：ms/f、亮度、对比、色彩度、运动能量、低运动区间、焦点实体（来自 `f.tag`）、文字可读性与溢出、切点距拍点、调色板 ΔE、实际字体；每关键帧 32×18 ASCII 亮度图；导演原则 1–5 的自动可测部分 | 全部（纯文本模型唯一依据） |
| L3 看图 | `--look`（sheet/strip/crop 合一） | ≤9 格、长边 ≤1600px；strip 逐帧用于卡点 | 能看图 |
| L4 看视频 | `--preview` | 640×360 带音频 MP4；只判断整体节奏/情绪（Gemini 默认约 1fps 采样，不能用于卡点） | Gemini |

审片规则：
- 两段式：先逐格写"看到了什么"（带时间戳），再对照分镜 reads 下判断；无时间戳的结论无效。
- 完成标准：audit 无 issues，或每条 issue 在 STORYBOARD 写明接受理由。
- 纠错预算：同一错误连续两次 → 重读 API.md 对应段落；单镜头迭代 ≥5 轮 → 简化该镜头并在报告注明。

冻结/黑屏/差分全部在页面内用 64×36 缩略图计算。【删】pixelmatch。

---

## 五、运行环境（新增节）

- render.mjs 内置 `node:http` 静态服务（127.0.0.1 随机端口）；`--serve` 打开 Edge 预览。
- 模板零外链；字体全部本地。
- p5 / p5.brush 精确版本放 skill `vendor/`，脚手架直接复制；`npm install` 只装 puppeteer-core、acorn、fft.js、subset-font、culori（Node 侧）。
- 所有文档命令只写单条 `node ...`，不出现 `&&`、`rm`、通配符；清理用 `node render.mjs --clean=frames:a-b`。
- 字体：skill 附 2–3 套 OFL 字体放 `~/.mv-studio/fonts/`；项目只放子集化结果；Windows 系统字体作离线兜底并提示微软雅黑商用风险。

---

## 六、模型适配（替换原 adapters/ 两个文件）

【删】`adapters/gemini-antigravity.md`、`adapters/deepseek-harness.md`，改为 SKILL.md 顶部一张能力开关表：

| 能力 | 审片路径 | 额外做法 |
|---|---|---|
| 仅文本（DeepSeek 文本模式） | L0–L2 | 每轮修改必须引用 audit 数值说明改了什么 |
| 能看图（DeepSeek 多模态等） | + L3 | 细节用 crop，不靠大图 |
| 能看视频听音频（Gemini） | + L4 | 听原曲标段落与情绪；试听 `--click` 核对 BPM |

通用措施：
- 示例优先：每个模式一个可直接复制的 shot 文件；SKILL.md 写"先复制示例再改"。
- 关键约束（底线 1、3）在 SKILL.md 开头和示例文件顶部注释各写一次。
- `API.md` 只写签名 + 一行说明 + 一行示例。
- 固定术语表：shot / track / layer / kit / preset / style / surface，一个概念一个词。
- 长片并行沿用原版 `music-video.md` 第 4 节做法，单独一页 `references/PARALLEL.md`。

---

## 七、修订后目录结构（替换原第四节）

```text
e:\MVSkill\
├── SKILL.md                    # 流程 + 4 底线 + 6 原则 + 能力开关表 + 术语表（≤250 行）
├── README.md
├── vendor\                     # p5.min.js、p5.brush.js（精确版本）
├── styles\                     # 3 个内置风格（只读）
├── references\
│   ├── API.md                  # 签名速查
│   ├── MODES.md                # 合成管线、shots/tracks、kit 列表、自定义模式写法
│   ├── STYLE.md                # 学风格闭环与 Schema
│   ├── CREATIVE_PLAYBOOK.md    # 6 原则展开、陈词滥调清单、三概念发散、去重
│   ├── MUSIC.md                # 音频/歌词流程（含 LRC 格式、BPM 核对）
│   └── PARALLEL.md
├── scripts\
│   └── init.mjs                # 脚手架 + 多 agent 安装
└── template\
    ├── package.json
    ├── studio.html             # 只留时间拖动条
    ├── render.mjs              # --look / --audit / --preview / --frames / --encode / --clip / --serve / --clean
    ├── tools\
    │   ├── doctor.mjs
    │   ├── lint.mjs
    │   ├── audio_grid.mjs      # 含 --click
    │   ├── lyrics.mjs          # LRC/增强LRC/yrc 解析 + 字体子集化
    │   └── style_lab.mjs       # import / swatch / compare / list / pull
    └── src\
        ├── config.js           # duration, size, fps, audio, lyrics, style（无全局 mode）
        ├── core.js             # 合成管线、cam、f 对象、Proxy、遥测
        ├── audio.js  styles.js  lyrics.js  timeline.js
        ├── modes\  registry.js  watercolor.js  vinyl.js  visualizer.js  lyrics.js  kinetic_type.js  _template.js
        └── examples\           # 5 个单模式示例 + 1 个混搭示例
```

【延】`actors/` 三原型、`mode_3d`、`hydra`、`gl-transitions`、Demucs、stable-ts 集成。

---

## 八、工具清单修订（替换原 `opensource_tools.md` 第六节"最小最强组合"）

- **核心内置**：p5 + p5.brush（vendor）、puppeteer-core、FFmpeg、acorn、fft.js、subset-font、culori（Node 侧）、Rough.js（2D 手绘原语，seed 绑 boil 帧）、opentype.js（按需，先子集化，字形填充走 2D evenodd）。
- **外挂（检测到才用）**：stable-ts、flubber；v2：Demucs、Three.js、hydra-synth（`makeGlobal:false`）、gl-transitions。
- **剔除**：node-vibrant、sharp、Essentia.js、all-in-one、WhisperX、audioMotion-analyzer、pixelmatch、Editly、Remotion、Motion Canvas（只借鉴写法）。

---

## 九、落地顺序

1. 内核：http 服务 + fail-fast + 合成管线 + `f` 对象 + shots/tracks（用原版 watercolor 跑通一个镜头）。
2. audio_grid + lyrics 解析 + 字体子集化。
3. 四个 2D 模式的 kit 与 preset + 6 个示例。
4. `--audit` 体检表 + `--look` + `--preview`。
5. style_lab 闭环 + 3 个内置风格（三种画幅 × 五个模式样张验收）。
6. SKILL.md / references 定稿，在 Gemini CLI 与 DeepSeek（文本 + 多模态）各跑一支 30 秒 MV 验收。
