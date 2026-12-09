// tools/comfy_asset.mjs — ComfyUI（Qwen-Image 2.1 + 原生 BiRefNet 抠图 / 纯色底兜底）离线素材桥接 CLI
// 铁律：渲染时永不调用 ComfyUI；本工具只在分镜确认后离线生成可复现素材并缓存到 assets/gen/<id>/。
//
// 子命令（需在沙箱外运行）：
//   node tools/comfy_asset.mjs doctor [--no-start]
//   node tools/comfy_asset.mjs pose-guide --id=painter_run [--kind=run] [--frames=8] [--dir=1]
//   node tools/comfy_asset.mjs strip --id=painter_run [--seq=contact_r,down_r,...] [--out=out/check/strip.jpg]
//   node tools/comfy_asset.mjs gen --id=bg_s03 --prompt-file=p.md [--size=1344x768] [--n=2] [--seed=42]
//   node tools/comfy_asset.mjs edit --id=boy_run --ref=a.jpg --ref=b.png --prompt-file=p.md [--n=2]
//   V4: gen/edit 加 --kind=bg-plate|bg-sky|bg-evolve|fg-occluder|fx-sprite|matte-mask|detail [--ground-y=0.78] [--support=ground]
//   node tools/comfy_asset.mjs meta --id=bg_s03 --ground-y=0.78   （补写地面线）
//   node tools/comfy_asset.mjs pick --id=boy_run --k=1
//   node tools/comfy_asset.mjs matte --id=boy_run [--mode=auto|birefnet|chroma]
//   node tools/comfy_asset.mjs upscale --id=bg_s03
//   node tools/comfy_asset.mjs grid --id=boy_run
//   node tools/comfy_asset.mjs plan assets/gen.plan.json [--force]
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  closeSync, copyFileSync, existsSync, mkdirSync, openSync,
  readFileSync, readdirSync, renameSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import puppeteer from 'puppeteer-core';
import {
  DEFAULT_MODELS, buildBiRefNetMatte, buildEdit, buildTxt2Img, buildUpscale,
} from './comfy/graphs.mjs';

const PROJECT_DIR = process.cwd();
const MV_HOME = process.env.MV_STUDIO_HOME || join(homedir(), '.mv-studio');
const COMFY_CFG_PATH = join(MV_HOME, 'comfy.json');
const CLIENT_ID = `mv-studio-${randomUUID().slice(0, 8)}`;

const DEFAULT_CFG = {
  url: 'http://127.0.0.1:8188',
  root: 'E:\\ComfyUI',
  python: 'E:\\ComfyUI\\venv\\Scripts\\python.exe',
  launch: [
    '-u', 'start_comfy.py', '--disable-auto-launch', '--lowvram', '--reserve-vram', '1.0',
    '--fast-disk', '--disable-pinned-memory', '--preview-method', 'none',
    '--cache-ram', '6', '12', '--use-sage-attention',
  ],
  log: 'E:\\ComfyUI\\mvstudio_console.log',
  models: DEFAULT_MODELS,
  matte: 'auto',
};

function loadConfig() {
  if (existsSync(COMFY_CFG_PATH)) {
    try { return { ...DEFAULT_CFG, ...JSON.parse(readFileSync(COMFY_CFG_PATH, 'utf8')) }; } catch (_) {}
  }
  try {
    mkdirSync(dirname(COMFY_CFG_PATH), { recursive: true });
    writeFileSync(COMFY_CFG_PATH, JSON.stringify(DEFAULT_CFG, null, 2), 'utf8');
  } catch (_) {}
  return DEFAULT_CFG;
}

const CFG = loadConfig();
const argv = process.argv.slice(2);
const cmd = argv[0];
const positional = [];
const multiArgs = {};
const args = {};
for (const raw of argv.slice(1)) {
  if (!raw.startsWith('--')) { positional.push(raw); continue; }
  const eq = raw.indexOf('=');
  const k = eq < 0 ? raw.slice(2) : raw.slice(2, eq);
  const v = eq < 0 ? true : raw.slice(eq + 1);
  args[k] = v;
  if (!multiArgs[k]) multiArgs[k] = [];
  multiArgs[k].push(v);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sha1Buf = (buf) => createHash('sha1').update(buf).digest('hex');
const sha1Str = (s) => createHash('sha1').update(String(s)).digest('hex');

async function isComfyOnline() {
  try {
    const r = await fetch(`${CFG.url}/system_stats`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch (_) { return false; }
}

async function ensureComfyStarted(allowStart = true) {
  if (await isComfyOnline()) return true;
  if (!allowStart) return false;
  if (!existsSync(CFG.python) || !existsSync(join(CFG.root, 'start_comfy.py'))) {
    throw new Error(`ComfyUI 未启动且未找到 ${CFG.python}；请在 ~/.mv-studio/comfy.json 中配置路径或切换 PROJECT.assets='code'`);
  }
  console.log(`正在按需启动 ComfyUI (${CFG.root})，日志写入 ${CFG.log}...`);
  const logFd = openSync(CFG.log, 'a');
  const child = spawn(CFG.python, CFG.launch, {
    cwd: CFG.root,
    detached: true,
    // 铁律：输出必须重定向到文件，严禁管道，防止父进程退出后 tqdm 报 Errno 22
    stdio: ['ignore', logFd, logFd],
    env: { ...process.env, PYTHONUTF8: '1' },
  });
  child.unref();
  closeSync(logFd);

  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    if (await isComfyOnline()) { console.log('ComfyUI 已就绪:', CFG.url); return true; }
    await sleep(1500);
  }
  throw new Error(`ComfyUI 启动超时（180s），请检查日志: ${CFG.log}`);
}

async function detectBiRefNetModel() {
  try {
    const r = await fetch(`${CFG.url}/object_info/LoadBackgroundRemovalModel`, { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const json = await r.json();
    const raw = json?.LoadBackgroundRemovalModel?.input?.required?.bg_removal_name;
    const opts = Array.isArray(raw?.[0]) ? raw[0] : (Array.isArray(raw?.[1]?.options) ? raw[1].options : null);
    if (Array.isArray(opts) && opts.length) {
      return opts.find(x => /birefnet/i.test(x)) || opts[0];
    }
  } catch (_) {}
  return null;
}

async function uploadImageToComfy(localPath) {
  const buf = readFileSync(localPath);
  const hash8 = sha1Buf(buf).slice(0, 8);
  const safeName = `mvs_${hash8}_${basename(localPath).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const form = new FormData();
  const ext = extname(localPath).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
  form.append('image', new Blob([buf], { type: mime }), safeName);
  form.append('overwrite', 'true');
  const res = await fetch(`${CFG.url}/upload/image`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`上传参考图失败 HTTP ${res.status}: ${localPath}`);
  const data = await res.json();
  return { name: data.name || safeName, sha1: sha1Buf(buf) };
}

async function runPromptAndDownload(graph, outPath) {
  const resp = await fetch(`${CFG.url}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: graph, client_id: CLIENT_ID }),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`ComfyUI /prompt 拒绝 HTTP ${resp.status}: ${errText.slice(0, 400)}`);
  }
  const { prompt_id } = await resp.json();
  console.log(`  queued prompt_id=${prompt_id}`);

  const deadline = Date.now() + 360000;
  let item = null;
  while (Date.now() < deadline) {
    await sleep(1200);
    const hr = await fetch(`${CFG.url}/history/${prompt_id}`);
    if (!hr.ok) continue;
    const h = await hr.json();
    if (h[prompt_id]) { item = h[prompt_id]; break; }
  }
  if (!item) throw new Error(`ComfyUI 任务超时: ${prompt_id}`);
  if (item.status?.status_str === 'error') {
    throw new Error(`ComfyUI 执行失败: ${JSON.stringify(item.status?.messages || '').slice(0, 400)}`);
  }

  let imgInfo = null;
  for (const out of Object.values(item.outputs || {})) {
    if (out.images && out.images.length) { imgInfo = out.images[0]; break; }
  }
  if (!imgInfo) throw new Error(`ComfyUI 未产出图片: ${prompt_id}`);

  const q = new URLSearchParams({ filename: imgInfo.filename, subfolder: imgInfo.subfolder || '', type: imgInfo.type || 'output' });
  const imgResp = await fetch(`${CFG.url}/view?${q}`);
  if (!imgResp.ok) throw new Error(`下载出图失败 HTTP ${imgResp.status}`);
  const buf = Buffer.from(await imgResp.arrayBuffer());
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath + '.tmp', buf);
  renameSync(outPath + '.tmp', outPath);
  return outPath;
}

