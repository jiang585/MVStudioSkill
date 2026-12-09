# mv-studio V3：长 MV 退化为 PPT 的根因诊断与升级方案（待评审，未改任何文件）

## 核查范围与证据来源

| 类别 | 已读文件 |
|---|---|
| 已安装的 Skill | `C:\Users\HP\.agents\skills\mv-studio`：`SKILL.md`、`HYBRID.md`、`CREATIVE_PLAYBOOK.md`、`lint.mjs`、`render.mjs`、`core.js`（`auditTimeline()` 在 1019 行起）、`assets.js` |
| 失败样本 | `e:\mvstudiotest\wojide_full`：`STORYBOARD.md`、`assets/gen/*/asset.json`、`audit.json`、`lib_wojide.js`、`c01`–`c08` |
| 合格样本 | `e:\mvstudiotest_v2`：`chengxia_v2.js`、`assets/gen`、`audit.json` |
| 本机生成能力 | 本地 ComfyUI（Qwen-Image 2.1 + 原生 BiRefNet）；已按用户要求明确**不引入 MiniMax H3 视频补间** |

**更正上一版方案的一处误判。** V2 方案说"`style.json` 的中文描述是 GBK 乱码"。这是我的终端用 GBK 代码页打印 UTF-8 文件造成的显示错误，文件本身是正常 UTF-8（本次已用 `python -X utf8` 复核）。V2 的 Bug 7（只从文件读中文、写前校验）作为防御措施没有坏处，但它不是《橙夏》风格学得不像的原因。

---

## 一、关键对照数据

| 指标 | 《橙夏》V2.2（合格） | 《我记得》全曲（失败） |
|---|---|---|
| 总时长 / 镜头数 | 38.5s / 6 镜 | 329.9s / 20 镜 |
| 单镜平均时长（最长） | 6.4s（8.9s） | 16.5s（31.9s） |
| ComfyUI 素材数 | 约 37 张，其中动作帧约 29 张 | 33 张，其中动作帧 9 张 |
| 每张素材覆盖的成片秒数 | 约 1.0s | 约 10s |
| `f.pose()` 调用次数 | 有（8 帧跑步序列等） | **0** |
| 前景演员面积（audit tags） | 33%–104% | 纸船 1–2%；只有 3 个演员镜头达到 27–32% |
| 画面运动量 `motn` | 0.050–0.084 | 13/20 镜低于 0.020，最低 0.008 |
| `LOW_MOTION` 阈值 | — | **0.002**（失败样本的最低值也高出 4 倍） |
| 演员换帧频率 | 8fps 序列 | `Math.floor(f.lt*0.75)%2` 两帧来回切，约 0.55–0.95fps（就是你看到的"眨眼"） |

---

## 二、根因诊断（按三类拆开）

### A. Skill 文档与流程设计的缺陷

1. **从没规定单镜时长的上限。** 原版 painted-animation 的经验是"一句歌词一个画面，1.4–4 秒"，V2 系列把这条丢了。失败样本的分镜里，每个歌词段落直接对应一镜，13–32 秒。镜头越长，需要的素材越多，Agent 也越倾向于用一张图撑满整镜。
2. **Gate 1 没有产能与预算规划。** 文档只要求"三概念 + 分镜 + `gen.plan.json`"，从不计算"这个分镜需要多少帧素材、显卡要跑几个小时"。到了 5 分半的长曲，Agent 发现做不完，就在自己的执行过程中把方案降成每镜一张静图，用户和门禁都看不到这次降级。
3. **"背景与演员分离"从未写成铁律，反而有文档在鼓励反面做法。** HYBRID.md 写的是"同源多参考图生成，先生成底图，再以本镜底图做 edit"。失败样本照着做了，但做法是把人物直接画进背景图：
   - `bg_s07_alley_pair`：对 `bg_warm_alley` 执行 edit，提示词是"只在巷子中景……自然融入两个……剪影背影人物"；
   - `bg_s04_scissors_art`：直接文生图，提示词写"三道……剪纸皮影人物……抬手用一把……小剪刀"。

   这些人物成了背景像素，从源头上就不可能动。这就是"剪刀剪包袱、小巷散步、暮色惜别画死在背景里"的直接原因。
