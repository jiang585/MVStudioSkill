# 音频分析、节拍核对与多格式歌词工作流

所有基线功能均为 **纯 Node + FFmpeg（零 Python 依赖）**。

## 1. 音频分析、切片与 BPM 核对（`tools/audio_grid.mjs`）

```text
# 分析全曲或片段，输出 100Hz 频谱/包络/事件/粗段落 JSON（并可选同步剪辑淡入淡出片段）
node tools/audio_grid.mjs assets/song.mp3 --from=30 --to=62 --cut=assets/clip.m4a --out=assets/audio_features.json

# 生成“原曲 + 节拍器”核对音频（解决自动测速半速/倍速误判）
node tools/audio_grid.mjs assets/clip.m4a --click=out/check/click.m4a
```

- **Gemini 独有优势**：直接听原曲标注精确段落边界（`intro / verse / chorus / bridge / outro`），并试听 `out/check/click.m4a` 确认节拍器是否踩在重拍上；若半速/倍速偏了，传 `--bpm=<修正值>` 重算并在 `src/config.js` 中锁定 `bpm` 与 `offset`。
- 完成后把 `src/config.js` 的 `audio: 'assets/clip.m4a'` 和 `audioFeatures: 'assets/audio_features.json'` 填好。

## 2. 多格式歌词解析与中文字体子集化（`tools/lyrics.mjs`）

原生支持 4 种格式：**标准 `.lrc`**（含双语翻译）、**增强 `.lrc`（`<mm:ss.xx>` 逐字）**、**网易云 `.yrc`**、**QQ 音乐逐字格式**。

```text
# 按切片起始秒 --offset 换算为片段相对时间，并自动将中文字体子集化到 10-30KB 的 fonts/lyric.ttf + fonts/display.ttf
node tools/lyrics.mjs assets/song.lrc --offset=30 --dur=32 --out=assets/lyrics.json --subset-font --extra="片名副标题"
```

- **字体实测规则**：
  - `subset-font` 与 `opentype.js` **不支持 `.ttc` 集合字体**（如微软雅黑 `msyh.ttc`），工具会自动跳过 `.ttc`，优先使用 `~/.mv-studio/fonts/` 下的开源 OFL 字体或系统 `.ttf`/`.otf`（如 `NotoSerifSC-VF.ttf`、`SourceHanSansCN-Regular.otf`、`STKAITI.TTF`）。
  - 商用发布请将开源 OFL 字体（如霞鹜文楷、思源黑体/宋体）放进 `~/.mv-studio/fonts/`，避免系统商业字体版权争议。
  - 若使用 `opentype.js` 把汉字转轮廓做手绘描边：**必须先经 `subset-font` 子集化**；因汉字带孔洞（如“口”“回”），实心填充请走 2D Canvas `evenodd`，水彩层只用 `inkLine` 描外轮廓。

## 3. 可选外挂（未安装不影响主流程）

- **仅有纯文本歌词、无任何时间轴时**：若本机安装了 `stable-ts`（Python + PyTorch，国内镜像设 `HF_ENDPOINT=https://hf-mirror.com`），可用其强制对齐模式生成逐字 LRC，再交给 `tools/lyrics.mjs` 解析；未安装时可让 Gemini 听音频粗标每句起始秒数。