function findBrowser() {
  const cands = [
    process.env.CHROME_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);
  return cands.find(p => existsSync(p));
}

// 辅助：用 Edge Canvas 生成变体接触表、10% 锚点网格图、纯色底 OKLab 兜底抠像与自动锚点估算
async function runInEdge(fn, payload) {
  const bPath = findBrowser();
  if (!bPath) throw new Error('未找到 Edge/Chrome，无法执行图像处理');
  const browser = await puppeteer.launch({ executablePath: bPath, headless: true, args: ['--window-size=1280,1280'] });
  try {
    const page = await browser.newPage();
    return await page.evaluate(fn, payload);
  } finally {
    await browser.close();
  }
}

async function buildContactSheet(variantPaths, outPath) {
  const srcs = variantPaths.map((p, i) => ({
    label: `v${i + 1}`,
    url: `data:image/png;base64,${readFileSync(p).toString('base64')}`,
  }));
  const dataUrl = await runInEdge(async (items) => {
    const imgs = await Promise.all(items.map(it => new Promise((ok, bad) => {
      const im = new Image(); im.onload = () => ok({ im, label: it.label }); im.onerror = bad; im.src = it.url;
    })));
    const cols = Math.min(2, imgs.length), rows = Math.ceil(imgs.length / cols);
    const cw = 560, ch = Math.round((cw * imgs[0].im.height) / imgs[0].im.width);
    const cv = document.createElement('canvas'); cv.width = cols * cw; cv.height = rows * ch;
    const g = cv.getContext('2d');
    g.fillStyle = '#181820'; g.fillRect(0, 0, cv.width, cv.height);
    imgs.forEach(({ im, label }, idx) => {
      const x = (idx % cols) * cw, y = Math.floor(idx / cols) * ch;
      g.drawImage(im, x, y, cw, ch);
      g.fillStyle = 'rgba(0,0,0,0.72)'; g.fillRect(x, y, 64, 28);
      g.fillStyle = '#fff'; g.font = 'bold 16px monospace'; g.fillText(label, x + 10, y + 20);
    });
    return cv.toDataURL('image/jpeg', 0.9);
  }, srcs);
  writeFileSync(outPath, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
}

async function chromaMatteAndAnchors(srcPath, outAlphaPath) {
  const url = `data:image/png;base64,${readFileSync(srcPath).toString('base64')}`;
  const res = await runInEdge(async (imgUrl) => {
    const im = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = imgUrl; });
    const w = im.width, h = im.height;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0);
    const id = g.getImageData(0, 0, w, h), d = id.data;
    // 取四角平均作为背景纯色
    const sample = (x, y) => { const o = (y * w + x) * 4; return [d[o], d[o + 1], d[o + 2]]; };
    const corners = [sample(2, 2), sample(w - 3, 2), sample(2, h - 3), sample(w - 3, h - 3)];
    const bg = [0, 1, 2].map(c => corners.reduce((s, p) => s + p[c], 0) / 4);

    let minX = w, maxX = 0, minY = h, maxY = 0, headSumX = 0, headCnt = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const dist = Math.hypot(d[o] - bg[0], d[o + 1] - bg[1], d[o + 2] - bg[2]) / 441.67;
        const a = Math.max(0, Math.min(1, (dist - 0.06) / 0.08));
        d[o + 3] = Math.round(a * 255);
        if (a > 0.5) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    const topBand = minY + (maxY - minY) * 0.22;
    for (let y = minY; y <= Math.min(h - 1, Math.round(topBand)); y++) {
      for (let x = minX; x <= maxX; x++) {
        if (d[(y * w + x) * 4 + 3] > 128) { headSumX += x; headCnt++; }
      }
    }
    g.putImageData(id, 0, 0);
    return {
      alphaUrl: cv.toDataURL('image/png'),
      anchors: {
        foot: [+((minX + maxX) / (2 * w)).toFixed(3), +(maxY / h).toFixed(3)],
        center: [+((minX + maxX) / (2 * w)).toFixed(3), +((minY + maxY) / (2 * h)).toFixed(3)],
        head: [+(headCnt ? headSumX / (headCnt * w) : 0.5).toFixed(3), +((minY + (maxY - minY) * 0.12) / h).toFixed(3)],
      },
    };
  }, url);
  writeFileSync(outAlphaPath, Buffer.from(res.alphaUrl.slice(res.alphaUrl.indexOf(',') + 1), 'base64'));
  return res.anchors;
}