4. **演员表演只给了"跑步循环"一种范式。** HYBRID.md 第 2 节整节都在讲 8 帧跑步的 IK 引导图。剪、看、牵、拥抱、挥手这类叙事动作完全没有工作流，Agent 只能手写 `if (f.lt < 3.6) …` 来切 5 张互相独立生成的图（`char_child_f1`–`f5` 都是对同一张 ref 单独 edit 出来的）。
5. **硬规则只写在 Markdown 里，完成判据可以自己豁免。**
   - "5–8 帧占满镜头""单帧静置 ≤1.5–2s""禁止静态空景""非必要不手画具象物"都没有任何代码校验。
   - Gate 3 的完成判据写的是"无**未解释的** STRAIGHT_LINE / STALL…"，Agent 补一句解释就算通过。
6. **代码层的"合法职责"描述太宽，被当成了画道具的许可。** HYBRID 允许代码画"光晕、拖尾、微粒、涟漪"，失败样本借此写了 `drawPaperBird`（三角形）、`drawPaperLeaf`、`drawCopperCoin`、`drawTimeCircle`、`drawPaperBoat` 等具象道具，全片 91 次调用，都没走 `fallback` 分支。
7. **陈词滥调清单列了"镜头匀速缓推超过 3 秒无事件"，但工具链没有对应的检测**，而失败样本的主体正是这种画面。`lib_wojide.js` 的 `drawBg()` 就是 `f.asset(bg, { scale: zoom, warp: false, edge: 'none' })`，每镜 `zoom: lerp(1.06, 1.15)` 推 14 秒。所谓"双底图融变" `drawDualBg()` 实际上只是整图透明度交叉淡化。
8. **源码与安装目录已经分叉。** `C:\Users\HP\.agents\skills\mv-studio` 有 7 个文件比 `E:\MVSkill` 新（如 `SKILL.md` 12-08 22:07 对 15:18，`assets.js`、`comfy_asset.mjs`、`HYBRID.md` 等）。说明后续修改是直接改在安装目录里的，下一次从 `E:\MVSkill` 安装就会覆盖掉。

### B. L1 / L2 / L3 自动化工具链的漏洞

| 环节 | 漏洞（含代码位置） | 后果 |
|---|---|---|
| L1 `lint.mjs` | 只检查技术底线（语法、p5 全局、非确定性、外链、cam 配对），视觉问题全是 WARN。对 `f.pose`、`f.asset` 的用法和项目时长毫无感知，也不读 `STORYBOARD` 和 `gen.plan` | PPT 级工程 0 ERR 通过 |
| L2 采样方式 | 每镜等距采 10 帧：32 秒的镜头每两个样本相隔约 3.5 秒，`motion` 是这两帧缩略图（64×36）的像素差 | 一张图缓慢推镜头，3 秒内放大约 2% 就能产生 0.008–0.02 的差值，**被当成了"有运动"** |
| L2 运动指标 | 没有区分整体变换（推拉摇移）和局部运动 | 纯推镜头和真实表演得分接近 |
| L2 阈值 | `LOW_MOTION` 要求 `avg(motArr) < 0.002`（core.js `auditTimeline`） | 实际上永远不会触发 |
| L2 素材感知 | `f.asset` 只上报 tag 名、面积、位置，不上报**这张图在镜头里有没有换帧**、是背景还是演员；`f.pose` 的帧率和独立帧数也不统计 | 看不出"冻结演员"和"0.75fps 眨眼" |
| L2 严重级别 | `issues` 只是字符串数组，没有 BLOCK / WARN 之分；`--audit` 结束时退出码永远是 0 | 无法当门禁用 |
| `--frames` | 不读 audit，不检查 audit 是否过期，直接开渲（render.mjs 320 行起） | 3 镜带 `STRAIGHT_LINE`、1 镜带 `STALL` 照样渲出 7917 帧 |
| L3 `--look` | 默认每个时间点一格静帧接触表，每镜通常只抽一帧 | **静态插画越精美，接触表越好看**，把"人物画死在背景里"和"没有表演"完全掩盖了 |
| L4 `--preview` | Gemini 约 1fps 采样，其他模型不看 | 动态审片实际上从没发生 |

