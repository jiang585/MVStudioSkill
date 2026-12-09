# mv-studio V4：绘画纯度门禁（已实施）

起因：《我记得》5.5 分钟实测（`E:\mvstudiotest\wojide-mv`）在 V3 的全部门禁下通过，成片却仍有 6 类问题：①代码画的声波带、圆环、几何太阳和 20 个黑胶/频谱/排版镜头；②自编标语和提前展示的歌词；③站立、相拥的角色悬在夜空里；④walk/reach/hug 各被同一套帧重复使用 4–7 次；⑤carry 硬甩、bloom 闪白、match 缩放、代码色块幕布转场；⑥图 5 的中心扩散效果很好，但只写在项目私有 helper 里，而且人物浮空、粒子是均匀圆点。

## 一、根因

| 问题 | V3 漏洞（代码位置） |
|---|---|
| 代码画面 | `plan_check` 把 `vinyl/visualizer/kinetic_type/lyrics` 当作“会动的主体”；档位 B 的文案明确允许“主歌/间奏切换为代码模式” |
| 代码装饰 | `lint` 用函数名白名单放行 `wave/ring/glow/mote/star/mask/carrier…`，`drawInkRingOrbit`、`drawWatercolorWaveBand`、`drawNoteMoteField` 都因名字逃逸；`@code-prop` 注释即可豁免 |
| 自编文字 | 三层门禁都不检查文字内容；项目里 `POETIC_PHRASES` 自定义字幕轨直接 `fillText` |
| 浮空 | 引擎没有“承托面”概念；`drawPaperActor` 用 `Math.min(y, H*0.845)` 随手钳位 |
| 机械复用 | 预算只统计帧数，不统计同一序列跨镜头使用次数 |
| 硬转场 | `transitions.js` 默认 occlude 载体就是代码椭圆色块；carry/bloom/match 均为合法类型 |

## 二、改动清单

| 文件 | 改动 |
|---|---|
| `template/tools/plan_check.mjs` | 新增 `visual`（hybrid 默认 `painted`，`graphic` 需用户批准）；新 BLOCK：`CODE_VISUAL_SHOT`、`CODE_DECOR_PLANNED`、`TEXT_OVERLAY`、`FLOATING_ACTOR`、`REUSED_SEQUENCE`、`BANNED_TRANSITION`、`FRAMING_MONOTONE`、`FRAMING_INVALID`、`VISUAL_MODE_UNAPPROVED`；`NO_ANIMATED_SUBJECT` 不再承认代码模式，改认 `bg.spread/living`、`fg`；档位 B 改为“镜型配比”；同序列帧只计一次预算 |
| `template/tools/lint.mjs` | 绘画 MV 取消函数名白名单与 `@code-prop`：fallback 之外任何路径+填充/描边 → `CODE_DRAWING`；`ink/paint/skyWash/bandPts/drawFigure`、`brush.*` → `CODE_DRAWING`；`MV.kit.vinyl/visualizer/kinetic_type/lyrics`（调用或解构）与 shots 内 `mode` → `CODE_MODE_IN_ART`；不读歌词数据的 `fillText`/`text()` → `NON_LYRIC_TEXT`；`out` 类型校验 → `BANNED_TRANSITION`；`tracks` 内的歌词轨合法；`@fx: glow|dust|haze` 径向辉光仅 WARN |
| `template/src/assets.js` | `ground:true` 地面吸附（读 bg 的 `groundY`）+ 径向渐变接触阴影；遥测新增 `support/footY/groundY/cropBottom/flip`；素材缺失上报 `missing`；新增 `f.spread()`（图 5 标准化：多瓣低频边缘 + 12fps 沸腾 + 可选 ComfyUI 墨迹纹理毛边）、`f.scatter()`（ComfyUI 贴图的非均匀景深成簇粒子）、`spreadMask()`；引擎函数标记 `__MV_ENGINE_DEPTH` |
| `template/src/transitions.js` | 新增 `occlude` 素材载体（`sweep/fall/rise/push/mist`，多层景深，预采样覆盖率曲线、峰值处切镜）、`spread`、`evolve`（同构图亮部先显）、`matte` 读 ComfyUI 灰度图；绘画 MV 中旧类型自动降级为溶解；导出 `occludeCoverage` |
| `template/src/core.js` | `f.spread/f.scatter/f.groundY`；镜头开始重置承托面；审片时拦截镜头层 draw() 内的 Canvas 填充/描边/文字；L2 新 BLOCK：`CODE_DRAWING`、`NON_LYRIC_TEXT`、`CODE_MODE_IN_ART`、`ASSET_MISSING`、`FLOATING_ACTOR`、`BANNED_TRANSITION`、`OCCLUDE_GAP`、`REUSED_SEQUENCE`（跨镜实际绘制帧重合 ≥60%）；WARN `CODE_FX_HEAVY` |
| `template/tools/comfy_asset.mjs` | `--kind=bg-plate|bg-sky|bg-evolve|fg-occluder|fx-sprite|matte-mask|detail`（自动提示词后缀与 role）；`--ground-y`、`--support` 写入 `asset.json`；新子命令 `meta` |
| `scripts/init.mjs` | `shots.plan.json` 模板改为 V4 字段（`visual/framing/groundY/support/angle/素材载体转场`） |
| `template/src/examples/ex10_painted_v4.js` | 新示例：相拥 + 中心扩散 + 花瓣贴图 + 银杏遮挡转场 + 细节特写 + 歌词轨 |
| `ex08`/`ex09` | ex08 转场改 `spread`；ex09 标注“仅 graphic 工程” |
| `SKILL.md`、`references/HYBRID.md`、`CREATIVE_PLAYBOOK.md`、`MOTION.md`、`API.md` | V4 六条铁律表、三档（均为 ComfyUI 绘制）、镜型配比、承托面三解法、自然转场写法、中心扩散范式、API 签名 |

