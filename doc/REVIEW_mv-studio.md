# mv-studio 设计评审报告

> 评审对象：`design_plan.md`（架构）+ `opensource_tools.md`（工具清单），对照 `~/.claude/skills/painted-animation`（下称"原版"）的 `core.js / render.mjs / karaoke.js / music-video.md` 实际实现。
> 结论先行：方向对，但现方案有三个结构性错误——①把"模式"做成黑盒模板（与"不千篇一律"直接矛盾）；②低估了 p5.brush 与 2D 层混合的合成约束；③审片闭环默认模型"看得见"，DeepSeek 纯文本模式下整个质检链断掉。工具清单里约一半在 Windows + 国内网络下会踩坑或纯属冗余。

---

## 1. P0 致命隐患与必须修改项

### P0-1 "模式 = 黑盒模板" 会直接制造千篇一律
`registerMode('vinyl', { defaults, render })` + "单模式一键成片"意味着：模型最省力的路径是 `mode:'vinyl', opts:{...}` 调参出片。弱一些的模型（尤其 flash 档）一定会走最省力路径，结果每支黑胶 MV 都是同一个转盘 + 同一个模糊背景。

**改法**：模式 = **工具箱（kit）+ 一个示范预设（preset）**，而不是模板。
- 每个模式导出可组合原语：`vinyl.kit = { record, label, tonearm, sleeve, groovesShine }`，`visualizer.kit = { bars, ring, wave, particlesField, logBands }`，`lyrics.kit = { layoutLine, charTimes, karaokeFill, scrollY }`。
- `preset` 只是"一种用法的示范"，SKILL.md 明确写：**preset 只用于草稿/占位，成片中每个镜头的 draw 由你自己用 kit 组合**。
- 原语在任何 shot 的自定义 draw 里都能调用（黑胶唱片可以出现在水彩镜头里、被角色抱着跑），这才是"混搭"的真实含义，而不是图层叠加。

### P0-2 p5.brush 不能当"一个可随意叠放的图层"
原版的真实合成模型（`core.js`）是：p5 主画布是 **WEBGL**，p5.brush 把 wash/stroke **延迟写入 mask 层**，直到下一次 fill 才合成；任何非 brush 绘制前必须 `flushBrush()`（用一个离屏 1×1 透明 fill 强制合成的 hack）；最后 WebGL 画布 `drawImage` 到 2D 输出画布 `outC`，再画 letters → multiply 纸纹 → `overlayHook`。由此推出的硬约束：

| 坑 | 后果 | 规定 |
|---|---|---|
| brush 与 2D 交错绘制 | 未 flush 时 2D 内容出现在待合成的 brush 笔触**下面**，顺序错乱且难以察觉 | 每个 shot 内 **brush 层必须连续且位于最底**；引擎在 brush→2D 边界自动 flush，lint/运行时检测违规 |
| brush 画在透明底上 | p5.brush 的颜料混色假设下面有不透明纸面；透明底上预期出现暗边/发黑或 alpha 异常（需实测） | brush 只在**不透明 ground**上作画；"水彩盖在频谱上"要反过来做：先把 2D 内容 `image()` 进 WebGL 画布，再在上面 paint |
| 深色 ground | 颜料混合只会变暗，"午夜霓虹 + 水彩"必然发脏 | style 声明 `tone.ground: light/dark`；dark ground 下 watercolor 改用高 `washOp` 不透明水粉 + `glow()` 提亮 |
| 两个 brush shot 交叉转场 | 同一个全局 `brush` 单例 + 单 WebGL 画布，需串行两遍完整渲染 → 单帧成本 ×2，且两遍之间 brush 状态必须重置 | 转场期引擎负责：渲染 A → 拷贝 → 重置 brush → 渲染 B → 拷贝 → 2D 合成；文档写明"brush↔brush 转场尽量短" |
| 坐标系 | WEBGL 原点在中心（原版用 `translate(-W/2,-H/2)` 抹平），2D 原点左上；`camBegin` 是 p5 矩阵，2D 层拿不到 | 统一 `f.cam` 对象：`cam.apply(ctx2d)` / `cam.toScreen(x,y)`，所有层共享同一个世界坐标与相机 |
| 纸纹 | 原版静态 grain 以 multiply 覆盖全帧：对霓虹/可视化层会压暗 glow；静态纹理叠在运动画面上产生"纱窗感" | 纸纹/胶片颗粒是 **style 的 finish 层**，按 style 选 `paper(multiply, 静态)` / `film(soft-light, 按帧 hash 变化)` / `none`；可视化的高光层可选择在 finish 之上 |