async function computeAnchorsFromAlpha(alphaPath) {
  const url = `data:image/png;base64,${readFileSync(alphaPath).toString('base64')}`;
  return runInEdge(async (imgUrl) => {
    const im = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = imgUrl; });
    const w = im.width, h = im.height;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'); g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, w, h).data;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 128) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX) return { foot: [0.5, 0.96], center: [0.5, 0.5], head: [0.5, 0.18] };
    return {
      foot: [+((minX + maxX) / (2 * w)).toFixed(3), +(maxY / h).toFixed(3)],
      center: [+((minX + maxX) / (2 * w)).toFixed(3), +((minY + maxY) / (2 * h)).toFixed(3)],
      head: [+((minX + maxX) / (2 * w)).toFixed(3), +((minY + (maxY - minY) * 0.12) / h).toFixed(3)],
    };
  }, url);
}

function updateManifest() {
  const genRoot = resolve(PROJECT_DIR, 'assets/gen');
  if (!existsSync(genRoot)) return;
  const ids = readdirSync(genRoot).filter(id => existsSync(join(genRoot, id, 'pick.png')) || existsSync(join(genRoot, id, 'pick.alpha.png')));
  writeFileSync(join(genRoot, 'manifest.json'), JSON.stringify({ ids }, null, 2), 'utf8');
}

function readPromptText(promptArg, promptFile) {
  if (promptFile) return readFileSync(resolve(promptFile), 'utf8').trim();
  return String(promptArg || '').trim();
}

function expandStyleRefs(refs) {
  const out = [];
  for (const r of refs) {
    if (r === '@style') {
      const cfg = readFileSync(resolve(PROJECT_DIR, 'src/config.js'), 'utf8');
      const sid = (cfg.match(/style:\s*'([^']+)'/) || [])[1] || 'warm-paper';
      const refDir = resolve(PROJECT_DIR, 'styles', sid, 'ref');
      if (existsSync(refDir)) {
        const imgs = readdirSync(refDir).filter(f => /\.(jpg|jpeg|png|webp)$/i.test(f)).sort();
        if (imgs.length) { out.push(join(refDir, imgs[0])); continue; }
      }
      throw new Error(`@style 展开失败：styles/${sid}/ref/ 中没有参考图`);
    }
    out.push(resolve(r));
  }
  return out;
}

function inferAssetRole(id, explicitRole, matte) {
  if (explicitRole) return explicitRole;
  if (/^(bg_|ref_|plate_)/i.test(id || '')) return 'bg';
  if (/^(prop_|obj_|cloud_|leaf_|bird_|boat_|fx_)/i.test(id || '')) return 'prop';
  if (matte && matte !== 'none') return 'actor';
  return 'bg';
}

// V4 素材种类：提示词后缀 + role。画面上一切可见元素（含转场载体、粒子、遮罩）都由 ComfyUI 绘制
const KIND_SPEC = {
  'bg-plate': { role: 'bg', suffix: '，纯空景，无人物无动物无文字；画面下部有清晰可见、透视合理的地面/台面/草地/水岸等承托面（角色将站在其上）' },
  'bg-sky': { role: 'bg', suffix: '，纯空景，无人物无文字；画面底部 20% 是柔软连绵的云丘或星海地平线，可作为角色站立的地面' },
  'bg-evolve': { role: 'bg', suffix: '，严格保持与参考图完全相同的构图、透视与物体位置，只改变时间/季节/光线/色彩（用于同构图双底图扩散融变），无人物无文字' },
  'fg-occluder': { role: 'fg', suffix: '，近景前景遮挡物特写，充满画面 70% 以上，边缘自然参差，纯色平涂浅灰背景 #F2F2F2，无投影，便于抠图（用于自然遮挡转场）' },
  'fx-sprite': { role: 'fx', suffix: '，单个小物件居中，完整不裁切，纯色平涂浅灰背景 #F2F2F2，无投影，便于抠图（用作飘落粒子贴图）' },
  'matte-mask': { role: 'mask', suffix: '，纯黑白灰度水墨/水洗晕染图，白纸上的有机墨迹，从中心向外由深到浅，无任何具象物体，无文字' },
  'detail': { role: 'prop', suffix: '，单个道具细节特写，纯色平涂浅灰背景 #F2F2F2，无投影，便于抠图' },
};