## 三、门禁触发条件速查

| 代码 | 层 | 触发 |
|---|---|---|
| `CODE_VISUAL_SHOT` | Gate1 | painted 下 shot.mode ∈ vinyl/visualizer/kinetic_type/lyrics/spectrum/waveform/typography/rig/code |
| `CODE_DECOR_PLANNED` | Gate1 | 事件描述含 声波/频谱/波形/光环/丝带/色带/几何/圆日/光轨/音符粒子… 且事件未写 `asset`；或 `fx` 不在 glow/dust/haze/bokeh/grain/shadow/lightwrap |
| `TEXT_OVERLAY` | Gate1 | 非 title/credits 镜头的事件含 文字/字样/标语/竖排/排版/弧线文字…，或镜头有 text/caption/slogan/subtitle/quote 字段 |
| `FLOATING_ACTOR` | Gate1 / L2 | Gate1：地面类 support 且无 `bg.groundY`（0.45–1）且非 `crop:bottom`；空中类 support 无 `supportReason`。L2：脚底与地面线偏差 >2.5%H、本镜无 groundY、或代码声明空中但 plan 未授权（脚底出画不算） |
| `REUSED_SEQUENCE` | Gate1 / L2 | Gate1：`char|action|angle` 重复且后续镜无 `callback`。L2：某镜演员帧与前镜重合 ≥2 张且 ≥60% |
| `BANNED_TRANSITION` | Gate1 / L1 / L2 | carry/push/bloom/flashCut/match/curtain/iris/zoom/whip/wipe；occlude 非 `asset:` 载体；matte 非 `asset:` 遮罩 |
| `OCCLUDE_GAP` | L2 | 载体最大覆盖率 <92%（mist 除外） |
| `FRAMING_MONOTONE` | Gate1 | 连续 4 镜同景别；或景别种类 <3（>60s 时 <4） |
| `CODE_DRAWING` | L1 / L2 | L1：fallback 外函数有路径+填充/描边（位图遮罩合成仅 WARN），或调用代码笔刷/p5.brush。L2：镜头 draw() 内（引擎外）任何实心填充/描边，或含 brush 层 |
| `CODE_MODE_IN_ART` | L1 / L2 | 镜头使用代码模式或 `MV.kit.*` 代码模式原语（歌词轨除外） |
| `NON_LYRIC_TEXT` | L1 / L2 | 镜头内绘制文字（不读 `f.L` 歌词数据、无 `@title-card`；L2 以 plan `role` 判定片名/片尾） |
| `ASSET_MISSING` | L2 | painted 下素材或转场载体缺失、走了 fallback |

## 四、验证结果

| 对象 | 结果 |
|---|---|
| `wojide-mv` plan_check | 138 BLOCK：CODE_VISUAL_SHOT×21、CODE_DECOR_PLANNED×15、NO_ANIMATED_SUBJECT×21、BANNED_TRANSITION×43、TEXT_OVERLAY×6、FLOATING_ACTOR×26、REUSED_SEQUENCE×5、FRAMING_MONOTONE×1 |
| `wojide-mv` lint | 90 ERR：BANNED_TRANSITION×43、CODE_MODE_IN_ART×29、CODE_DRAWING×13、NON_LYRIC_TEXT×5（含 `POETIC_PHRASES` 字幕轨）；`drawDualBgMorphMask` 仅 WARN 建议改用 `f.spread` |
| `wojide-mv` L2 审计（c01+c05+c08 共 15 镜，V4 引擎） | 52 BLOCK：CODE_DRAWING×16、BANNED_TRANSITION×15、FLOATING_ACTOR×11、REUSED_SEQUENCE×6、NON_LYRIC_TEXT×4；s22 相拥镜三项全中 |
| `ex10_painted_v4.js` lint | 0 ERR |
| init 生成的 V4 `shots.plan.json` | PLAN PASSED |

**未验证**：用真实 ComfyUI 素材做一支完全合规的 V4 工程跑通 L2（`f.spread`/`f.scatter`/素材 occlude 的实际画面与耗时）。`mvstudiotest_v2`（《橙夏》V2）在 V4 下会因代码画的纸飞机、椰树、云而报 `CODE_DRAWING`，这是新规则的预期结果。
