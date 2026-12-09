# 看图学风格闭环（V2 四层风格包）

## 1. 风格存放位置（单一真相 + 项目冻结）

| 位置 | 说明 |
|---|---|
| `<skill>/styles/<id>/` | 3 套只读内置风格：`warm-paper` / `dark-neon` / `ink-wash` |
| `~/.mv-studio/styles/<id>/` | 用户持久化风格库唯一位置（`MV_STUDIO_HOME` 可覆盖），含 `style.json`、`grammar.md`、`ref/`（高清 ≥1024px）、`textures/`、`swatch.jpg` |
| `<project>/styles/<id>/` | 项目使用 `pull` 冻结复制，旧项目永不漂移 |

## 2. 四层风格包结构（避免只学到颜色均值）

1. **统计层（`style.json`）**：支持多参考图合并采样；底色按**外圈 8% 边框像素 4× 加权**判断（根治深蓝星海+纯白巨手误判亮底）；支持 `--variant=night` 记录日/夜双情绪变体。
2. **高清参考图库（`ref/`）**：保留长边 ≥ 1024px 的清晰参考图，直接供 ComfyUI `edit --ref=@style` 学习真实笔触与光影。
3. **质感素材（`textures/`）**：可选存放可无缝平铺的水彩纸纹、晕染块、笔触贴图或灰度遮罩。
4. **视觉语法（`grammar.md`）**：**必须由多模态模型直接写入 UTF-8 文件，严禁经 Windows 命令行参数传长中文（防 GBK 乱码）**！写场景前必读，重点回答 6 问：造型语言 / 线条有无与压感 / 光源明暗 / 构图留白 / 人物多帧表演与人景分离要点（涉人物/叙事一律走 `hybrid` 独立多帧序列）/ **参考图里没有什么（避雷项，且严禁抄袭参考图中的具体人物、建筑或剧情桥段）**。

## 3. 学风格与验收命令（需在沙箱外运行）

```text
# 1. 导入主风格（支持多张参考图）
node tools/style_lab.mjs import ref1.jpg ref2.jpg --id=summer-sunset --name=summer-sunset

# 2. 可选导入夜景/高潮变体
node tools/style_lab.mjs import ref_night.jpg --id=summer-sunset --variant=night

# 3. 多模态模型看 ~/.mv-studio/styles/summer-sunset/ref/01.jpg，直接编辑 UTF-8 文件 grammar.md 与 style.json

# 4. 渲染三镜头验收样张（风景 / 人物 / 文字）与 5 模式样张并做数值复核
node tools/style_lab.mjs test summer-sunset
node tools/style_lab.mjs swatch summer-sunset
node tools/style_lab.mjs compare summer-sunset

# 5. 冻结复制到当前项目
node tools/style_lab.mjs pull summer-sunset
```