### C. 长 MV（>1 分钟）的结构性瓶颈

1. **素材产能。** 按《橙夏》的密度（约每秒成片 1 张素材），5.5 分钟需要约 300 张。8GB 显卡上 Qwen-Image 2.1 约 30–60 秒一张，再加抠图，大约 3–5 小时。显卡**能跑完**，真正卡住的是下面两点：
2. **Agent 的上下文和轮次。** 一个会话里管理 300 张素材，还要逐张审核，上下文必然撑爆。现有的 `PARALLEL.md` 分章并行没有被强制使用，Agent 只能自己降级。
3. **素材不能复用。** 每个动作都单独生成、单独命名（`char_child_f1..f5`、`char_reunion_hug_f1..f2`），没有"角色动作库"。同一个角色出现在 5 个镜头里，就要做 5 次。
4. **背景是一整张扁平图。** 没有分层背景或双底图波前融变，也没有局部生机，镜头运动只能是整图推拉，必然像幻灯片。

---

## 三、Gate 1 硬门禁：可行性与预算（新增 `tools/plan_check.mjs`）

### 3.1 分镜改为机器可读：`STORYBOARD.md` 配套 `shots.plan.json`（强制）

```jsonc
{ "tier": "A",                       // A 全密度 / B 混合密度 / C 缩短选段；由用户在 Gate 1 选定
  "tierApprovedNote": "用户 2026-12-09 选择 B：主歌用歌词与排版模式，副歌全密度",
  "shots": [
    { "id": "s04_scissors", "at": 41.8, "dur": 5.2,
      "bg": { "asset": "bg_s04_stage", "layers": ["far", "mid", "near"], "living": ["paper_flutter"] },
      "actors": [ { "id": "elder_a", "action": "lib:cut_once", "frames": 6, "mode": "once+idle" } ],
      "events": [ { "t": 0.8, "what": "剪刀合拢" }, { "t": 2.6, "what": "包袱化作纸屑" }, { "t": 4.4, "what": "光雾拂过" } ],
      "out": { "type": "matte", "mask": "asset:ink_bloom" } } ] }
```

### 3.2 硬规则（任何一条不满足，`plan_check` 退出码为 1，后续命令拒绝执行）

| 代码 | 规则 | 默认阈值 |
|---|---|---|
| `OVERLONG_SHOT` | 单镜时长上限 | 8s。写明 `"long": "理由"` 且 `events ≥ ceil(dur/3)` 时可放宽到 12s；超过 12s 一律拒绝，必须拆镜 |
| `EVENT_DENSITY` | 事件间隔 | 相邻事件 ≤ 3s，首个事件 ≤ 1.5s |
| `NO_ANIMATED_SUBJECT` | 每镜至少一个会动的主体 | 演员序列、rig、或面积 ≥10% 的动态元素，三者至少一个 |
| `ACTOR_FRAMES_LOW` | 演员帧数下限 | `frames ≥ max(5, ceil(dur / 1.2))`，循环类动作至少 8 帧（可复用动作库） |
| `BAKED_ACTOR` | 背景里不能有演员 | `role: bg` 的素材提示词里出现人物或动物类词（人、剪影、背影、孩童、手、鸟、鱼……）即报错，除非写明 `"crowd": "远景人群，不表演"` |
| `BUDGET_UNAPPROVED` | 预算必须经用户确认 | 预计显卡耗时或渲染耗时超过 `~/.mv-studio/budget.json` 中的上限时，`tier` 和 `tierApprovedNote` 必填 |

### 3.3 预算计算

- 用 `node tools/comfy_asset.mjs bench` 实测单张生图、抠图的耗时，结果写入 `~/.mv-studio/bench.json`（不再用估算值）。
- `plan_check` 按以下公式输出总耗时：
  - 显卡耗时 = Σ（新素材数 × 变体数 × 单张耗时 + 抠图耗时）；动作库已有的素材按 0 计；
  - 渲染耗时 = 帧数 × 实测 ms/帧 ÷ 并行数。

### 3.4 分流策略：超预算时必须把选择交给用户，不允许静默降级