### P0-3 "纯函数"规则的写法会把弱模型逼进死角，同时漏掉真正的坑
现写法"无 `Math.random()` / 跨帧可变状态"：
- **过严**：flubber 插值器、opentype 路径、文字排版测量都很贵，必须缓存。模型照字面理解会每帧重算（几秒/帧）或者不敢写缓存。
- **过松**：没覆盖 `Date.now()`/`performance.now()`/`requestAnimationFrame`、可视化常见的"峰值保持/衰减"、歌词"弹簧滚动"、粒子系统——这些在实时程序里天然有状态。

**改写为一条可检验的定义**：
> 输出只由 `t` 决定。任意顺序、任意 worker 渲染第 N 帧，结果必须一致。由确定性输入算出来的缓存（memo）允许；依赖"上一帧"的状态禁止。

并提供三件"合法有状态"的武器，否则可视化和歌词模式会被写得很僵：
1. **离线烘焙** `bake(key, fn)`：在 setup 里以固定 dt 跑一次模拟（粒子、群集、流体），结果按帧索引存数组，draw 时 `baked[frameOf(t)]`。这是把"天马行空的物理感"和纯函数调和的唯一干净办法。
2. **音频包络预计算**：峰值保持/attack-release 平滑在 `audio_grid` 里算好，运行时只读。
3. **闭式弹簧**：`springTo(t, events)`（原版 `ring()` 的推广），歌词滚动 = 每次换行一个弹簧事件之和。

### P0-4 `file://` + 远程资源 = 国内必炸，且失败方式是"60 秒超时无信息"
- 原版 `studio.html` 从 `fonts.googleapis.com` 拉字体，`waitUntil:'networkidle0'` + `document.fonts.load()`：国内网络下要么挂起要么静默回退到别的字体（`fonts.load` 对不存在的字体也会 resolve，**模型永远不知道字体没加载上**）。
- 新方案的 `audio_features.json`、`style.json` 若用 `fetch()` 读取：`fetch` 不支持 `file://`，用户双击打开 studio.html 预览直接失败。
- 原版 `pageerror` 只打印，然后仍等满 60 秒超时。Gemini/DeepSeek 写错一个括号 → 整页 `window.ready` 永不为真 → 60 秒后一句 timeout。

**改法**：
1. `render.mjs` 内置 30 行 `node:http` 静态服务（127.0.0.1 随机端口），所有资源走 http；`node render.mjs --serve` 给用户开 Edge 预览。
2. 模板里**零外链**，lint 检查 HTML/JS 中出现 `http(s)://` 即报错。
3. 字体本地化，加载后用 `document.fonts.check()` 校验，失败**直接报错退出**并列出缺失字体。
4. `pageerror` / 脚本加载失败 → **立即**退出，输出 `文件:行:列 + 错误 + 一行修复提示`（如 `Cannot redefine property: line` → "你在顶层定义了与 p5 同名的全局函数 line，放进 IIFE 或改名"）。

### P0-5 DeepSeek 纯文本模式下审片闭环完全失效
L3"多模态图/MP4 直审"是唯一能发现"画面像 PPT"的环节，纯文本模型看不见 sheet。L2 `audit.json` 现在只设想了冻结帧/黑屏检测，远远不够。

**改法**：`--audit` 产出**给文本模型读的结构化体检单**（见 P1-6），并让 helper 自动上报语义实体（`f.tag('koi', bbox)`），使文本模型能读到"koi 在 (0.62,0.40)，占画面 18%，3.1–5.0s 可见"。没有这个，DeepSeek 文本模式只能盲写。

### P0-6 依赖不锁版本、不 vendoring
原版 `centred()` 那段注释说明 p5.brush 小版本行为已经变过（缩放下笔触丢失）。`^2.2.3` 一升级就可能全片异常。
**改法**：`p5.min.js`、`p5.brush.js` 精确版本 **vendor 进 skill 的 `vendor/`**，脚手架直接复制，运行时零 `npm install`；`npm install` 只剩 `puppeteer-core` 等 Node 工具依赖（npmmirror 可用）。

### P0-7 Windows 命令必须 shell 无关
Gemini CLI 在 Windows 上可能经 PowerShell 5.1 / cmd 执行，DeepSeek Harness 可能是 bash。PowerShell 5.1 没有 `&&`，没有 `rm -rf`。
**改法**：SKILL.md 里所有命令只写单条 `node xxx.mjs ...`；清理、复制、检测环境全部做成 node 子命令（`node render.mjs --clean=frames:120-240`、`node tools/doctor.mjs`）。删掉 `new_project.ps1`，只保留 `node scripts/init.mjs`。

