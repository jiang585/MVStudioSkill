// tools/style_lab.mjs — V2 看图学风格闭环 CLI（安全端口 + 边框 4x 加权底色 + 多图/变体 + 防乱码 + 高清参考图 + 3 镜头 test）
// 用法：
//   node tools/style_lab.mjs list
//   node tools/style_lab.mjs import ref1.jpg [ref2.jpg ...] --id=rainy-film [--variant=night] [--notes=grammar.md]
//   node tools/style_lab.mjs swatch rainy-film
//   node tools/style_lab.mjs compare rainy-film
//   node tools/style_lab.mjs test rainy-film
//   node tools/style_lab.mjs pull rainy-film
import http from 'node:http';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import puppeteer from 'puppeteer-core';
import { converter } from 'culori';
import { listenSafePort } from './lib/server.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = process.cwd();
const SKILL_ROOT = resolve(__dirname, '../..');
const BUILTIN_STYLES = resolve(SKILL_ROOT, 'styles');

function resolveUserHome() {
  const preferred = process.env.MV_STUDIO_HOME || join(homedir(), '.mv-studio');
  try {
    mkdirSync(join(preferred, 'styles'), { recursive: true });
    return preferred;
  } catch (_) {
    const fb = resolve(PROJECT_DIR, '.mv-studio');
    mkdirSync(join(fb, 'styles'), { recursive: true });
    return fb;
  }
}

const USER_HOME = resolveUserHome();
const USER_STYLES = join(USER_HOME, 'styles');
const PROJECT_STYLES = resolve(PROJECT_DIR, 'styles');

const toOklch = converter('oklch');
const rgbToOklchCss = (r, g, b) => {
  const c = toOklch({ mode: 'rgb', r: r / 255, g: g / 255, b: b / 255 });
  return `oklch(${(c.l || 0).toFixed(3)} ${(c.c || 0).toFixed(3)} ${(c.h || 0).toFixed(1)})`;
};

// Bug 7：检测 U+FFFD 与典型 GBK 乱码
function hasMojibake(str) {
  if (!str) return false;
  return /\uFFFD/.test(str) || /[ÃÂÐÑÒÓÔÕÖØÙÚÛÜÝÞß]{2,}/.test(str) || /锟斤拷/.test(str);
}

const argv = process.argv.slice(2);
const cmd = argv[0];
const positional = argv.slice(1).filter(a => !a.startsWith('--'));
const args = Object.fromEntries(argv.slice(1).filter(a => a.startsWith('--')).map(a => {
  const eq = a.indexOf('=');
  return eq < 0 ? [a.slice(2), true] : [a.slice(2, eq), a.slice(eq + 1)];
}));

function findStyleDir(id) {
  for (const root of [PROJECT_STYLES, USER_STYLES, BUILTIN_STYLES]) {
    const dir = join(root, id);
    if (existsSync(join(dir, 'style.json'))) return dir;
  }
  return null;
}

function findBrowser() {
  const cands = [
    args.chrome, process.env.CHROME_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].filter(Boolean);
  const hit = cands.find(p => existsSync(p));
  if (!hit) throw new Error('未找到 Edge/Chrome，请设置 CHROME_PATH 或传 --chrome=<path>');
  return hit;
}

async function launchEdge() {
  try {
    return await puppeteer.launch({
      executablePath: findBrowser(),
      headless: true,
      args: [
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
        '--ignore-gpu-blocklist',
        ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
        '--window-size=1280,720',
      ],
    });
  } catch (err) {
    if (/userDataDir|already running|incorrect|EPERM/i.test(String(err?.message || ''))) {
      throw new Error(`${err.message}\n提示（Windows 沙箱）：style_lab.mjs 需拉起无头 Edge，请在沙箱外运行。`);
    }
    throw err;
  }
}