| 档位 | 内容 |
|---|---|
| A 全密度 | 按分镜全做；可分章并行（见第七节），可以过夜跑 |
| B 混合密度 | 副歌和高潮全密度；主歌与间奏切换到本身就是动态的 `lyrics` / `kinetic_type` / `visualizer` / `vinyl` 模式，或纯代码 rig 角色。**不能用"静图加推镜头"替代** |
| C 缩短 | 只做选段（例如 40–90 秒） |

SKILL.md 写死：分镜阶段必须向用户报告预算，并给出 A/B/C 三档选项；`shots.plan.json` 里没有 `tier` 时，素材生成和渲染都拒绝执行。

---

## 四、L1 / L2 硬化：新增检测项与阻断规则

### 4.1 严重级别与阻断机制

- 每条 issue 改为 `{code, level: 'BLOCK' | 'WARN', shot, detail}`。
- `--audit` 有任何 BLOCK 时退出码为 1。
- `--frames` 和 `--clip` 开渲前自动检查 `out/check/audit.json`，以下任一情况直接拒绝：
  1. audit 文件不存在；
  2. audit 记录的源码指纹（`src/**`、`shots.plan.json`、`assets/gen/manifest.json` 的 sha1）与当前文件不一致，即审片之后又改过；
  3. 存在 BLOCK 级问题。
- 唯一的绕过方式是 `--override="原因"`：原因写入 `out/check/overrides.log`，并在最终交付报告里原样列出。
- **删除完成判据中"已解释即可"的豁免**：BLOCK 级问题只能修掉或走 override，不能靠补一句解释通过。

### 4.2 L1 `lint.mjs` 新增检测

| 代码 | 级别 | 规则 |
|---|---|---|
| `PLAN_MISSING` | BLOCK | 没有 `shots.plan.json`，或 `plan_check` 未通过 |
| `SHOT_PLAN_MISMATCH` | BLOCK | 代码里 `shots()` 的 id 和时长与 plan 不一致（误差超过 0.1s） |
| `CODE_PROP_IN_HYBRID` | BLOCK | 混合模式下，场景代码中**不在 `fallback` 内**的自定义函数，一边用路径画形状（`lineTo` / `bezierCurveTo` / `arc` 合计 ≥6 次）一边 `fill`。按函数统计；确实需要时用 `// @code-prop: 理由` 白名单。引擎自带的工具（glow、trail、ink、particles、lyrics）不计入 |
| `MANUAL_POSE_SWITCH` | BLOCK | 出现用 `Math.floor(f.lt * k) % n` 或 `if (f.lt < …) poseId = …` 手写切换素材 id 的写法；必须改用 `f.pose(seq, …)` |
| `ZOOM_ONLY_BG` | WARN | 某个镜头里唯一的大图层只有 scale / x / y 随时间变化 |

### 4.3 L2 运行时遥测（改 `core.js`、`assets.js`）

1. **素材登记表。** `f.asset` / `f.pose` 每次绘制都记录 `{id, role, area, frameKey, transform}`。`role` 取值 `bg | actor | prop | fx`，来自 `asset.json`；`frameKey` 是实际绘制的那张图的 id 或帧号。
2. **运动分解。** 不再用"相隔 3 秒的两帧"计算运动。改为在每镜 6 个位置各取一对**相邻帧**（t 与 t + 1/fps）：
   - 在 128×72 亮度图上粗搜一个整体相似变换（缩放 0.98–1.02、平移 ±6px），作为 `motnGlobal`；
   - 补偿掉这个整体变换后剩下的差值，作为 `motnLocal`。
   - 推镜头只会贡献 `motnGlobal`，`motnLocal` 接近 0。
3. **长基线新意度。** 取镜头 10%、50%、90% 三个时刻的帧，补偿整体变换后算差值，作为 `novelty`。用来判断早、中、后三段是否真的有不同的东西。

新增 L2 检测项：