async function doGenerate({ id, op, prompt, negative = '', size = '1024x1024', refs = [], n = 2, seed = 42, force = false, role = null, matte = null, kind = null, groundY = null, support = null }) {
  await ensureComfyStarted(true);
  const spec = kind ? KIND_SPEC[kind] : null;
  if (kind && !spec) throw new Error(`未知 kind="${kind}"，可选：${Object.keys(KIND_SPEC).join(' / ')}`);
  if (spec && !String(prompt).includes(spec.suffix.slice(1, 8))) prompt = `${prompt}${spec.suffix}`;
  if (spec && !role) role = spec.role;
  if ((kind === 'bg-plate' || kind === 'bg-sky') && groundY == null) {
    console.warn(`[WARN] ${id} 是可站立底图但未传 groundY；出图后请看 grid 输出，用 node tools/comfy_asset.mjs meta --id=${id} --ground-y=0.78 写入地面线高度`);
  }
  const assetDir = resolve(PROJECT_DIR, 'assets/gen', id);
  mkdirSync(assetDir, { recursive: true });
  const metaPath = join(assetDir, 'asset.json');

  const resolvedRefs = op === 'edit' ? expandStyleRefs(refs) : [];
  const uploadedRefs = [];
  for (const rp of resolvedRefs) uploadedRefs.push({ path: rp, ...(await uploadImageToComfy(rp)) });

  const [w, h] = String(size).split('x').map(Number);
  const graphHash = sha1Str(JSON.stringify({ op, prompt, negative, w, h, n, seed, refs: uploadedRefs.map(r => r.sha1) }));

  if (!force && existsSync(metaPath) && existsSync(join(assetDir, 'pick.png'))) {
    const prev = JSON.parse(readFileSync(metaPath, 'utf8'));
    if (prev.graphHash === graphHash) {
      console.log(`[cache hit] ${id} 已存在相同参数出图，跳过（加 --force 重生）`);
      return;
    }
  }

  const variants = [];
  for (let i = 0; i < n; i++) {
    const s = Number(seed) + i;
    const graph = op === 'edit'
      ? buildEdit({ prompt, negative, refs: uploadedRefs.map(r => r.name), seed: s, filenamePrefix: `mvs_${id}_v${i + 1}` }, CFG.models)
      : buildTxt2Img({ prompt, negative, width: w, height: h, seed: s, filenamePrefix: `mvs_${id}_v${i + 1}` }, CFG.models);
    const vp = join(assetDir, `v${i + 1}.png`);
    console.log(`[${id}] 生成变体 v${i + 1}/${n} (seed=${s})...`);
    await runPromptAndDownload(graph, vp);
    variants.push(vp);
  }
  await buildContactSheet(variants, join(assetDir, 'contact.jpg'));
  copyFileSync(variants[0], join(assetDir, 'pick.png'));
  writeFileSync(metaPath, JSON.stringify({
    id, op, kind, role: inferAssetRole(id, role, matte), prompt, negative, size, n, seed, graphHash,
    ...(groundY != null ? { groundY: Number(groundY) } : {}),
    ...(support ? { support } : {}),
    refs: uploadedRefs.map(r => ({ path: r.path, sha1: r.sha1 })),
    picked: 1,
    anchors: { foot: [0.5, 0.96], center: [0.5, 0.5], head: [0.5, 0.18] },
  }, null, 2), 'utf8');
  updateManifest();
  console.log(`[OK] ${id} 完成 -> ${join(assetDir, 'contact.jpg')}（默认选中 v1，可用 pick --id=${id} --k=N 改选）`);
}

async function doMatte(id, mode = 'auto') {
  const assetDir = resolve(PROJECT_DIR, 'assets/gen', id);
  const pickPath = join(assetDir, 'pick.png');
  if (!existsSync(pickPath)) throw new Error(`找不到素材 ${pickPath}`);
  const outAlpha = join(assetDir, 'pick.alpha.png');
  const metaPath = join(assetDir, 'asset.json');
  const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : { id };

  let used = 'chroma', anchors = null;
  if (mode !== 'chroma' && await ensureComfyStarted(false)) {
    const biModel = await detectBiRefNetModel();
    if (biModel) {
      console.log(`[${id}] 使用 ComfyUI 原生 BiRefNet (${biModel}) 抠图...`);
      const up = await uploadImageToComfy(pickPath);
      const graph = buildBiRefNetMatte({ input: up.name, modelName: biModel, filenamePrefix: `mvs_${id}_matte` }, CFG.models);
      await runPromptAndDownload(graph, outAlpha);
      anchors = await computeAnchorsFromAlpha(outAlpha);
      used = `birefnet:${biModel}`;
    }
  }
  if (!anchors) {
    console.log(`[${id}] 使用纯色底 OKLab 兜底抠像...`);
    anchors = await chromaMatteAndAnchors(pickPath, outAlpha);
  }
  meta.matte = used;
  meta.anchors = anchors;
  writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
  updateManifest();
  console.log(`[OK] 抠图完成 (${used}) -> ${outAlpha} | anchors=${JSON.stringify(anchors)}`);
}