### P0-8 风格库存放位置会被更新覆盖，且旧项目不可复现
方案把用户风格存进 `E:\MVSkill\styles` 并"同步安装到 `~/.agents/skills/mv-studio/styles/`"：skill 一更新就覆盖用户风格；两处同步必然漂移；`index.json` 是可由目录扫描得出的派生数据，留着只会过期。
**改法**：
- 内置风格在 skill 里（只读）；用户风格库**唯一位置** `~/.mv-studio/styles/<id>/`。
- 删掉 `index.json`，`list` 时扫描目录。
- 项目 `useStyle('id')` 时**把风格目录复制进项目 `styles/`**（冻结），之后改库不影响旧项目；需要更新时显式 `style_lab pull <id>`。

---

## 2. P1 强烈建议优化项

### P1-1 保留 6 条"高杠杆美学原则"，写成"默认 + 违反需声明理由"
只留 4 条技术底线，从实际出片看会退化成 LLM 的默认审美：**居中大字 + 黑底霓虹粒子 + 匀速缓推镜头 + 每拍一闪 + 彩虹渐变 + 满屏 glow**。这就是"廉价 PPT/AI MV 味"。原版真正值钱的不是"禁止文字""禁止 3D"这类媒介规则（这些确实该放开），而是导演规则。保留以下 6 条，写法是**可检验的问题**，不是禁令；每条都允许违反，但要在 STORYBOARD 里写一句"此处故意违反，因为……"：

1. **每个镜头都有不可逆的变化**：同一镜头内相隔 2 秒的两帧，除了镜头运动和节拍脉冲外，画面状态必须不同（有事发生、有东西出现/消失/变形）。——反 PPT 第一条。
2. **能量映射**：副歌在画面上必须"更大"（密度、尺度、对比、剪辑频率至少一项明显提高）；全片能量曲线跟着歌走，而不是全程同一强度。
3. **分频分工，不要全员跟拍**：每一层只听一个声部（kick→缩放/冲击，snare→剪切/闪，vocal→文字，bass→底色呼吸）。"所有东西每拍都弹一下"是最常见的廉价感来源。
4. **一帧一个焦点**：观众该看哪里必须明确；文字可读时长 ≥ 中文约 4–6 字/秒；关键信息不落在安全区外。
5. **限色**：一个主色板 + 一个强调色；明度对比优先于色相对比；纯黑纯白、满屏 glow 只在"有意为之"时用。
6. **成为一个整体**：一个贯穿母题 + 一条色彩弧线 + 结尾呼应开头；转场有动机（match cut、跟动作剪、母题变形），而不是每次都 dissolve。

另加一份**"LLM 陈词滥调清单"**（clichés，不是技法禁令）：星空粒子开场、镜头匀速缓推 3 秒以上、每拍闪白、文字逐字淡入居中、频谱柱彩虹渐变、所有元素同频呼吸。写章前自查，撞了要么换、要么声明理由。

### P1-2 创意发散机制 + 跨项目去重（借鉴你小说方法论的"结构标记"）
- 分镜前强制产出 **3 个差异化概念**（视觉隐喻 / 模式组合 / 镜头语法三项都不同），再选一个；不让模型直接写第一个想到的。
- 维护 `~/.mv-studio/history.jsonl`：每支 MV 记录 `{概念, 母题, 主模式组合, 开场方式, 转场主类型, 风格id}`。新项目对比最近 5 条，重复项要换。这是"不千篇一律"最便宜也最有效的机制。

### P1-3 时间轴分两个概念：shots（画面）与 tracks（贯穿层）
歌词、全局频谱、颗粒层通常**跨越多个镜头**，挂在 shot 里会每次换镜头重置。改为：
- `shots`：画面主体，每个 shot 有自己的 layers 与进出转场；
- `tracks`：独立时间区间的覆盖层（lyrics / 全局 visualizer / finish），不受切镜影响。
`karaoke.js` 并入 lyrics 模式作为一个 preset，不再单独存在。

### P1-4 `AUDIO` API 做成"可表达的纯函数音频语法"
仅 `AUDIO.at(t)` 返回瞬时值不够，24fps 下原始频段会闪烁。建议：
- 特征按固定 **100 Hz** 采样（与视频 fps 解耦）。
- `A.v('bass', t)`（预平滑）、`A.raw('bass', t)`、`A.env('kick', t)`（attack/release 预计算包络）
- `A.since('kick', t)`：距上一次 kick 的秒数 → `Math.exp(-A.since('kick',t)*8)` 就是真鼓点驱动的脉冲，纯函数。
- `A.beat(t)`（拍相位）、`A.bar(t)`、`A.section(t)`（段落）、`A.energy(t)`（长窗能量，用于能量映射）。
- 数据输出为 `assets/audio_features.js`（`window.AUDIO_DATA=...`）或经 http 加载，二选一写死。