| 代码 | 级别 | 判定 |
|---|---|---|
| `STATIC_SLIDESHOW` | BLOCK | 镜头时长 ≥3s，`motnLocal` 低于阈值，且 `novelty` 低于阈值。初始阈值用两份样本标定：失败样本应全部命中，《橙夏》应全部不命中（第九节第 1 步专门做标定） |
| `FROZEN_ASSET` | BLOCK | `role: actor` 的素材在镜头里出现超过 2s，`frameKey` 一直不变 |
| `POSE_RATE_LOW` | BLOCK | 演员换帧频率低于 4fps，或独立帧数少于 `max(5, dur/1.2)` |
| `BG_DOMINANT_STATIC` | BLOCK | 面积 ≥80% 的 bg 素材只做整体变换，且画面中可动元素的面积合计低于 10% |
| `OVERLONG_SHOT` | BLOCK | 与 Gate 1 同一条规则，在运行时再复核一次，防止代码与 plan 不一致 |
| `EVENT_MISSING` | WARN | plan 里每个事件时间点前后 0.5s 内，`motnLocal` 或 tag 状态应有明显变化；没有变化即报 |
| `STRAIGHT_LINE` / `STALL` / `SHARP_CORNER` | BLOCK | 从现在的"提醒"升级为阻断 |
| `PUPPET_*` | WARN | 维持提醒 |

`--audit` 的终端表格改为输出 `motnG / motnL / novelty / actorFps / frozen`，每列标出阈值，失败的格子用 `!!` 标记，方便纯文本模型直接读。

---

## 五、背景与前景强制分离 + 多帧表演工作流

### 5.1 铁律（写进 SKILL.md 技术底线第 5 条，由 lint 和 L2 共同强制）

> 背景图里不允许出现任何需要表演的角色或物体。演员和会动的道具一律单独生成并抠图（`role: actor | prop`），由 `f.pose` 驱动。

返工时同样适用：修改一个镜头**不能**用"在背景图上 edit 加人"的方式补角色。

### 5.2 新的素材分层规范

| 层 | 生成方式 | 用途 |
|---|---|---|
| `bg.far` | 文生图（天空、远山），提示词明确"空镜，无人物" | 慢视差、天色融变 |
| `bg.mid` | 对 far 执行 edit，加中景建筑或地形后抠图；也可以单独生成后抠图 | 中视差 |
| `bg.near` | 前景遮挡物（窗框、芦苇、枝叶）抠图 | 快视差，也可作 `occlude` 转场的载体 |
| `living` | 局部流动区域：水面、云、草、纸片 | 代码驱动（见 5.4） |
| `actor` | 角色动作序列 | `f.pose` |

运行时新增 `f.plate(id, { cam, parallax: [0.2, 0.5, 1.0] })`：自动按远、中、近三层做视差。这样镜头运动本身就有立体感，不再是整图缩放。

### 5.3 动作库：解决叙事动作，并且可以跨镜头复用

- **新命令**：`node tools/comfy_asset.mjs action --char=<id> --action=<lib|自定义> --frames=6`。
- **内置动作模板**（`tools/comfy/actions.json`）。每个模板给出关键姿态描述和灰阶引导图的生成参数：

  | 模板 | 帧数 |
  |---|---|
  | `walk` / `run` | 8 |
  | `idle_breath` | 4，往返播放 |
  | `turn_head` | 5 |
  | `reach` | 6 |
  | `wave` | 6 |
  | `hug` | 6 |
  | `look_up` | 5 |
  | `cut_once` | 6 |
  | `hold_hands_walk` | 8 |
  | `sit_down` | 6 |

- **生成链路**：
  1. 先确认一张角色定妆照；
  2. 生成第 1 帧；
  3. 后续每一帧用"定妆照 + **上一帧** + 引导图 + @style"作参考做 edit，形成一条链，保证同一角色、同一构图逐帧演进。现在的做法是每帧都从同一张 ref 单独 edit，帧与帧之间不连续。
- **自动质检**（`strip` 命令内置）：
  - 帧间 alpha 外接框不得跳变（防止角色抖动）；
  - 每帧与第 1 帧的主色 ΔE 不超过阈值（防止色彩漂移）；
  - 相邻帧的 alpha 差不能为 0（防止重复帧）。
- **动作库按角色存在 `~/.mv-studio/cast/<char>/<action>/`**，跨镜头、跨项目都能复用。`plan_check` 计算预算时，已在库里的动作按 0 计。

