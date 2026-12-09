# mv-studio

面向 **Gemini（Antigravity / Gemini CLI）** 与 **DeepSeek（含 flash10-17 多模态与纯文本推理模式、DeepSeek Harness）** 的可扩展纯代码 MV 创作 Skill。

## 核心特性

1. **5 大内置 MV 模式 + 插件扩展接口**：
   - `watercolor`（p5.brush 水彩/水粉手绘，亮/暗底自适应）
   - `vinyl`（黑胶唱片/封套/唱针/模糊氛围底）
   - `visualizer`（100Hz 预计算多频段 FFT 频谱、环形光环、丝带波形、星尘粒子）
   - `lyrics`（闭式弹簧平滑歌词滚动、逐字卡拉 OK、竖排诗词印章、梗词划掉弹出）
   - `kinetic_type`（大字撞击、切片、路径文字、跑马灯、Rough.js 手绘框）
   - 所有模式拆成可自由组合的 `kit` 原语，并通过 `MV.mode(name, def)` 随时接入新类型 MV。
2. **看图学风格 + 全局持久化风格库**：
   - 喂给 `tools/style_lab.mjs import <图片> --id=<名>`，程序自动在 Edge Canvas 内做 OKLab k-means 面积加权采样与明度/边缘/颗粒统计，多模态模型补全美学灵魂后自动出 5 模式样张并做数值 + 并排图复核。
   - 用户风格持久化存在 `~/.mv-studio/styles/<id>/`，项目使用时复制冻结，互不污染。
3. **守住 5 条技术底线（含人景强制分离）+ V3 防 PPT 硬门禁 + 6 条导演原则**：
   - 保证并行渲染不崩不花、零外链不超时，同时把天马行空的想象力还给模型。
4. **V4 绘画纯度门禁（绘画/叙事 MV 默认生效）**：
   - 画面 100% 由本地 ComfyUI（Qwen-Image 2.1 + BiRefNet）绘制，代码只做位移、多帧驱动、同源双底图扩散（`f.spread`）、素材粒子（`f.scatter`）、极克制光尘与原词歌词轨。
   - Gate 1 / L1 / L2 三层阻断：代码绘图与代码模式镜头、自编文字、浮空角色（地面吸附 `ground:true`）、跨镜头机械复用、硬转场（只允许 ComfyUI 前景遮挡 / 中心扩散 / 同构图演化 / 素材遮罩）。详见 `doc/V4_PLAN.md`。
5. **L0–L4 五层分级质检**：
   - 零外部网络依赖、Windows PowerShell 5.1 友好，兼顾 Gemini（图+MP4+音频）、DeepSeek 多模态（图+表）与纯文本模式（结构化体检表 + 32×18 ASCII 构图图）。

## 安装 Skill 到本机 Agent 目录

```powershell
node e:\MVSkill\scripts\init.mjs --install
```

会自动同步到 `~/.agents/skills/mv-studio`（Antigravity / DeepSeek Harness）与 `~/.claude/skills/mv-studio`（Claude Code）。

## 快速初始化一个 MV 项目

```powershell
node e:\MVSkill\scripts\init.mjs e:\work\my-mv --size=1920x1080 --fps=24 --style=warm-paper --keep-demo
cd e:\work\my-mv
node tools/doctor.mjs
node tools/lint.mjs
node render.mjs --audit
node render.mjs --look=1.5,5.5,9.5 --cols=3 --guides --out=out/check/sheet.jpg
node render.mjs --preview --out=out/check/preview.mp4
```

## 看图导入并持久化新风格

```powershell
node tools/style_lab.mjs import path\to\ref.jpg --id=my-style --name="自定义风格"
node tools/style_lab.mjs swatch my-style
node tools/style_lab.mjs compare my-style
node tools/style_lab.mjs pull my-style
```

## 接入自定义 MV 模式

复制 `template/src/modes/_template.js` 到你的项目 `src/modes/my_mode.js`，调用 `MV.mode('my_mode', { surface, params, setup, kit, preset })`，在 `studio.html` 引入脚本即可在任何 `shot` 或 `track` 中使用。详见 [references/MODES.md](references/MODES.md)。