### P1-5 歌词：先吃现成的逐字时间，再谈 ASR
- LRC 解析器支持**增强 LRC（`<mm:ss.xx>` 逐字）**、网易云 `yrc`、QQ 音乐逐字格式（用户能从播放器拿到），零依赖拿到逐字时间。
- 无逐字时间时：字时刻默认均分，可选"吸附到该行区间内的人声 onset"。
- **副歌检测零成本方案**：LRC 中重复出现的歌词行 = 副歌，加上长窗能量曲线，基本够用，不需要 all-in-one。

### P1-6 `--audit` 设计成双通道：图给多模态，表给所有模型
每个 shot 一行，纯文本可读：
```
shot  t0-t1   ms/f  luma  contrast colorful motion  focus        text            beat_cut  issues
s03   8.4-11.2 1820  0.62  0.31     0.44     0.08    koi 18% c   "我在…" ok 6.2字/s  +0.02b   低运动>1.5s(9.1-10.8)
```
指标：平均亮度/对比/色彩度、帧差运动能量曲线（检出"静止超过 1.5 秒"）、切点距最近拍点偏差、调色板 ΔE（与 style 比）、文字 bbox 溢出/与背景对比度（由 `text` helper 上报）、语义实体位置与大小、实际加载字体、每 shot 耗时。外加每个关键帧一张 **32×18 的 ASCII 亮度缩略图**，给纯文本模型一点构图感。
冻结/黑屏/差分全部在页面内用 64×36 缩略图 `getImageData` 计算，不需要 pixelmatch + pngjs。

### P1-7 防 API 幻觉：运行时 Proxy + 单一签名文件
Gemini/DeepSeek 比 Opus 更容易编造 API（`api.drawGlowText`、`AUDIO.getBass()`）。
- `f`、`kit` 对象包一层 Proxy：访问不存在的成员立即抛错 `f.audio 不存在，是否指 f.A？可用：t, lt, k, A, S, L, cam, tag, rng`。
- 提供一份 `API.md`，**只有签名 + 一行说明 + 一行示例**，按对象分组，不写散文。

### P1-8 画幅可配
国内分发大量是 9:16（抖音/视频号）与 1:1。原版 `W,H` 硬编码 1920×1080。config 里加 `size: '1920x1080' | '1080x1920' | '1080x1080'`，所有 kit 用 `f.W/f.H` 和相对单位布局，preset 必须在三种画幅下都能看。

### P1-9 fps 按类型选
水彩手绘 24fps（甚至 onTwos 12fps）是风格；可视化/歌词滚动在 24fps 下明显卡顿，应可设 30/60fps。注明 brush 镜头在 60fps 下成本翻 2.5 倍。

---

## 3. 应该做减法砍掉/合并的部分

| 项 | 处理 | 理由 |
|---|---|---|
| `actors/` 三个原型 + `actor_core.js` | **V1 砍掉，延后 v2** | 原版单个 `clawd.js` 就 644 行。三套角色 ≈ 1500+ 行 API 要模型学，而 vinyl/visualizer/lyrics/kinetic 四个模式根本不需要角色。V1 至多把 clawd 移植为一个可换色的"团子"，作为 watercolor 的示例资产 |
| `adapters/gemini-*.md` + `deepseek-*.md` | **合并进 SKILL.md 一张"能力开关表"** | 两份适配文档必然漂移；差异其实只在"能看图吗/能看视频吗/能听音频吗"三项，决定走哪条审片路径 |
| `RULES_SAFETY.md` | **并入 SKILL.md** | 4 条规则 10 行，单独成文反而降低被读到的概率 |
| `karaoke.js` | **并入 lyrics 模式** | 与 lyric_scroll 功能重复 |
| `styles/index.json`、`export`、`import-pack`、双路径同步 | **删** | 见 P0-8；导出 = 复制文件夹 |
| `mixStyle(a,b,k)` 全字段混合 | **缩为 `S.blend` 只混数值与颜色** | 字体、笔刷类型、纹理类型是离散值，不能插值；风格切换主要发生在镜头边界 |
| `config.js` 的全局 `mode` | **删** | 与按镜头混搭冲突 |
| `layer: 'hybrid'` | **删** | 语义不清；表面类型只有 `brush`/`2d`（v2 加 `gl`） |
| `demo.js`"一次展示 5 种模式 + 风格切换" | **拆成 5 个小示例 + 1 个混搭示例** | 示例是弱模型最主要的学习来源；一个塞满所有东西的 demo 会教模型"每支 MV 都塞满所有东西" |
| `new_project.ps1`、`install_skill.ps1` | **改成 node 脚本** | 见 P0-7 |
| `studio.html` 的辅助线/模式风格预览 UI | **只留时间拖动条** | 给人用的，模型用不到；增加维护面 |
| 5 个预置风格 | **V1 留 3 个**（暖纸水彩 / 深色霓虹 / 淡墨宣纸） | 每个风格都要在 5 个模式 × 3 种画幅下调到能看，成本不低 |
| render.mjs 13 个 flag | 合并为：`--look`（sheet/strip/crop 合一）、`--audit`、`--preview`、`--frames`、`--encode`、`--clip`、`--serve`；`--doctor` 独立成 `tools/doctor.mjs`；`--style-swatch` 改为 `style_lab swatch <id>` | 减少模型记错参数 |