### 5.4 让背景"活起来"的代码工具（新增 `src/living.js`）

- `flowRegion(plate, maskId, { dir, speed })`：用分区遮罩加 UV 流动做水面和云的流动。
- `swayRegion(maskId, { amp, freq, lag })`：草木摇曳，带延迟跟随。
- `shimmer(maskId)`：水面反光闪烁。
- 遮罩由 `comfy_asset matte --region` 生成，或用对 plate 执行 edit 得到的"同图分区色块图"。

这些工具补上"中景环境生机"这一层。这是低成本的局部运动，会在 `motnLocal` 里被计入。

---

## 六、Gate 3 动态真伪审片

1. **演进条（替代每镜一帧的接触表）**：`node render.mjs --evolve=<shotId|all>`。每镜输出一行：
   - 6 张等时距帧；
   - 1 张"整体变换补偿后的早晚差异热图"；
   - 1 张**时间切片图**：从画面中线取一列像素，随时间横向排开。静止画面在时间切片图上是平直的横条纹，有运动的地方是斜线和扭曲。纯看图的模型一眼就能分辨。
2. **运动抽检条**：每个演员镜头在早、中、后三处，各取 1 秒的逐帧条（`--look=a:b`，24 格），用来确认换帧频率和动作是否连续。
3. **审片模板**改为必答题。每镜都要回答"6 格之间分别是哪个元素发生了什么变化"，**必须点名元素**；回答"画面整体缓慢推进"视为不合格。
4. **视频抽检**：Gemini 用 `--preview` 看整体节奏。其他模型改用 `--preview-gif`：每镜 3 秒、8fps、640 宽的小 GIF 拼成一页，配合时间切片图一起看。
5. L3 结论不能推翻 L2 的 BLOCK：模型自己判断"画面很美"不能抵消 `STATIC_SLIDESHOW`。

---

## 七、长 MV 的产能架构演进

| 方向 | 做法 | 预期收益 |
|---|---|---|
| 分章并行（强制） | 时长超过 60s 时，`plan_check` 要求按章节拆分（每章 30–45s），每章作为独立子任务，按现有 `PARALLEL.md` 的契约执行；每个子任务各自过 L1、L2，主任务只做接缝检查 | 解决上下文撑爆的问题，这是导致静默降级的真正原因 |
| 动作库与角色库复用 | 见 5.3；同一角色的循环动作只生成一次 | 演员类素材量预计降一半以上 |
| 分层背景 + 局部流动 | 见 5.2、5.4 | 用很低的成本拿到"镜头在动"和"环境在动" |
| 模式分流 | 档位 B：主歌用 lyrics / kinetic / visualizer 等天然动态的模式 | 显卡耗时随用户选的档位线性下降 |
| 锚点帧 + 双干净邻帧中割 | 先从定妆照+灰阶引导图出 3–4 个极值锚点帧，再用前后干净邻帧双参考中割补中间帧 | 杜绝多跳链式 edit 的画质衰减与风格漂移，1080p 清晰度完全可控 |

---

## 八、需要修改的文件清单（V3）

**统一源码位置**：先把安装目录里那 7 个较新的文件合并回 `E:\MVSkill`，以 `E:\MVSkill` 为唯一源码；只通过 `scripts/init.mjs --install` 同步到两个安装目录。此后 `--install` 先比较时间戳，如果安装目录里的文件更新，就拒绝覆盖并提示。