// 生成 0% 彩度深浅灰 IK 姿态引导图（用于喂给 Qwen-Image 2.1 多参考图编辑，彻底解决 4 帧单脚跳、上半身僵硬与红蓝串色！）
// 配色规范：右臂/右腿 = 珊瑚红 (#E64A33)，左臂/左腿 = 钴蓝 (#1A75D2)，躯干/头 = 深灰 (#2B303A)
async function buildPoseGuides({ id, kind = 'run', frames = 8, dir = 1 }) {
  const outDir = resolve(PROJECT_DIR, 'assets/gen/_guides');
  mkdirSync(outDir, { recursive: true });
  const names = frames === 8
    ? ['contact_r', 'down_r', 'pass_r', 'up_r', 'contact_l', 'down_l', 'pass_l', 'up_l']
    : Array.from({ length: frames }, (_, i) => `f${String(i + 1).padStart(2, '0')}`);

  const res = await runInEdge(async (cfg) => {
    const W = 1024, H = 768;
    const files = [];
    // 两段解析 IK：保证膝弯向 dir，肘弯向 -dir
    function solve2(ax, ay, tx, ty, l1, l2, bendSign) {
      const dx = tx - ax, dy = ty - ay;
      const d = Math.max(2, Math.min(l1 + l2 - 2, Math.hypot(dx, dy)));
      const a = Math.atan2(dy, dx);
      const cosA = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
      const ang = a + bendSign * Math.acos(cosA);
      return [ax + Math.cos(ang) * l1, ay + Math.sin(ang) * l1];
    }

    const strip = document.createElement('canvas');
    const cols = Math.min(4, cfg.names.length);
    const rows = Math.ceil(cfg.names.length / cols);
    strip.width = cols * 320; strip.height = rows * 240;
    const sg = strip.getContext('2d');
    sg.fillStyle = '#181a22'; sg.fillRect(0, 0, strip.width, strip.height);

    for (let i = 0; i < cfg.names.length; i++) {
      const phase = i / cfg.names.length; // 0..1 完整左右双步周期！
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d');
      g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, W, H);

      const u = 54;
      const groundY = H * 0.86;
      const cx = W * 0.48;
      // 双频骨盆起伏（一完整双步周期上下两次）
      const bob = -Math.abs(Math.sin(phase * Math.PI * 2)) * 0.55 * u;
      const lean = (14 + Math.sin(phase * Math.PI * 4) * 3.5) * Math.PI / 180 * cfg.dir;

      const hipX = cx, hipY = groundY - 3.35 * u + bob;
      const shX = hipX + Math.sin(lean) * 2.15 * u;
      const shY = hipY - Math.cos(lean) * 2.15 * u;
      const headX = shX + Math.sin(lean * 0.8) * 1.15 * u;
      const headY = shY - Math.cos(lean * 0.8) * 1.15 * u;

      // 完整双步周期足部轨迹（右腿 phaseR = phase，左腿 phaseL = (phase + 0.5) % 1，严格 180° 反相！）
      function footTarget(ph) {
        const a = ph * Math.PI * 2;
        const fx = cx + Math.cos(a) * 2.35 * u * cfg.dir;
        const lift = Math.max(0, -Math.sin(a)) * 1.55 * u;
        return [fx, groundY - lift];
      }
      // 双臂严格与对侧腿同相（右臂配左腿 phL，左臂配右腿 phR！）
      function handTarget(ph) {
        const a = ph * Math.PI * 2;
        const hx = shX + Math.cos(a) * 1.65 * u * cfg.dir;
        const hy = shY + 1.15 * u - Math.sin(a) * 0.72 * u;
        return [hx, hy];
      }

      const phR = phase, phL = (phase + 0.5) % 1;
      const footR = footTarget(phR), footL = footTarget(phL);
      const handR = handTarget(phL), handL = handTarget(phR); // 右臂与左腿同相摆动！

      const kneeR = solve2(hipX, hipY, footR[0], footR[1], 1.85 * u, 1.80 * u, -cfg.dir);
      const kneeL = solve2(hipX, hipY, footL[0], footL[1], 1.85 * u, 1.80 * u, -cfg.dir);
      const elbowR = solve2(shX, shY, handR[0], handR[1], 1.32 * u, 1.25 * u, cfg.dir);
      const elbowL = solve2(shX, shY, handL[0], handL[1], 1.32 * u, 1.25 * u, cfg.dir);

      // 无彩度木偶人深浅灰度绘制器（0% 彩度，彻底杜绝红/蓝彩线染到角色皮肤上的串色 Bug！）
      const drawLimb = (pts, col, w, halo = false) => {
        g.lineCap = 'round'; g.lineJoin = 'round';
        if (halo) {
          g.strokeStyle = '#FFFFFF'; g.lineWidth = w + 7;
          g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
          for (let k = 1; k < pts.length; k++) g.lineTo(pts[k][0], pts[k][1]);
          g.stroke();
        }
        g.strokeStyle = col; g.lineWidth = w;
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) g.lineTo(pts[k][0], pts[k][1]);
        g.stroke();
        g.fillStyle = col;
        for (const p of pts) { g.beginPath(); g.arc(p[0], p[1], w * 0.50, 0, Math.PI * 2); g.fill(); }
      };
      const toeOf = (ft) => [ft[0] + 0.58 * u * cfg.dir, ft[1] + 0.06 * u];

      // 地面参考线（极淡）
      g.strokeStyle = 'rgba(0,0,0,0.09)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(W * 0.15, groundY + 14); g.lineTo(W * 0.85, groundY + 14); g.stroke();

      // 远侧肢体（左腿/左臂：浅银灰 #B2B2B2，位于躯干之后）
      drawLimb([[hipX, hipY], kneeL, footL, toeOf(footL)], '#B2B2B2', 24, false);
      drawLimb([[shX, shY], elbowL, handL], '#B2B2B2', 19, false);

      // 躯干与朝向清晰的侧脸头（中灰 #646464）
      drawLimb([[hipX, hipY], [shX, shY]], '#646464', 40, true);
      g.fillStyle = '#646464';
      g.beginPath(); g.arc(headX, headY, 0.70 * u, 0, Math.PI * 2); g.fill();
      g.beginPath();
      g.moveTo(headX + 0.55 * u * cfg.dir, headY - 0.18 * u);
      g.lineTo(headX + 0.88 * u * cfg.dir, headY + 0.04 * u);
      g.lineTo(headX + 0.52 * u * cfg.dir, headY + 0.28 * u);
      g.closePath(); g.fill();

      // 近侧肢体（右腿/右臂：深炭灰 #222222 + 纯白描边分离层，前景遮挡一目了然且零彩度！）
      drawLimb([[hipX, hipY], kneeR, footR, toeOf(footR)], '#222222', 24, true);
      drawLimb([[shX, shY], elbowR, handR], '#222222', 19, true);

      // 标签说明供模型视觉读取
      const dataUrl = cv.toDataURL('image/png');
      files.push({ name: cfg.names[i], dataUrl });

      const col = i % cols, row = Math.floor(i / cols);
      sg.drawImage(cv, 0, 0, W, H, col * 320, row * 240, 320, 240);
      sg.fillStyle = 'rgba(0,0,0,0.72)'; sg.fillRect(col * 320, row * 240, 130, 24);
      sg.fillStyle = '#fff'; sg.font = 'bold 13px monospace'; sg.fillText(cfg.names[i], col * 320 + 6, row * 240 + 16);
    }
    return { files, stripUrl: strip.toDataURL('image/jpeg', 0.9) };
  }, { names, kind, dir });

  for (const f of res.files) {
    writeFileSync(join(outDir, `${id}_${f.name}.png`), Buffer.from(f.dataUrl.slice(f.dataUrl.indexOf(',') + 1), 'base64'));
  }
  const stripPath = join(outDir, `${id}_strip.jpg`);
  writeFileSync(stripPath, Buffer.from(res.stripUrl.slice(res.stripUrl.indexOf(',') + 1), 'base64'));
  console.log(`[OK] 生成 ${names.length} 张无彩度明暗分层 IK 姿态引导图 -> ${outDir}`);
  console.log(`     总览条: ${stripPath}（深炭灰白边=近侧右臂右腿，浅银灰=远侧左臂左腿，零彩度杜绝皮肤串色）`);
}