**V1 范围建议**：内核（合成管线 + shots/tracks + AUDIO + STYLE）+ 5 个模式各自的 kit 与 1 个 preset + style_lab（import/swatch/compare）+ audio_grid + lint + audit。其它全部 v2。

---

## 4. 开源工具去留裁决表

| 库 | 裁决 | 理由与真实坑点 | 推荐替代/用法 |
|---|---|---|---|
| **p5.js + p5.brush** | **必选保留** | 水彩质感的核心，无替代。坑：延迟合成、透明底、深色底、全局单例（见 P0-2）；小版本行为会变 | 精确版本 vendor 进 skill；封装成 `brush` surface，模型不直接碰 flush |
| **puppeteer-core** | **必选保留** | 复用本机 Edge，免下载浏览器 | 沿用原版 Edge 优先探测；加 http 服务与 fail-fast |
| **FFmpeg** | **必选保留** | 解码 PCM、切片、编码、淡入淡出全靠它 | `audio_grid` 用 `ffmpeg -f f32le -ac 1 -ar 22050 -` 取 PCM；`--preview` 也用它 |
| **acorn** | **必选保留** | 零依赖，给出精确 `文件:行:列` 的语法错误是最大价值；检测 `Math.random/Date.now/performance.now/requestAnimationFrame`、顶层同名 p5 全局 | p5 全局名单在运行时从 `window` 取，不硬编码；静态 lint + 运行时 pageerror 双保险 |
| **culori** | **保留（仅 Node 工具侧）** | OKLab/OKLCH、ΔE、对比度都准；纯 JS | 运行时只需 OKLab 混色与对比度，内联 ~40 行函数即可，免得页面再加载一个库 |
| **fft.js**（新增） | **必选新增** | MIT、纯 JS、快；替代 essentia 做 STFT | `audio_grid.mjs`：STFT → 对数频段 → 谱通量 onset → 自相关测速（输出多个候选 BPM，含半/倍速） |
| **subset-font**（新增） | **必选新增** | 基于 harfbuzz WASM，Windows 无需编译；把 5–20MB 的中文字体按本项目歌词子集化到几十 KB | `init`/`lyrics` 步骤自动子集化；同时解决 opentype.js 解析大字体慢和不支持 TTC 的问题 |
| **node-vibrant** | **替换** | 只给 6 个按饱和度/明度分桶的色样：**不给面积占比**（拿不到主背景色）；**黑白/水墨图常返回 null 色样**；拿不到明度结构 | 在已启动的 Edge 页面里用 canvas `getImageData` 解码（jpg/png/webp/avif 都支持）→ 下采样 → OKLab k-means（带面积权重）+ 明度/饱和度直方图。零新增依赖 |
| **sharp** | **剔除** | 虽然 0.33 起二进制走 npm 包（npmmirror 可装），但对本项目是冗余：统计在 Edge canvas 里做，模糊背景用 canvas `filter:blur()` 或 `ffmpeg -vf gblur` | Edge canvas / ffmpeg |
| **Rough.js** | **保留（2D 层手绘原语）** | 9KB，快，支持 `seed`。坑：默认每次调用随机 → 必须把 seed 绑到 boil 帧号，否则每帧乱抖；视觉语言与 p5.brush 水彩不同，混用会"两种手绘打架" | 封装为 `kit.rough`，自动 `seed = hash(key, BOILN)`；文档写明它属于"素描/涂鸦"风格，水彩镜头不要混用 |
| **opentype.js** | **保留（按需加载）** | 中文字形转路径确实是大杀器，但坑很多：①解析整套中文字体在每个 worker 里耗时数秒、内存数百 MB；②据我所知不支持 `.ttc`（Windows 自带的微软雅黑、宋体都是 ttc），需实测；③**汉字多轮廓带孔洞，p5.brush polygon 不支持孔洞，"口""回"会被填实**；④一行 10 个字就是几千个顶点，brush 几秒一帧 | 必须先 subset-font 子集化成单 TTF；字形填充走 2D canvas `evenodd` + 纹理遮罩，或只用 brush 描轮廓（inkLine），不要 brush 填字；结果 memo 缓存 |
| **flubber** | **留作外挂** | 2017 年后基本不维护但能用；只处理无孔简单多边形，汉字/复杂 SVG 效果差；插值器构建很贵，必须 memo（见 P0-3） | `kit.morph(a,b,key)` 内部 memo；仅用于简单形状变形 |
| **Essentia.js** | **剔除（核心）** | **AGPL-3.0**，随 skill 分发有许可风险；npm 包停在 2021 年；WASM 数 MB，Node 下喂数据别扭 | fft.js 自研基线；需要调性等高级特征时作为外挂 |
| **all-in-one** | **坚决剔除** | 依赖 PyTorch + madmom + **NATTEN（无 Windows wheel）**，Windows 原生基本装不上；模型权重走 HuggingFace，国内需镜像 | LRC 重复行 + 长窗能量曲线做段落；Gemini 可直接听歌标注段落（见第 6 节） |
| **stable-ts** | **留作外挂** | 比 WhisperX 依赖少，"已知歌词强制对齐"模式对中文唱段可用；需 torch，模型下载需 `HF_ENDPOINT=https://hf-mirror.com`；用 `python -m pip` 装 | 优先使用增强 LRC/yrc；只有纯文本歌词时才调用 |
| **WhisperX** | **剔除** | 依赖 pyannote/ctranslate2，Windows 坑多，与 stable-ts 功能重叠 | stable-ts |
| **Demucs** | **留作外挂（v2）** | torch + 约 1GB，CPU 处理一首歌要数分钟；收益是"鼓点只驱动鼓点"更准 | v2 再接；V1 用频段 + 谱通量近似 |
| **audioMotion-analyzer** | **剔除** | 绑定实时 Web Audio，无法逐帧确定性渲染 | 只借鉴其对数频段与柱子衰减"弹道"的设计，写进 visualizer kit |
| **pixelmatch** | **剔除** | Node 侧还要 pngjs 解码；冻结/黑屏/差分检测在页面内用缩略图更简单 | 页面内 `getImageData` 缩略图差分 |
| **Three.js** | **留作 v2 插件** | 可行，但需独立 WebGL 画布 + 每帧回读；本机 `kinetic-reel` skill 已有现成三维层代码 | v2 加 `surface:'gl'`，直接复用 kinetic-reel 的实现 |
| **hydra-synth** | **留作 v2 插件** | 坑：默认 `makeGlobal` 会注入 `osc/shape/src/out/render/time/noise` 等全局，与 p5 和你自己的全局冲突；默认自带时钟，需手动控时间才能确定性渲染 | v2，`makeGlobal:false` + 手动 tick |
| **gl-transitions** | **留作 v2** | 需要 A/B 两个镜头都渲染成纹理，再进 shader；V1 的 2D 遮罩转场已够用 | V1 用 2D 遮罩转场；v2 接入 |
| **Editly** | **剔除** | 依赖 `gl`（headless-gl）原生模块，Windows 上常编译失败 | 直接用 ffmpeg `concat`/`xfade` |
| **Remotion / Motion Canvas** | **剔除（仅借鉴）** | 架构不兼容；Remotion 有商业许可限制 | 借鉴 Motion Canvas 的链式时间轴写法给 kinetic_type 的 kit |