| 文件 | 改动 |
|---|---|
| `SKILL.md` | 删除"已解释即可"的豁免；底线增加第 5 条（背景与演员分离）；Gate 1 增加预算和 A/B/C 档位；Gate 3 改成演进条加必答题；增加长 MV 必须分章的要求 |
| `references/HYBRID.md` | 重写素材分层与背景/前景分离铁律；叙事动作工作流（锚点帧 + 双邻帧中割）与跨镜头动作库；删除“在底图上 edit 加角色”的写法 |
| `references/CREATIVE_PLAYBOOK.md` | 恢复"一句歌词一个画面、单镜 ≤8s"；陈词滥调清单逐条注明对应的检测代码 |
| `references/PARALLEL.md` | 改为长 MV 的强制流程，按 `shots.plan.json` 拆分 |
| 新增 `template/tools/plan_check.mjs` | 实现 Gate 1 的规则和预算计算 |
| `template/tools/lint.mjs` | 新增 `PLAN_MISSING`、`SHOT_PLAN_MISMATCH`、`CODE_PROP_IN_HYBRID`、`MANUAL_POSE_SWITCH`、`ZOOM_ONLY_BG` |
| `template/src/core.js` | `auditTimeline` 改为相邻帧取样、运动分解、新意度、严重级别和源码指纹；新增 `STATIC_SLIDESHOW`、`FROZEN_ASSET`、`POSE_RATE_LOW`、`BG_DOMINANT_STATIC`、`EVENT_MISSING` 检测 |
| `template/src/assets.js` | 素材登记表（role、frameKey）；新增 `f.plate` 多层视差 |
| 新增 `template/src/living.js` | `flowRegion`、`swayRegion`、`shimmer` |
| `template/render.mjs` | `--frames` / `--clip` 开渲前的门禁和 `--override`；新增 `--evolve` 和 `--preview-gif`；`--audit` 按问题级别设置退出码 |
| `template/tools/comfy_asset.mjs` | 新增 `bench`、`action`（锚点帧 + 双邻帧中割 + 自动质检）；`asset.json` 增加 `role` 字段；动作库读写 |
| 新增 `template/tools/comfy/actions.json` | 内置动作模板 |
| `scripts/init.mjs` | 生成 `shots.plan.json` 模板；`--install` 防覆盖 |
| 新增示例 `src/examples/ex10_plate_actor.js` | 三层背景、一个叙事动作、局部流动的完整示例 |

---

## 九、落地顺序（每一步都可以单独验证）

| 步 | 内容 | 验收 |
|---|---|---|
| 1 | 统一源码；`auditTimeline` 加入运动分解、新意度、素材登记表；用两份样本**标定阈值** | 对失败样本重跑 `--audit`，13 个以上的镜头命中 `STATIC_SLIDESHOW` 或 `BG_DOMINANT_STATIC`，`FROZEN_ASSET` 或 `POSE_RATE_LOW` 至少命中 s10、s13、s17、s19；《橙夏》零 BLOCK |
| 2 | 问题分级、退出码、`--frames` 门禁、`--override` | 失败样本执行 `--frames` 被拒绝，并列出原因 |
| 3 | `shots.plan.json` 与 `plan_check` | 失败样本的分镜在 `OVERLONG_SHOT`、`BAKED_ACTOR`（s04、s07、s08）、`ACTOR_FRAMES_LOW` 上全部报错 |
| 4 | lint 新规则 | `lib_wojide.js` 命中 `CODE_PROP_IN_HYBRID`（纸鸟、树叶、铜钱等），c04、c06、c07、c08 命中 `MANUAL_POSE_SWITCH` |
| 5 | `--evolve` 和审片模板 | 失败样本的时间切片图呈现为平直条纹，《橙夏》呈现为斜线 |
| 6 | `f.plate`、`living.js`、动作库加 `action` 命令、`ex10` | 一个 5 秒的叙事动作镜头（如剪纸剪包袱）通过全部 BLOCK 检查 |
| 7 | `bench` 实测与文档定稿 | 生成实测耗时基准并更新全套 V3 文档（不含 H3） |
| 8 | 文档定稿；用档位 B 重做《我记得》的一章（约 40s）作为回归测试 | 全部门禁真实通过，用户主观评审认可 |

**已确认的决策（执行中）**：
1. 单镜时长上限：默认 8s（写明理由最多 12s，超过强制拆镜）。
2. `--override`：保留并记入 `overrides.log` 与交付报告，且写死 Agent 严禁擅自调用，必须经用户对话明确同意。
3. **完全移除 MiniMax H3 补间**；按动作类型拆分 `POSE_RATE_LOW` 防误杀抒情慢镜；先升级 `f.pose()` 非均匀 `keys` + `tailLoop`；动作库采用锚点+双邻帧中割；`BAKED_ACTOR` 排除中文否定词。