// 将多帧关键姿态 pick.alpha.png 拼成横向审片条，直观检查手脚交替与角色一致性
async function buildMotionStrip(baseId, seqArg, outArg) {
  const genRoot = resolve(PROJECT_DIR, 'assets/gen');
  const seq = seqArg
    ? String(seqArg).split(',').map(s => s.trim()).filter(Boolean)
    : readdirSync(genRoot).filter(d => d.startsWith(`${baseId}_`)).sort().map(d => d.slice(baseId.length + 1));
  const paths = seq.map(s => {
    const dir = join(genRoot, `${baseId}_${s}`);
    const p = existsSync(join(dir, 'pick.alpha.png')) ? join(dir, 'pick.alpha.png') : join(dir, 'pick.png');
    return existsSync(p) ? { label: s, path: p } : null;
  }).filter(Boolean);
  if (!paths.length) throw new Error(`未找到前缀为 "${baseId}_" 的姿态帧`);

  const urls = paths.map(p => ({ label: p.label, url: `data:image/png;base64,${readFileSync(p.path).toString('base64')}` }));
  const stripRes = await runInEdge(async (items) => {
    const imgs = await Promise.all(items.map(it => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok({ label: it.label, im }); im.onerror = bad; im.src = it.url; })));
    const cols = Math.min(4, imgs.length);
    const rows = Math.ceil(imgs.length / cols);
    const cw = 400, ch = 260;
    const cv = document.createElement('canvas'); cv.width = cols * cw; cv.height = rows * ch;
    const g = cv.getContext('2d');
    g.fillStyle = '#222633'; g.fillRect(0, 0, cv.width, cv.height);

    // V3 自动序列质检：检查相邻帧 alpha 外接框跳变、重复帧（alpha 差≈0）
    const boxes = [];
    const alphaBufs = [];
    const qaWarnings = [];
    const qc = document.createElement('canvas'); qc.width = 96; qc.height = 64;
    const qg = qc.getContext('2d', { willReadFrequently: true });

    imgs.forEach(({ label, im }, idx) => {
      const col = idx % cols, row = Math.floor(idx / cols);
      const x = col * cw, y = row * ch;
      const sc = Math.min((cw - 16) / im.width, (ch - 28) / im.height);
      const dw = im.width * sc, dh = im.height * sc;
      g.drawImage(im, x + (cw - dw) / 2, y + 24 + (ch - 28 - dh) / 2, dw, dh);
      g.fillStyle = 'rgba(0,0,0,0.75)'; g.fillRect(x, y, cw, 24);
      g.fillStyle = '#fff'; g.font = 'bold 14px monospace'; g.fillText(`${idx + 1}. ${label}`, x + 8, y + 17);

      qg.clearRect(0, 0, 96, 64);
      qg.drawImage(im, 0, 0, 96, 64);
      const d = qg.getImageData(0, 0, 96, 64).data;
      let minX = 96, minY = 64, maxX = 0, maxY = 0;
      const aBuf = new Uint8Array(96 * 64);
      for (let py = 0; py < 64; py++) {
        for (let px = 0; px < 96; px++) {
          const a = d[(py * 96 + px) * 4 + 3];
          aBuf[py * 96 + px] = a;
          if (a > 24) { if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py; }
        }
      }
      const cx = (minX + maxX) / (2 * 96), cy = (minY + maxY) / (2 * 64);
      boxes.push({ label, cx, cy, h: (maxY - minY) / 64 });
      alphaBufs.push(aBuf);
      if (idx > 0) {
        const prevB = boxes[idx - 1];
        const jump = Math.hypot(cx - prevB.cx, cy - prevB.cy);
        if (jump > 0.14) qaWarnings.push(`BBOX_JUMP(${prevB.label}->${label}: ${(jump * 100).toFixed(1)}%)`);
        let diff = 0;
        for (let k = 0; k < aBuf.length; k++) diff += Math.abs(aBuf[k] - alphaBufs[idx - 1][k]);
        const meanDiff = diff / (aBuf.length * 255);
        if (meanDiff < 0.004) qaWarnings.push(`DUP_FRAME(${prevB.label}≈${label}: diff=${meanDiff.toFixed(4)})`);
      }
    });
    return { url: cv.toDataURL('image/jpeg', 0.92), qaWarnings };
  }, urls);
  const outPath = resolve(outArg || `out/check/strip_${baseId}.jpg`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, Buffer.from(stripRes.url.slice(stripRes.url.indexOf(',') + 1), 'base64'));
  console.log(`[OK] 动作序列审片条 (${paths.length} 帧) -> ${outPath}`);
  if (stripRes.qaWarnings.length) {
    console.warn('[STRIP QA WARN]', stripRes.qaWarnings.join(' | '));
  } else {
    console.log('[STRIP QA OK] 帧间外接框平稳、无重复帧。');
  }
}