**字体（清单中缺失，必须补）**：随 skill 只附 2–3 套 OFL 字体（如霞鹜文楷、思源黑体、马善政），放全局 `~/.mv-studio/fonts/`，不要每个项目拷贝；项目里只放子集化后的文件。Windows 系统字体（微软雅黑/黑体/楷体）可作离线兜底，但提醒用户：商用视频使用微软雅黑存在版权争议。

---

## 5. `registerMode()` 与 `style.json` 接口修订

### 5.1 模式协议

```js
// src/modes/vinyl.js
MV.mode('vinyl', {
  surface: '2d',                  // 'brush' | '2d'（v2: 'gl'）——引擎据此分配画布与合成顺序
  params: {                       // 文档化默认值；layer.opts 浅合并覆盖
    rpm: 33.3, size: 0.42, label: 'cover'
  },
  setup(env) {                    // 每个页面加载执行一次；只做确定性准备（加载封面、建缓存、bake）
    return { cover: env.image('assets/cover.jpg') };   // 返回值冻结后作为 f.cache
  },
  kit: {                          // 可组合原语：任何 shot 的自定义 draw 都能用
    record(g, f, x, y, r, o) {},
    tonearm(g, f, x, y, angle, o) {},
    sleeve(g, f, x, y, w, o) {},
  },
  preset(g, f) {                  // 一个示范用法（草稿用），不是成片模板
    const { record } = MV.kit.vinyl;
    record(g, f, f.W / 2, f.H / 2, f.H * f.opts.size, { angle: f.t * f.opts.rpm / 60 * TAU });
  },
});
```

