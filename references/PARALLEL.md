# 长 MV 分章并行协作契约（V3 强制流程，>60s 必走）

当 MV 总时长 **超过 60 秒** 时，`tools/plan_check.mjs` 会强制要求在 `shots.plan.json` 中划分 `chapters`（每章 30–45 秒，单镜 ≤ 8s），按章节拆给子任务并行构建与独立验收，防止单会话上下文爆掉后静默降级为“每镜 1 张静图 PPT”。

## 1. 主控准备（切勿一开始就并发分派）

1. 主控先完成：**Gate 0（音频/歌词/风格冻结）+ Gate 1（`STORYBOARD.md` + `shots.plan.json` 通过 `plan_check.mjs`，且用户已拍板 A/B/C 档位）+ 至少 1 个完整示范章**，跑通 `lint` + `audit`（0 BLOCK）+ `--evolve`，确保共享资产和 `src/config.js` 已定型。
2. 在项目根目录写一份精简的 `CHAPTER_CONTRACT.md`，分发给每个章节子任务。

## 2. 章节子任务契约（`CHAPTER_CONTRACT.md` 模板）

每个子任务必须遵守以下 6 条：
1. **只写自己的章节文件**（如 `src/scenes/c02_chorus1.js`），严禁修改 `src/config.js`、`src/core.js`、其他章节文件或冻结的 `styles/`。
2. **输出纯函数 + brush 顺序底线**：文件包裹在 IIFE `(() => { ... })()` 内，严禁 `Math.random()` 与跨帧状态，同一 `shot` 内 `surface:'brush'` 必须连续置于底层。
3. **只覆盖指定时间区间**：该章 `shots([...])` 的起止时间严格对齐契约给出的 `[tStart, tEnd]`，不在边界外多写镜头；首尾转场按分镜约定留出 `out`。
4. **独立验收（零自豁免）**：完成后运行 `node tools/lint.mjs`、`node render.mjs --audit`（必须 **0 项 BLOCK**）和本章节的 `node render.mjs --evolve=<本章节shot列表>`，确认差异热图与时间切片图无静态横纹、且点名说明每镜变化元素后才交付。
5. **共享辅助缺失时**：在自己文件 IIFE 内写私有 helper，不要改动共享文件；发现内核 bug 只汇报不擅改。
6. **回报清单**：交付时附本章节的 `audit` 摘要行与审片结论（带时间戳）。

## 3. 主控合龙与接缝审查

1. 将所有章节 `<script src="/src/scenes/c0X_*.js"></script>` 按时间顺序注册进 `studio.html`。
2. 专门渲染**每个章节交界处的逐帧 strip**（如 `node render.mjs --look=15.6:16.4 --cols=6`），检查色彩、母题、尺度与运动方向是否衔接流畅。
3. 跑整片 `node render.mjs --audit` → `node render.mjs --frames --workers=4` → `node render.mjs --encode --audio=assets/clip.m4a --out=out/video.mp4`。