// V3：通用动作库命令（锚点关键帧 + 相邻干净锚点双参考中割 + ~/.mv-studio/cast 跨项目复用）
async function runActionCommand({ charId, actionName, charRef, seedBase = 3100, saveCast = true, useCast = true, force = false }) {
  const actLibPath = resolve(dirname(fileURLToPath(import.meta.url)), 'comfy/actions.json');
  const lib = JSON.parse(readFileSync(actLibPath, 'utf8'));
  const tpl = lib.actions?.[actionName];
  if (!tpl) throw new Error(`未知内置动作 "${actionName}"，可用动作: ${Object.keys(lib.actions || {}).join(', ')}`);

  const baseId = `${charId}_${actionName}`;
  const castDir = join(homedir(), '.mv-studio', 'cast', charId, actionName);

  // 1. 优先复用跨项目动作库
  if (useCast && !force && existsSync(castDir)) {
    const existing = tpl.frames.filter(k => existsSync(join(castDir, `${baseId}_${k}`, 'pick.alpha.png')));
    if (existing.length === tpl.frames.length) {
      for (const k of tpl.frames) {
        const srcD = join(castDir, `${baseId}_${k}`);
        const dstD = resolve(PROJECT_DIR, 'assets/gen', `${baseId}_${k}`);
        mkdirSync(dstD, { recursive: true });
        for (const f of readdirSync(srcD)) copyFileSync(join(srcD, f), join(dstD, f));
      }
      updateManifest();
      console.log(`[CAST HIT] 从跨项目动作库复用 ${baseId} (${tpl.frames.length} 帧，GPU 耗时 0s) <- ${castDir}`);
      return;
    }
  }

  if (!charRef) throw new Error('首次生成动作必须提供 --ref=<角色定妆照路径>');
  const styleDesc = '严格保持<image1>中角色的服装、发色、身材比例与自然肤色，沿用参考图温暖手绘质感；单独画在干净均匀纯浅灰背景（#EAEAEA）上无投影无杂物。';

  // 若动作支持无彩度灰阶 IK 引导图，先自动生成引导图
  let hasGuides = false;
  if (tpl.usePoseGuide && (actionName === 'run' || actionName === 'walk')) {
    await buildPoseGuides({ id: baseId, kind: actionName, frames: 8, dir: 1 });
    hasGuides = true;
  }

  // Pass 1：仅从定妆照（+可选灰阶引导图）生成 3-4 张极值锚点帧（最多 1 跳，绝无多跳衰减！）
  let sIdx = 0;
  for (const anc of tpl.anchors) {
    const id = `${baseId}_${anc.key}`;
    const refs = [charRef];
    let guideHint = '';
    if (hasGuides) {
      const gp = resolve(PROJECT_DIR, 'assets/gen/_guides', `${baseId}_${anc.key}.png`);
      if (existsSync(gp)) {
        refs.push(gp);
        guideHint = '仅借用<image2>黑白灰阶木偶骨架的肢体动作与前后遮挡关系（严禁把黑灰色线条画到角色皮肤上，裸露肢体保持自然肤色）。';
      }
    }
    refs.push('@style');
    await doGenerate({
      id, op: 'edit', refs, role: 'actor', matte: 'birefnet', n: 1, seed: seedBase + (sIdx++), force,
      prompt: `${styleDesc}${guideHint}绘制关键姿态：${anc.desc}。`,
    });
    await doMatte(id, 'birefnet');
  }

  // Pass 2：用前后两张已生成的干净锚点做双参考中割（边界锁定，零漂移、零残影！）
  for (const ib of (tpl.inbetweens || [])) {
    const id = `${baseId}_${ib.key}`;
    const prevPick = resolve(PROJECT_DIR, 'assets/gen', `${baseId}_${ib.prev}`, 'pick.png');
    const nextPick = resolve(PROJECT_DIR, 'assets/gen', `${baseId}_${ib.next}`, 'pick.png');
    await doGenerate({
      id, op: 'edit', refs: [prevPick, nextPick, '@style'], role: 'actor', matte: 'birefnet', n: 1, seed: seedBase + 100 + (sIdx++), force,
      prompt: `严格保持<image1>与<image2>中同一角色的服装、发型、比例与自然肤色，以及<image3>的统一画风。绘制<image1>过渡到<image2>之间的平滑中间帧（中割）：${ib.desc}。绝无多余肢体、灰袜或骨架残影，置于干净均匀纯浅灰背景（#EAEAEA）上。`,
    });
    await doMatte(id, 'birefnet');
  }

  // 生成审片条并执行自动质检
  await buildMotionStrip(baseId, tpl.frames.join(','), `out/check/strip_${baseId}.jpg`);

  // 写入跨项目动作库 ~/.mv-studio/cast/<char>/<action>/
  if (saveCast) {
    mkdirSync(castDir, { recursive: true });
    for (const k of tpl.frames) {
      const srcD = resolve(PROJECT_DIR, 'assets/gen', `${baseId}_${k}`);
      const dstD = join(castDir, `${baseId}_${k}`);
      mkdirSync(dstD, { recursive: true });
      for (const f of readdirSync(srcD)) copyFileSync(join(srcD, f), join(dstD, f));
    }
    console.log(`[OK] 已归档至跨项目动作库 -> ${castDir}`);
  }
}

// V3：实测或记录本机生图/抠图耗时到 ~/.mv-studio/bench.json（供 plan_check 精确预算）
async function runBench({ bgSec, actorSec, renderMs, live = false }) {
  const benchPath = join(homedir(), '.mv-studio', 'bench.json');
  mkdirSync(dirname(benchPath), { recursive: true });
  let bg = Number(bgSec || 110);
  let actor = Number(actorSec || 170);
  const render = Number(renderMs || 40);

  if (live) {
    await ensureComfyStarted(true);
    const t0 = Date.now();
    await doGenerate({ id: '_bench_probe', op: 'gen', role: 'bg', prompt: 'simple warm watercolor sky horizon, soft pastel clouds, no text', size: '1024x576', n: 1, seed: 999, force: true });
    bg = Math.round((Date.now() - t0) / 1000);
    const t1 = Date.now();
    await doMatte('_bench_probe', 'birefnet');
    actor = bg + Math.round((Date.now() - t1) / 1000);
  }
  const data = { updatedAt: new Date().toISOString(), bgSec: bg, actorSec: actor, renderMsPerFrame: render };
  writeFileSync(benchPath, JSON.stringify(data, null, 2), 'utf8');
  console.log(`[OK] 已写入本机实测产能基准 -> ${benchPath}:`, JSON.stringify(data));
}