**帧对象 `f`**（单参数对象，取代 6 个位置参数，弱模型最容易传错位置参数）：
```
f.t        全局时间            f.lt   镜头内时间        f.dur  镜头时长     f.k = lt/dur
f.W f.H    画幅（可变）        f.A    音频 API          f.S    当前风格     f.L  歌词 API
f.cam      相机（apply(ctx) / toScreen(x,y)，所有表面共享）
f.rng(key) 确定性随机流         f.tag(name, bbox)  语义实体上报（供 audit）
f.opts     合并后的参数         f.cache  setup 返回值
```
`f` 与 `MV.kit.*` 都包 Proxy：访问不存在的成员抛出带候选的错误。

### 5.2 镜头与轨道

```js
shots([
  { at: 0, dur: 8.2, style: 'warm-paper',
    layers: [
      { surface: 'brush', draw(g, f) { /* 自写水彩场景，可调用 MV.kit.vinyl.record */ } },
      { mode: 'visualizer', draw(g, f) { MV.kit.visualizer.ring(g, f, { band: 'bass' }) },
        blend: 'screen', opacity: f => 0.6 + 0.4 * f.A.env('kick', f.t) },
    ],
    out: { type: 'maskWipe', dur: 0.5, mask: 'brushStroke' } },
  { at: 8.2, dur: 6, style: 'ink-wash', layers: [ /* ... */ ] },
]);

tracks([
  { from: 3.0, to: 60, mode: 'lyrics', draw(g, f) { /* 用 MV.kit.lyrics 自己排 */ } },
  { from: 0, to: 'end', finish: 'auto' },        // 按当前 style 选纸纹/胶片颗粒
]);
```

**引擎每帧管线**（写进 MODES_GUIDE，不让模型自己管）：
1. 找出活动 shot（转场期为 2 个）。
2. 每个 shot：brush 层（必须连续位于底部，否则报错）在 WebGL 画布上画于不透明 ground → 拷贝到该 shot 的离屏 2D 画布 → 按顺序叠 2D 层（带 blend/opacity）。
3. 转场：用 2D 遮罩/透明度合成两个 shot 画布；两遍 brush 之间重置 `brush` 状态。
4. tracks 按顺序叠加；`finish` 层按 style 选择。
5. 校验：NaN、未配对 cam、单帧耗时，异常即报出 shot id + layer 序号。

### 5.3 `style.json` Schema（v1）

设计原则：**所有字段可选**；用**跨模式的语义旋钮**（0–1 归一化）而不是某个模式的私有参数，由各模式自行映射；保留参考图与统计值，使"学得像不像"可以数值复核。

```jsonc
{
  "schema": 1,
  "id": "rainy-film",
  "name": "雨夜胶片",
  "source": { "refs": ["ref/01.jpg", "ref/02.jpg"], "learnedBy": "style_lab+gemini", "date": "2026-12-08" },

  "palette": {                         // 带面积权重的色彩角色，OKLCH 存储
    "ground":  { "c": "oklch(0.22 0.03 250)", "w": 0.55 },
    "ink":     { "c": "oklch(0.92 0.02 90)",  "w": 0.08 },
    "main":    [{ "c": "oklch(0.55 0.09 230)", "w": 0.22 }],
    "accent":  [{ "c": "oklch(0.75 0.16 40)",  "w": 0.03 }],   // 少而亮
    "light":   { "c": "oklch(0.95 0.05 80)" }
  },
  "tone": {                            // 明度结构——最容易学不像的维度
    "ground": "dark",                  // light | dark：决定 watercolor 是否改用不透明画法
    "key": 0.28,                       // 平均明度
    "contrast": 0.7,
    "satProfile": "accents-only",      // even | accents-only | muted
    "lumaHist": [/* 16 档 */]          // 用于 swatch 与参考图的数值比对
  },
  "surface": { "kind": "film", "amount": 0.35, "scale": 1.4, "animated": true },   // paper | film | halftone | none
  "edge":    { "softness": 0.6, "line": { "presence": 0.2, "weight": 0.4, "color": "ink|darker-local|none", "wobble": 0.3 } },
  "fill":    { "kind": "wash", "bleed": 0.5, "texture": 0.4 },   // flat | wash | gradient | halftone
  "light":   { "glow": 0.7, "bloom": 0.3, "direction": "top-left" },
  "depth":   { "atmosphere": 0.5 },    // 远处变淡变灰的程度
  "shape":   { "roundness": 0.7, "geometric": 0.2, "density": 0.35 },   // 形状语言与画面密度/留白
  "motion":  {                          // 常被遗忘的风格维度
    "energy": 0.4, "boilFps": 12, "camera": "floaty",    // steady | handheld | floaty | snappy
    "cutRate": "slow"
  },
  "type": {                             // 字体只引用本地文件
    "display": { "file": "fonts/LXGWWenKai.ttf", "weight": 700, "tracking": 0.05 },
    "lyric":   { "file": "fonts/LXGWWenKai.ttf", "weight": 400 }
  },
  "notes": {
    "artDirection": "雨后霓虹倒映在湿柏油路上，大面积冷暗，只有招牌是暖色……",
    "avoid": ["高饱和大面积暖色", "硬边几何"],
    "signature": "画面下三分之一总有倒影"
  },
  "modeHints": { "visualizer": { "free": "频谱做成雨丝而不是柱子" } }   // 自由文本，可选
}
```