// Bug 5 根治：在 Edge Canvas 中采样，给外圈 8% 边框像素 4× 权重判断 ground（解决深蓝星海+白巨手误判亮底）；同时保留 >=1024px 高清参考图
async function analyzeImagesInEdge(browser, imgPaths) {
  const dataUrls = imgPaths.map(p => {
    const buf = readFileSync(p);
    const ext = extname(p).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return `data:${mime};base64,${buf.toString('base64')}`;
  });

  const page = await browser.newPage();
  const res = await page.evaluate(async (srcs) => {
    const loadImg = s => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = s; });
    const imgs = await Promise.all(srcs.map(loadImg));

    const toLin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const rgb2lab = (r, g, b) => {
      const lr = toLin(r / 255), lg = toLin(g / 255), lb = toLin(b / 255);
      const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
      const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
      const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
      return [
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
      ];
    };

    const pts = [];
    const lumaHist = new Array(16).fill(0);
    const satHist = new Array(8).fill(0);
    let totalPx = 0, sumL = 0, sumL2 = 0, highSat = 0, edgeSum = 0, grainSum = 0, edgeCnt = 0;
    const hiResUrls = [];

    for (const img of imgs) {
      // 保存长边 >= 1024px 的清晰参考图（供 Qwen 多参考图学习笔触，不再缩成 25KB 小图）
      const targetMax = Math.max(1024, Math.min(1536, Math.max(img.width, img.height)));
      const hSc = Math.min(1, targetMax / Math.max(img.width, img.height));
      const hw = Math.round(img.width * hSc), hh = Math.round(img.height * hSc);
      const hcv = document.createElement('canvas'); hcv.width = hw; hcv.height = hh;
      hcv.getContext('2d').drawImage(img, 0, 0, hw, hh);
      hiResUrls.push(hcv.toDataURL('image/jpeg', 0.92));

      // 下采样到 200px 做像素统计
      const sc = Math.min(1, 200 / Math.max(img.width, img.height));
      const w = Math.max(16, Math.round(img.width * sc)), h = Math.max(16, Math.round(img.height * sc));
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;

      const luma = new Float32Array(w * h);
      const bx = Math.max(2, Math.round(w * 0.08)), by = Math.max(2, Math.round(h * 0.08));
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x, o = i * 4;
          const r = data[o], g = data[o + 1], b = data[o + 2];
          const lab = rgb2lab(r, g, b);
          const L = lab[0], C = Math.hypot(lab[1], lab[2]);
          luma[i] = L;
          sumL += L; sumL2 += L * L; totalPx++;
          lumaHist[Math.min(15, Math.max(0, Math.floor(L * 16)))]++;
          satHist[Math.min(7, Math.max(0, Math.floor((C / 0.35) * 8)))]++;
          if (C > 0.11) highSat++;
          if (i % 2 === 0) {
            const isBorder = x < bx || x >= w - bx || y < by || y >= h - by;
            pts.push({ r, g, b, L, a: lab[1], bl: lab[2], C, borderW: isBorder ? 4 : 1 });
          }
        }
      }
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          const gx = luma[idx + 1] - luma[idx - 1];
          const gy = luma[idx + w] - luma[idx - w];
          const lap = Math.abs(4 * luma[idx] - luma[idx - 1] - luma[idx + 1] - luma[idx - w] - luma[idx + w]);
          edgeSum += Math.hypot(gx, gy); grainSum += lap; edgeCnt++;
        }
      }
    }

    // 确定性 OKLab k-means (k=7)，同时统计全图占比 w 与边框加权占比 bw
    const K = 7;
    const centers = [];
    for (let k = 0; k < K; k++) {
      const p = pts[Math.floor(((k + 0.5) / K) * pts.length)];
      centers.push({ L: p.L, a: p.a, bl: p.bl, r: p.r, g: p.g, b: p.b, w: 0, bw: 0 });
    }
    const totalBw = pts.reduce((s, p) => s + p.borderW, 0) || 1;
    for (let iter = 0; iter < 12; iter++) {
      const acc = centers.map(() => ({ L: 0, a: 0, bl: 0, r: 0, g: 0, b: 0, n: 0, bw: 0 }));
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        let best = 0, bestD = Infinity;
        for (let k = 0; k < K; k++) {
          const c = centers[k];
          const d = (p.L - c.L) ** 2 + (p.a - c.a) ** 2 + (p.bl - c.bl) ** 2;
          if (d < bestD) { bestD = d; best = k; }
        }
        const ac = acc[best];
        ac.L += p.L; ac.a += p.a; ac.bl += p.bl; ac.r += p.r; ac.g += p.g; ac.b += p.b; ac.n++; ac.bw += p.borderW;
      }
      for (let k = 0; k < K; k++) {
        if (acc[k].n > 0) {
          const nn = acc[k].n;
          centers[k] = {
            L: acc[k].L / nn, a: acc[k].a / nn, bl: acc[k].bl / nn,
            r: Math.round(acc[k].r / nn), g: Math.round(acc[k].g / nn), b: Math.round(acc[k].b / nn),
            w: nn / pts.length, bw: acc[k].bw / totalBw,
          };
        }
      }
    }
    const clusters = centers.filter(c => c.w > 0.004).sort((a, b) => b.bw - a.bw);

    const key = sumL / Math.max(1, totalPx);
    const contrast = Math.sqrt(Math.max(0, sumL2 / Math.max(1, totalPx) - key * key));
    const highSatRatio = highSat / Math.max(1, totalPx);
    return {
      clusters,
      key: +key.toFixed(3),
      contrast: +contrast.toFixed(3),
      satProfile: highSatRatio < 0.04 ? 'muted' : highSatRatio < 0.20 ? 'accents-only' : 'even',
      lumaHist: lumaHist.map(v => +(v / Math.max(1, totalPx)).toFixed(4)),
      satHist: satHist.map(v => +(v / Math.max(1, totalPx)).toFixed(4)),
      edgeDensity: +(edgeSum / Math.max(1, edgeCnt)).toFixed(4),
      grainEnergy: +(grainSum / Math.max(1, edgeCnt)).toFixed(4),
      hiResUrls,
    };
  }, dataUrls);
  await page.close();
  return res;
}