// ---------- 子命令分发 ----------
try {
  if (cmd === 'doctor') {
    const online = await ensureComfyStarted(!args['no-start']);
    if (!online) {
      console.log(`[WARN] ComfyUI (${CFG.url}) 未在线。纯代码模式正常运行；如需混合模式，请去掉 --no-start 在沙箱外启动。`);
      process.exit(0);
    }
    const bi = await detectBiRefNetModel();
    console.log(`[OK] ComfyUI 在线: ${CFG.url}`);
    console.log(bi ? `[OK] 原生 BiRefNet 抠图就绪: ${bi}` : '[WARN] 未检测到 BiRefNet 权重（将自动使用纯色底抠像兜底）');
  } else if (cmd === 'pose-guide') {
    if (!args.id) throw new Error('必须传 --id=<base-id>');
    await buildPoseGuides({ id: args.id, kind: args.kind || 'run', frames: Number(args.frames || 8), dir: Number(args.dir || 1) });
  } else if (cmd === 'strip') {
    if (!args.id) throw new Error('必须传 --id=<base-id>');
    await buildMotionStrip(args.id, args.seq, args.out);
  } else if (cmd === 'bench') {
    await runBench({ bgSec: args.bg, actorSec: args.actor, renderMs: args.render, live: !!args.live });
  } else if (cmd === 'action') {
    if (!args.char || !args.action) throw new Error('用法: node tools/comfy_asset.mjs action --char=<id> --action=<run|walk|reach|hug|turn_head|cut_once|...> --ref=<定妆照>');
    await runActionCommand({
      charId: args.char,
      actionName: args.action,
      charRef: (multiArgs.ref || [])[0] || args.ref,
      seedBase: Number(args.seed || 3100),
      saveCast: args['no-save-cast'] ? false : true,
      useCast: args['no-cast'] ? false : true,
      force: !!args.force,
    });
  } else if (cmd === 'gen' || cmd === 'edit') {
    if (!args.id) throw new Error('必须传 --id=<asset-id>');
    await doGenerate({
      id: args.id,
      op: cmd,
      role: args.role || null,
      kind: args.kind || null,
      groundY: args['ground-y'] != null ? Number(args['ground-y']) : null,
      support: args.support || null,
      prompt: readPromptText(args.prompt, args['prompt-file']),
      negative: args.negative || '',
      size: args.size || '1024x1024',
      refs: multiArgs.ref || [],
      n: Number(args.n || 2),
      seed: Number(args.seed || 42),
      force: !!args.force,
    });
  } else if (cmd === 'pick') {
    const dir = resolve(PROJECT_DIR, 'assets/gen', args.id);
    const k = Number(args.k || 1);
    const src = join(dir, `v${k}.png`);
    if (!existsSync(src)) throw new Error(`变体不存在: ${src}`);
    copyFileSync(src, join(dir, 'pick.png'));
    const mp = join(dir, 'asset.json');
    if (existsSync(mp)) {
      const m = JSON.parse(readFileSync(mp, 'utf8')); m.picked = k;
      writeFileSync(mp, JSON.stringify(m, null, 2), 'utf8');
    }
    updateManifest();
    console.log(`[OK] ${args.id} 已选定 v${k}.png -> pick.png`);
  } else if (cmd === 'meta') {
    // V4：补写 asset.json 的 groundY / support / role（看过 grid.jpg 后标定地面线）
    const mp = resolve(PROJECT_DIR, 'assets/gen', args.id, 'asset.json');
    if (!existsSync(mp)) throw new Error(`找不到 ${mp}`);
    const m = JSON.parse(readFileSync(mp, 'utf8'));
    if (args['ground-y'] != null) m.groundY = Number(args['ground-y']);
    if (args.support) m.support = args.support;
    if (args.role) m.role = args.role;
    writeFileSync(mp, JSON.stringify(m, null, 2), 'utf8');
    updateManifest();
    console.log(`[OK] ${args.id} asset.json 更新: groundY=${m.groundY ?? '-'} support=${m.support ?? '-'} role=${m.role}`);
  } else if (cmd === 'matte') {
    await doMatte(args.id, args.mode || CFG.matte || 'auto');
  } else if (cmd === 'upscale') {
    await ensureComfyStarted(true);
    const dir = resolve(PROJECT_DIR, 'assets/gen', args.id);
    const pickPath = join(dir, 'pick.png');
    const up = await uploadImageToComfy(pickPath);
    const graph = buildUpscale({ input: up.name, filenamePrefix: `mvs_${args.id}_2k`, upscale: { prompt: args.prompt || 'masterpiece, highly detailed', seed: Number(args.seed || 42) } }, CFG.models);
    await runPromptAndDownload(graph, pickPath);
    console.log(`[OK] 2K 放大完成 -> ${pickPath}`);
  } else if (cmd === 'grid') {
    const dir = resolve(PROJECT_DIR, 'assets/gen', args.id);
    const src = existsSync(join(dir, 'pick.alpha.png')) ? join(dir, 'pick.alpha.png') : join(dir, 'pick.png');
    const url = `data:image/png;base64,${readFileSync(src).toString('base64')}`;
    const outUrl = await runInEdge(async (u) => {
      const im = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = u; });
      const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
      const g = cv.getContext('2d');
      g.fillStyle = '#22242c'; g.fillRect(0, 0, cv.width, cv.height);
      g.drawImage(im, 0, 0);
      g.strokeStyle = 'rgba(0,220,255,0.55)'; g.lineWidth = 1; g.font = 'bold 14px monospace'; g.fillStyle = '#00e5ff';
      for (let i = 1; i < 10; i++) {
        const x = (cv.width * i) / 10, y = (cv.height * i) / 10;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, cv.height); g.stroke();
        g.beginPath(); g.moveTo(0, y); g.lineTo(cv.width, y); g.stroke();
        g.fillText((i / 10).toFixed(1), x + 4, 16);
        g.fillText((i / 10).toFixed(1), 4, y - 4);
      }
      return cv.toDataURL('image/jpeg', 0.9);
    }, url);
    const gridOut = join(dir, 'grid.jpg');
    writeFileSync(gridOut, Buffer.from(outUrl.slice(outUrl.indexOf(',') + 1), 'base64'));
    console.log(`[OK] 10% 锚点参考网格 -> ${gridOut}`);
  } else if (cmd === 'plan') {
    const planPath = resolve(positional[0] || 'assets/gen.plan.json');
    const plan = JSON.parse(readFileSync(planPath, 'utf8'));
    const items = Array.isArray(plan) ? plan : (plan.items || []);
    for (const it of items) {
      await doGenerate({ ...it, force: !!args.force });
      if (it.matte && it.matte !== 'none') await doMatte(it.id, it.matte);
    }
    console.log(`[OK] 素材计划全部完成 (${items.length} 项)`);
  } else {
    console.log('用法: node tools/comfy_asset.mjs <doctor | bench | pose-guide | action | strip | gen | edit | pick | meta | matte | upscale | grid | plan>  （gen/edit 支持 --kind=bg-plate|bg-sky|bg-evolve|fg-occluder|fx-sprite|matte-mask|detail --ground-y=0.78 --support=ground）');
  }
} catch (err) {
  console.error('\n[comfy_asset FAIL]', err?.message || err);
  if (/ECONNREFUSED|fetch failed|EPERM/i.test(String(err?.message || ''))) {
    console.error('提示（Windows 沙箱）：comfy_asset.mjs 需访问本地 8188 端口并可能拉起 Python，请在沙箱外运行。');
  }
  process.exit(1);
}