运行时用法：`f.S.get('edge.softness', 0.5)`（缺省回退，绝不报错）、`f.S.color('accent', 0)`、`S.blend(a, b, k)` 只插值数值与颜色（OKLab），离散字段取 k 较大的一方。

**学风格的闭环**（文字 artDirection 单独用必然学不像）：
1. `style_lab import <img...>`：Edge 页面内统计 → 填 palette/tone/surface 的数值字段，并复制参考图缩略图进 `ref/`。
2. 多模态模型看参考图，补充 edge/fill/shape/motion/notes。
3. `style_lab swatch <id>`：渲染一张综合样张。
4. `style_lab compare <id>`：输出数值距离（调色板 ΔE、明度直方图差、饱和度分布差、边缘密度、高频颗粒能量）+ 一张"参考图 | 样张"并排图。多模态模型看并排图，纯文本模型读数值；差距大的维度回到第 2 步修改。

容易学不像的维度依次是：明度结构（tone）> 色彩面积比例 > 边缘软硬 > 颗粒尺度 > 线条有无与颜色 > 形状语言 > 运动气质。前三项必须靠统计值，后几项靠多模态描述 + 并排比较。

---

## 6. Gemini / DeepSeek 适配盲区（补充到 SKILL.md）

1. **能力开关表放在 SKILL.md 顶部**：
   | 能力 | 审片路径 |
   |---|---|
   | 只能读文本 | `--audit` 表 + ASCII 缩略图 + 语义实体；每轮必须引用具体数值说明改了什么 |
   | 能看图 | 加 `--look` 接触表（≤ 9 格，长边 ≤ 1600px；细节用 crop，图太大模型会自动缩小，细节看不到） |
   | 能看视频+听音频（Gemini） | 加 `--preview`（640×360、带音频的 MP4）看整体节奏与情绪 |
2. **Gemini 看视频的坑**：Gemini 默认按约 **1 fps 采样视频**，用 MP4 检查卡点或转场必然漏看。MP4 只用来判断整体节奏、情绪和音画氛围；帧级同步仍然用 `--look` 的 strip 模式（逐帧排列）。Gemini 能听音频，这是独有优势：让它听原曲标注段落与情绪起伏，并试听 `audio_grid --click` 生成的"原曲 + 节拍器"音频，确认 BPM 测得对不对（自动测速半速/倍速错误很常见）。
3. **防"没看就说好"**：审片模板强制两段式——先逐格写"看到了什么"（引用时间戳），再对照分镜的 reads 写判断；不允许出现无时间戳的结论。
4. **完成判据要明确**：每一步写"完成标准"（如"所有 shot 在 audit 中无 issues，或每条 issue 已在 STORYBOARD 写明接受理由"），否则 Gemini 倾向于早早宣布完成，DeepSeek 长循环中容易遗忘约束。
5. **纠错预算**：同一错误连续出现两次 → 必须重读 API.md 相应段落再改；单个 shot 迭代 ≥ 5 轮仍不过 → 简化该镜头并在报告里注明。
6. **示例优先于规则**：弱模型改一个能跑的示例，远比根据 API 文档从零写可靠。每个模式提供一个可直接复制的 shot 文件，并在 SKILL.md 写明"先复制示例再改"。
7. **关键约束首尾重复**：纯函数和 brush 层顺序这两条，在 SKILL.md 开头写一次，在示例代码文件顶部注释里再写一次（模型写代码时离示例更近）。
8. **术语表固定**：一个概念只用一个词（shot / track / layer / kit / preset / style），中英文混用要固定写法。DeepSeek 在术语不一致时容易把"镜头/分镜/片段"理解为三个不同的东西。
9. **长片并行**：沿用原版 music-video.md 第 4 节的子任务做法（先自己做完一章作为参照，每个子任务只改自己的文件）；Antigravity 的多 agent 与 DeepSeek Harness 的子任务都适用，单独写一页说明。
10. **安装路径**：Gemini CLI、Antigravity、DeepSeek Harness 各自读取 skill 的目录不同（你现有安装用的是 `~/.agents/skills` 给 DeepSeek Harness），`init` 脚本要分别部署并在 `doctor` 里检查；具体路径以各工具当前文档为准，需实测。