async function renderGridPage(browser, styleId, modeKind, outPath) {
  const styleDir = findStyleDir(styleId);
  if (!styleDir) throw new Error(`找不到风格 "${styleId}"`);
  const styleJson = JSON.parse(readFileSync(join(styleDir, 'style.json'), 'utf8'));

  const server = http.createServer((req, res) => {
    const u = (req.url || '/').split('?')[0];
    if (u === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (u === '/swatch.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html><head><meta charset="utf-8">
        <script src="/vendor/p5.min.js"></script><script src="/vendor/p5.brush.js"></script><script src="/vendor/rough.js"></script>
        <script>const PROJECT={title:'swatch',duration:6,size:'640x360',fps:24,bpm:120,offset:0,style:${JSON.stringify(styleId)}};</script>
        <script src="/src/styles.js"></script><script src="/src/audio.js"></script><script src="/src/lyrics.js"></script>
        <script src="/src/modes/registry.js"></script><script src="/src/motion.js"></script>
        <script src="/src/transitions.js"></script><script src="/src/assets.js"></script>
        <script src="/src/timeline.js"></script><script src="/src/core.js"></script>
        <script src="/src/modes/watercolor.js"></script><script src="/src/modes/vinyl.js"></script>
        <script src="/src/modes/visualizer.js"></script><script src="/src/modes/lyrics.js"></script>
        <script src="/src/modes/kinetic_type.js"></script>
      </head><body><canvas id="out" width="640" height="360"></canvas>
      <script>
        MV_STYLE_STORE.register(${JSON.stringify(styleJson)});
        MV_LYRICS.setLines([{start:0,end:6,text:'声色随心流转于纸页之间'}]);
        window.renderGrid = async (kind) => {
          const S = MV_STYLE_STORE.get(${JSON.stringify(styleId)});
          if (kind === 'test') {
            const grid = document.createElement('canvas'); grid.width = 1280; grid.height = 260;
            const g = grid.getContext('2d');
            g.fillStyle = S.color('ground'); g.fillRect(0, 0, 1280, 260);
            const shots3 = [
              ['1.landscape', [{id:'t1',at:0,dur:6,style:${JSON.stringify(styleId)},layers:[{surface:'brush',draw(w,f){skyWash(f); paint(bandPts(f.H*0.74,f.H*0.04,9),{fill:f.S.color('main',1),fillOp:160,ink:null});}}]}]],
              ['2.figure',    [{id:'t2',at:0,dur:6,style:${JSON.stringify(styleId)},layers:[{surface:'brush',draw(w,f){skyWash(f);}},{surface:'2d',draw(c,f){const R=rig({unit:18,proportions:'adult'}); drawFigure(c,f,R.solve(f.W*0.5,f.H*0.82,gait(1.2,{kind:'run'})),{color:f.S.color('ink'),coat:true});}}]}]],
              ['3.type',      [{id:'t3',at:0,dur:6,style:${JSON.stringify(styleId)},layers:[{mode:'kinetic_type',opts:{text:${JSON.stringify(styleJson.name || styleId)}}}]}]],
            ];
            for (let i = 0; i < 3; i++) {
              MV_TIMELINE.clear(); shots(shots3[i][1]);
              await renderFrame(1.2);
              const x = 16 + i * 420;
              g.drawImage(outC, 0, 0, 640, 360, x, 15, 408, 230);
              g.fillStyle = 'rgba(0,0,0,0.68)'; g.fillRect(x, 15, 130, 24);
              g.fillStyle = '#fff'; g.font = 'bold 13px monospace'; g.fillText(shots3[i][0], x + 8, 31);
            }
            return grid.toDataURL('image/jpeg', 0.92);
          }
          const grid = document.createElement('canvas'); grid.width = 1272; grid.height = 524;
          const g = grid.getContext('2d');
          g.fillStyle = S.color('ground'); g.fillRect(0, 0, 1272, 524);
          const cells = [
            ['watercolor', [{id:'c1',at:0,dur:6,style:${JSON.stringify(styleId)},layers:[{mode:'watercolor'}]}]],
            ['vinyl',      [{id:'c2',at:0,dur:6,style:${JSON.stringify(styleId)},layers:[{mode:'vinyl'}]}]],
            ['visualizer', [{id:'c3',at:0,dur:6,style:${JSON.stringify(styleId)},layers:[{mode:'visualizer'}]}]],
            ['lyrics',     [{id:'c4',at:0,dur:6,style:${JSON.stringify(styleId)},layers:[{mode:'lyrics',opts:{layout:'scroll'}}]}]],
            ['kinetic',    [{id:'c5',at:0,dur:6,style:${JSON.stringify(styleId)},layers:[{mode:'kinetic_type',opts:{text:${JSON.stringify(styleJson.name || styleId)}}}]}]],
          ];
          for (let i = 0; i < cells.length; i++) {
            MV_TIMELINE.clear(); shots(cells[i][1]);
            await renderFrame(1.4);
            const col = i % 3, row = Math.floor(i / 3);
            const x = 16 + col * 420, y = 16 + row * 260;
            g.drawImage(outC, 0, 0, 640, 360, x, y, 408, 230);
            g.fillStyle = 'rgba(0,0,0,0.65)'; g.fillRect(x, y, 130, 26);
            g.fillStyle = '#fff'; g.font = 'bold 14px monospace'; g.fillText(cells[i][0], x + 8, y + 18);
          }
          const sx = 16 + 2 * 420, sy = 16 + 260;
          g.fillStyle = S.color('ground'); g.fillRect(sx, sy, 408, 230);
          g.strokeStyle = S.color('ink'); g.lineWidth = 2; g.strokeRect(sx, sy, 408, 230);
          const swatches = [S.color('ground'), S.color('ink'), ...S.colors('main'), ...S.colors('accent'), S.color('light')];
          swatches.forEach((c, idx) => {
            const w = Math.floor(380 / swatches.length);
            g.fillStyle = c; g.fillRect(sx + 14 + idx * w, sy + 20, w - 4, 90);
          });
          g.fillStyle = S.color('ink'); g.font = 'bold 20px sans-serif';
          g.fillText((S.name || S.id) + ' (' + S.id + ')', sx + 16, sy + 146);
          g.font = '14px monospace';
          g.fillText('ground=' + S.get('tone.ground') + ' key=' + S.get('tone.key') + ' surface=' + S.get('surface.kind'), sx + 16, sy + 178);
          g.fillText('bleed=' + S.get('fill.bleed') + ' glow=' + S.get('light.glow') + ' wobble=' + S.get('edge.line.wobble'), sx + 16, sy + 204);
          return grid.toDataURL('image/jpeg', 0.92);
        };
      </script></body></html>`);
    }
    const rel = u.replace(/^\/+/, '');
    for (const base of [PROJECT_DIR, resolve(SKILL_ROOT, 'template'), SKILL_ROOT]) {
      const fp = resolve(base, rel);
      if (existsSync(fp)) {
        const ext = extname(fp);
        res.writeHead(200, { 'Content-Type': ext === '.js' ? 'application/javascript' : 'application/octet-stream' });
        return res.end(readFileSync(fp));
      }
    }
    res.writeHead(404); res.end();
  });

  const port = await listenSafePort(server);
  const page = await browser.newPage();
  page.on('pageerror', e => console.error('[swatch pageerror]', e.message));
  await page.goto(`http://127.0.0.1:${port}/swatch.html?render`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.ready === true', { timeout: 25000 });
  const dataUrl = await page.evaluate((k) => window.renderGrid(k), modeKind);
  await page.close();
  server.close();
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
  return outPath;
}

const GRAMMAR_TEMPLATE = `# 视觉语法清单（由多模态模型看高清参考图直接填写，UTF-8 保存）

1. **造型语言**（写实 / 治愈日漫 / 绘本水彩 / 剪影扁平？比例特征）：
2. **线条规则**（有无描边？粗细是否有压感轻重？颜色是深墨还是同色系深色？）：
3. **光源与明暗分层**（主光源方向、高光形态、暗部是冷灰还是饱和色？）：
4. **构图与留白习惯**（主体常占比例、空气透视程度、是否有特征性元素如倒影/云带？）：
5. **人物画法边界**（适合纯代码简笔剪影，还是必须走 ComfyUI Qwen-Image 2.1 多参考图生图？）：
6. **参考图里没有什么（绝对避雷）**：（例如：没有横贯天空的硬直线、没有等宽粗黑 SVG 描边、没有纯黑纯白……）
`;

// ---------- 子命令 ----------
if (cmd === 'list') {
  const seen = new Set();
  console.log('=== mv-studio V2 可用风格库 ===');
  for (const [label, root] of [['project(frozen)', PROJECT_STYLES], ['user(~/.mv-studio)', USER_STYLES], ['builtin(readonly)', BUILTIN_STYLES]]) {
    if (!existsSync(root)) continue;
    for (const id of readdirSync(root)) {
      const sj = join(root, id, 'style.json');
      if (!existsSync(sj)) continue;
      const rawText = readFileSync(sj, 'utf8');
      const d = JSON.parse(rawText);
      const warnTag = hasMojibake(rawText) ? ' [WARN:检测到乱码!]' : '';
      const mark = seen.has(id) ? ' (shadowed)' : '';
      seen.add(id);
      const hasGrammar = existsSync(join(root, id, 'grammar.md')) ? ' +grammar' : '';
      console.log(`- ${id.padEnd(18)} [${label.padEnd(18)}] ${d.name || ''}  ground=${d.tone?.ground || '?'} surface=${d.surface?.kind || '?'}${hasGrammar}${warnTag}${mark}`);
    }
  }
} else if (cmd === 'pull') {
  const id = positional[0];
  if (!id) { console.error('用法: node tools/style_lab.mjs pull <style-id>'); process.exit(1); }
  const srcDir = [USER_STYLES, BUILTIN_STYLES].map(r => join(r, id)).find(d => existsSync(join(d, 'style.json')));
  if (!srcDir) { console.error(`风格库中找不到 "${id}"`); process.exit(1); }
  const dstDir = join(PROJECT_STYLES, id);
  mkdirSync(dstDir, { recursive: true });
  cpSync(srcDir, dstDir, { recursive: true, force: true });
  console.log(`已将风格 "${id}" 冻结复制到项目目录: ${dstDir}`);
} else if (cmd === 'import') {
  const imgPaths = positional.filter(p => existsSync(p));
  const id = args.id;
  if (!imgPaths.length || !id) {
    console.error('用法: node tools/style_lab.mjs import <ref1.jpg> [ref2.jpg...] --id=<style-id> [--variant=night] [--notes=notes.md]');
    process.exit(1);
  }
  if (args.name && hasMojibake(args.name)) {
    console.error('拒绝写入：--name 参数包含乱码，请直接编辑 UTF-8 的 style.json 或用 --notes=<utf8-file>');
    process.exit(1);
  }
  let notesText = '';
  if (args.notes) {
    notesText = readFileSync(resolve(args.notes), 'utf8');
    if (hasMojibake(notesText)) { console.error(`拒绝写入：${args.notes} 包含乱码`); process.exit(1); }
  }

  const browser = await launchEdge();
  try {
    const st = await analyzeImagesInEdge(browser, imgPaths.map(p => resolve(p)));
    const cl = st.clusters; // 已按外圈边框 4× 权重排序！
    const groundC = cl[0] || { r: 240, g: 235, b: 225, L: 0.9, a: 0, bl: 0, w: 0.5 };
    const isDark = groundC.L < 0.48;
    const inkC = [...cl].sort((a, b) => Math.abs(b.L - groundC.L) - Math.abs(a.L - groundC.L))[0] || { r: 30, g: 30, b: 40, w: 0.1 };
    const rest = cl.filter(c => c !== groundC && c !== inkC);
    const byChroma = [...rest].sort((a, b) => Math.hypot(b.a, b.bl) - Math.hypot(a.a, a.bl));
    const accentC = byChroma.slice(0, 2);
    const mainC = rest.filter(c => !accentC.includes(c)).slice(0, 3);
    if (!mainC.length) mainC.push(rest[0] || inkC);
    const lightC = [...cl].sort((a, b) => b.L - a.L)[0] || { r: 250, g: 245, b: 235 };

    const extractedBlock = {
      palette: {
        ground: { c: rgbToOklchCss(groundC.r, groundC.g, groundC.b), w: +groundC.w.toFixed(3) },
        ink: { c: rgbToOklchCss(inkC.r, inkC.g, inkC.b), w: +inkC.w.toFixed(3) },
        main: mainC.map(c => ({ c: rgbToOklchCss(c.r, c.g, c.b), w: +c.w.toFixed(3) })),
        accent: (accentC.length ? accentC : [mainC[0]]).map(c => ({ c: rgbToOklchCss(c.r, c.g, c.b), w: +c.w.toFixed(3) })),
        light: { c: rgbToOklchCss(lightC.r, lightC.g, lightC.b) },
      },
      tone: {
        ground: isDark ? 'dark' : 'light',
        key: st.key,
        contrast: st.contrast,
        satProfile: st.satProfile,
        lumaHist: st.lumaHist,
        satHist: st.satHist,
        edgeDensity: st.edgeDensity,
        grainEnergy: st.grainEnergy,
      },
      surface: { kind: isDark ? 'film' : 'paper', amount: Math.min(0.65, +(st.grainEnergy * 4.5).toFixed(2)), scale: 1.1, animated: isDark },
    };

    const destDir = join(USER_STYLES, id);
    const refDir = join(destDir, 'ref');
    mkdirSync(refDir, { recursive: true });
    mkdirSync(join(destDir, 'textures'), { recursive: true });

    const savedRefs = [];
    const prefix = args.variant ? `${args.variant}_` : '';
    st.hiResUrls.forEach((u, idx) => {
      const fn = `${prefix}${String(idx + 1).padStart(2, '0')}.jpg`;
      writeFileSync(join(refDir, fn), Buffer.from(u.slice(u.indexOf(',') + 1), 'base64'));
      savedRefs.push(`ref/${fn}`);
    });

    const sjPath = join(destDir, 'style.json');
    if (args.variant && existsSync(sjPath)) {
      const baseStyle = JSON.parse(readFileSync(sjPath, 'utf8'));
      baseStyle.variants = baseStyle.variants || {};
      baseStyle.variants[args.variant] = { ...extractedBlock, refs: savedRefs };
      writeFileSync(sjPath, JSON.stringify(baseStyle, null, 2), 'utf8');
      console.log(`已添加风格变体 "${args.variant}" 到 ${sjPath} (ground=${extractedBlock.tone.ground})`);
    } else {
      const styleObj = {
        schema: 2,
        id,
        name: args.name || id,
        source: { refs: savedRefs, learnedBy: 'style_lab-v2', date: new Date().toISOString().slice(0, 10) },
        ...extractedBlock,
        edge: { softness: Math.max(0.1, Math.min(0.9, +(1 - st.edgeDensity * 5).toFixed(2))), line: { presence: 0.55, weight: 0.45, color: 'ink', wobble: 0.35 } },
        fill: { kind: isDark ? 'gradient' : 'wash', bleed: 0.38, texture: 0.42 },
        light: { glow: isDark ? 0.72 : 0.3, bloom: isDark ? 0.35 : 0.12, direction: 'top-left' },
        depth: { atmosphere: 0.45 },
        shape: { roundness: 0.55, geometric: 0.35, density: 0.45 },
        motion: { energy: isDark ? 0.65 : 0.45, boilFps: 12, camera: 'floaty', cutRate: 'medium' },
        type: {
          display: { file: 'fonts/display.ttf', fallback: isDark ? '"Source Han Sans CN", "SimHei", sans-serif' : '"STKaiTi", "KaiTi", serif', weight: 700, tracking: 0.05 },
          lyric: { file: 'fonts/lyric.ttf', fallback: isDark ? '"Source Han Sans CN", "SimHei", sans-serif' : '"STKaiTi", "KaiTi", serif', weight: 400, tracking: 0.04 },
        },
        notes: {
          artDirection: notesText ? notesText.slice(0, 400) : '详见同目录 grammar.md（请用 UTF-8 文件直接编辑，勿经 Windows 命令行传长中文）',
          avoid: [],
          signature: '',
        },
        variants: {},
        modeHints: {},
      };
      writeFileSync(sjPath, JSON.stringify(styleObj, null, 2), 'utf8');
      const gPath = join(destDir, 'grammar.md');
      if (!existsSync(gPath)) writeFileSync(gPath, notesText || GRAMMAR_TEMPLATE, 'utf8');
      console.log(`已提取 ${imgPaths.length} 张参考图并持久化保存 V2 风格: ${sjPath}`);
      console.log(`边框加权底色判断: ground=${extractedBlock.tone.ground} key=${st.key} contrast=${st.contrast} sat=${st.satProfile}`);
      console.log(`高清参考图(>=1024px)已存入 ${refDir}；下一步请多模态模型直接写 UTF-8 文件 ${gPath}，再跑 test 验收。`);
    }
  } finally {
    await browser.close();
  }
} else if (cmd === 'swatch' || cmd === 'test') {
  const id = positional[0];
  if (!id) { console.error(`用法: node tools/style_lab.mjs ${cmd} <style-id> [--out=path.jpg]`); process.exit(1); }
  const dir = findStyleDir(id);
  if (!dir) { console.error(`找不到风格 "${id}"`); process.exit(1); }
  const outPath = resolve(args.out || join(dir, cmd === 'test' ? 'test_3shots.jpg' : 'swatch.jpg'));
  const browser = await launchEdge();
  try {
    await renderGridPage(browser, id, cmd, outPath);
    console.log(`已生成 ${cmd} 样张: ${outPath}`);
  } finally {
    await browser.close();
  }
} else if (cmd === 'compare') {
  const id = positional[0];
  if (!id) { console.error('用法: node tools/style_lab.mjs compare <style-id> [--out=compare.jpg]'); process.exit(1); }
  const dir = findStyleDir(id);
  if (!dir) { console.error(`找不到风格 "${id}"`); process.exit(1); }
  const refPath = join(dir, 'ref', '01.jpg');
  const swatchPath = join(dir, 'swatch.jpg');
  if (!existsSync(refPath)) { console.error(`该风格缺少参考图 ${refPath}`); process.exit(1); }

  const browser = await launchEdge();
  try {
    if (!existsSync(swatchPath)) await renderGridPage(browser, id, 'swatch', swatchPath);
    const a = await analyzeImagesInEdge(browser, [refPath]);
    const b = await analyzeImagesInEdge(browser, [swatchPath]);
    const l1 = (x, y) => x.reduce((s, v, i) => s + Math.abs(v - (y[i] || 0)), 0);
    let deSum = 0;
    for (const c1 of a.clusters) {
      let best = Infinity;
      for (const c2 of b.clusters) {
        const d = Math.hypot(c1.L - c2.L, c1.a - c2.a, c1.bl - c2.bl);
        if (d < best) best = d;
      }
      deSum += best * c1.w;
    }
    const metrics = {
      paletteDeltaE: +(deSum * 100).toFixed(2),
      lumaHistDiff: +l1(a.lumaHist, b.lumaHist).toFixed(3),
      satHistDiff: +l1(a.satHist, b.satHist).toFixed(3),
      keyDiff: +Math.abs(a.key - b.key).toFixed(3),
      contrastDiff: +Math.abs(a.contrast - b.contrast).toFixed(3),
      edgeDiff: +Math.abs(a.edgeDensity - b.edgeDensity).toFixed(4),
      grainDiff: +Math.abs(a.grainEnergy - b.grainEnergy).toFixed(4),
    };
    const page = await browser.newPage();
    const sideUrl = await page.evaluate(async (u1, u2, label) => {
      const load = s => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = bad; im.src = s; });
      const [i1, i2] = await Promise.all([load(u1), load(u2)]);
      const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 480;
      const g = cv.getContext('2d');
      g.fillStyle = '#181820'; g.fillRect(0, 0, 1280, 480);
      const drawFit = (im, x, y, w, h, title) => {
        const sc = Math.min(w / im.width, h / im.height);
        const dw = im.width * sc, dh = im.height * sc;
        g.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
        g.fillStyle = 'rgba(0,0,0,0.72)'; g.fillRect(x, y, 220, 28);
        g.fillStyle = '#fff'; g.font = 'bold 15px monospace'; g.fillText(title, x + 8, y + 19);
      };
      drawFit(i1, 12, 12, 620, 420, 'REF: ' + label);
      drawFit(i2, 648, 12, 620, 420, 'SWATCH: ' + label);
      return cv.toDataURL('image/jpeg', 0.9);
    }, a.hiResUrls[0], b.hiResUrls[0], id);
    await page.close();
    const compareOut = resolve(args.out || join(dir, 'compare.jpg'));
    writeFileSync(compareOut, Buffer.from(sideUrl.slice(sideUrl.indexOf(',') + 1), 'base64'));
    console.log(`=== 风格复核 compare (${id}) ===`);
    console.log(JSON.stringify(metrics, null, 2));
    console.log(`并排对比图: ${compareOut}`);
  } finally {
    await browser.close();
  }
} else {
  console.log('用法: node tools/style_lab.mjs <list | import <img>... --id=x [--variant=y] | swatch <id> | test <id> | compare <id> | pull <id>>');
}
