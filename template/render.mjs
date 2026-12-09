// render.mjs — mv-studio V3 无头渲染与硬门禁审片引擎（源码指纹校验 + BLOCK 阻断 + --override 留痕 + --evolve 时间切片）
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import puppeteer from 'puppeteer-core';
import { createStaticServer, listenSafePort } from './tools/lib/server.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = process.cwd();
const SKILL_ROOT = resolve(__dirname, '..');

function parseArgs(argv) {
  const out = {};
  for (const raw of argv) {
    if (!raw.startsWith('--')) continue;
    const eq = raw.indexOf('=');
    if (eq < 0) out[raw.slice(2)] = true;
    else out[raw.slice(2, eq)] = raw.slice(eq + 1);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const FRAMES_DIR = resolve(PROJECT_DIR, 'out/frames');

function walkFilesSorted(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const fp = join(dir, e.name);
    if (e.isDirectory()) walkFilesSorted(fp, acc);
    else acc.push(fp);
  }
  return acc;
}

function computeSourceFingerprint() {
  const h = createHash('sha1');
  const files = [
    ...walkFilesSorted(resolve(PROJECT_DIR, 'src')),
    resolve(PROJECT_DIR, 'studio.html'),
    resolve(PROJECT_DIR, 'shots.plan.json'),
    resolve(PROJECT_DIR, 'assets/gen/manifest.json'),
  ].filter(f => existsSync(f));
  for (const f of files) {
    h.update(f.slice(PROJECT_DIR.length).replace(/\\/g, '/'));
    h.update('\0');
    h.update(readFileSync(f));
    h.update('\0');
  }
  return h.digest('hex').slice(0, 16);
}

function assertAuditGate(cmdName) {
  const auditPath = resolve(PROJECT_DIR, 'out/check/audit.json');
  const curFp = computeSourceFingerprint();
  const reasons = [];
  let blocks = 0;
  let audit = null;

  if (!existsSync(auditPath)) {
    reasons.push('缺少体检报告 out/check/audit.json（必须先运行 node render.mjs --audit）');
  } else {
    try { audit = JSON.parse(readFileSync(auditPath, 'utf8')); }
    catch { reasons.push('out/check/audit.json 解析失败，请重跑 --audit'); }
  }
  if (audit) {
    if (!audit.fingerprint || audit.fingerprint !== curFp) {
      reasons.push(`源码/分镜/素材在最近一次 --audit 后发生了修改（audit=${audit.fingerprint || 'none'} vs cur=${curFp}），必须重跑 --audit`);
    }
    blocks = Number(audit.summary?.blocks ?? 0);
    if (blocks > 0) {
      const blockedShots = (audit.shots || []).filter(s => (s.blockCount || 0) > 0).map(s => `${s.id}: ${s.issues.filter(x => x.startsWith('[BLOCK]')).join(', ')}`);
      reasons.push(`存在 ${blocks} 项 BLOCK 级问题未修复:\n  - ${blockedShots.join('\n  - ')}`);
    }
  }

  if (!reasons.length) return;

  if (typeof args.override === 'string' && args.override.trim().length >= 4) {
    const logPath = resolve(PROJECT_DIR, 'out/check/overrides.log');
    mkdirSync(dirname(logPath), { recursive: true });
    const entry = {
      time: new Date().toISOString(),
      command: cmdName,
      reason: args.override.trim(),
      fingerprint: curFp,
      blocks,
      bypassed: reasons,
    };
    appendFileSync(logPath, JSON.stringify(entry) + '\n', 'utf8');
    console.warn(`\n[OVERRIDE] 已记录豁免至 out/check/overrides.log（交付报告必须原样列出！）\n理由: ${entry.reason}\n`);
    return;
  }

  throw new Error(
    `V3 门禁阻断 --${cmdName} 渲染！\n${reasons.map(r => '  * ' + r).join('\n')}\n` +
    `请先修复全部 BLOCK 问题并重跑 node render.mjs --audit。\n` +
    `（仅在用户明确批准时，才可使用 --override="用户批准理由" 留痕放行）`
  );
}

if (args.clean) {
  const target = String(args.clean);
  if (target === 'check') {
    rmSync(resolve(PROJECT_DIR, 'out/check'), { recursive: true, force: true });
    console.log('cleaned out/check');
  } else if (target === 'frames') {
    rmSync(FRAMES_DIR, { recursive: true, force: true });
    console.log('cleaned out/frames');
  } else if (target.startsWith('frames:')) {
    const [a, b] = target.slice(7).split('-').map(Number);
    let count = 0;
    if (existsSync(FRAMES_DIR)) {
      for (const f of readdirSync(FRAMES_DIR)) {
        const m = f.match(/^f(\d+)\.jpg$/);
        if (m) {
          const idx = Number(m[1]);
          if (idx >= a && idx <= b) { rmSync(join(FRAMES_DIR, f), { force: true }); count++; }
        }
      }
    }
    console.log(`cleaned ${count} frames in range [${a}, ${b}]`);
  } else {
    console.error('unknown --clean target (use frames | frames:a-b | check)');
    process.exit(1);
  }
  process.exit(0);
}

const runCmd = (cmd, cmdArgs) => new Promise((ok, bad) => {
  const p = spawn(cmd, cmdArgs, { stdio: 'inherit' });
  p.on('error', e => bad(new Error(`${cmd} 启动失败: ${e.message}`)));
  p.on('close', c => (c === 0 ? ok() : bad(new Error(`${cmd} exited with code ${c}`))));
});

if (args.encode) {
  const out = args.out || 'out/video.mp4';
  mkdirSync(dirname(resolve(PROJECT_DIR, out)), { recursive: true });
  const fps = Number(args.fps || 24);
  const files = existsSync(FRAMES_DIR) ? readdirSync(FRAMES_DIR).filter(f => /^f\d+\.jpg$/.test(f)) : [];
  if (!files.length) { console.error('out/frames 中没有可编码的帧，请先运行 --frames'); process.exit(1); }
  const audio = args.audio || '';
  console.log(`encoding ${files.length} frames @ ${fps}fps -> ${out}${audio ? ' + ' + audio : ''}`);
  await runCmd('ffmpeg', [
    '-y', '-loglevel', 'error', '-stats',
    '-framerate', String(fps), '-i', `${FRAMES_DIR}/f%05d.jpg`,
    ...(audio ? ['-i', audio, '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '192k', '-shortest'] : []),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    resolve(PROJECT_DIR, out),
  ]);
  console.log('wrote ' + out);
  process.exit(0);
}

function playwrightChromes() {
  const dir = join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(n => /^chromium-\d+$/.test(n))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .map(n => join(dir, n, process.platform === 'win32' ? 'chrome-win/chrome.exe' : 'chrome-linux64/chrome'));
}

const BROWSER_CANDIDATES = [
  args.chrome,
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  ...playwrightChromes(),
];
const BROWSER_PATH = BROWSER_CANDIDATES.find(p => p && existsSync(p));
if (!BROWSER_PATH && !args.serve) {
  console.error('未找到可用 Chromium/Edge，请传 --chrome=<path> 或设置 CHROME_PATH');
  process.exit(1);
}

// 安全随机端口 HTTP 静态服务（绝不命中 Chromium 禁用端口 6566 等）
const server = createStaticServer({ projectDir: PROJECT_DIR, skillRoot: SKILL_ROOT });
const PORT = await listenSafePort(server, Number(args.port || 0));
const BASE_URL = `http://127.0.0.1:${PORT}`;

if (args.serve) {
  console.log(`mv-studio preview server running at ${BASE_URL}/studio.html`);
  console.log('按 Ctrl+C 停止服务。');
  if (BROWSER_PATH && !args['no-open']) {
    spawn(BROWSER_PATH, [`${BASE_URL}/studio.html`], { detached: true, stdio: 'ignore' }).unref();
  }
  await new Promise(() => {});
}

function hintForError(msg) {
  if (/Cannot redefine property:\s*(\w+)/i.test(msg)) {
    const sym = msg.match(/Cannot redefine property:\s*(\w+)/i)[1];
    return `修复提示：你在顶层定义了与 p5 全局同名的 "${sym}"，请放进 IIFE (() => { ... })() 或改名。`;
  }
  if (/OffscreenCanvas|NaN/i.test(msg)) return '修复提示：几何点列或变换传入了 NaN/Infinity（检查除零或 Math.acos 越界）。';
  if (/brush 层必须连续/.test(msg)) return '修复提示：同一镜头内所有 surface:"brush" 层必须放在 layers 数组最前面，2d 层放在后面。';
  return '';
}

const gpuArgs = args['soft-gl']
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  : process.platform === 'win32'
    ? ['--use-angle=d3d11']
    : process.platform === 'darwin'
      ? ['--use-angle=metal']
      : ['--use-gl=angle'];

let browser;
try {
  browser = await puppeteer.launch({
    executablePath: BROWSER_PATH,
    headless: true,
    protocolTimeout: 0,
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      '--ignore-gpu-blocklist',
      ...gpuArgs,
      '--enable-gpu-rasterization',
      '--window-size=1920,1080',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
    ],
  });
} catch (err) {
  server.close();
  console.error('\n[mv-studio 浏览器启动失败]', err?.message || err);
  if (/userDataDir|already running|incorrect|EPERM/i.test(String(err?.message || ''))) {
    console.error('提示（Windows 沙箱）：拉起无头 Edge 的 render.mjs 命令需要在沙箱外运行（BypassSandbox: true）。');
  }
  process.exit(1);
}

async function openPage(tag = '') {
  const page = await browser.newPage();
  let fatalError = null;
  const fail = (reason) => { if (!fatalError) fatalError = new Error(reason); };

  page.on('pageerror', e => {
    const hint = hintForError(e.message || '');
    fail(`[pageerror${tag}] ${e.stack || e.message}${hint ? '\n' + hint : ''}`);
  });
  page.on('response', res => {
    const u = res.url();
    if (res.status() >= 400 && (u.endsWith('.js') || u.endsWith('.mjs'))) {
      fail(`[load error${tag}] 脚本加载失败 HTTP ${res.status()}: ${u}`);
    }
  });
  page.on('console', m => {
    if (m.type() === 'error') {
      const txt = m.text();
      if (!txt.includes('WebGL: INVALID_OPERATION')) console.error(`[console error${tag}]`, txt);
    }
  });

  const url = `${BASE_URL}/studio.html?render${args.loop ? '&loop=' + encodeURIComponent(args.loop) : ''}`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (fatalError) throw fatalError;
    if (await page.evaluate(() => window.ready === true)) break;
    await new Promise(r => setTimeout(r, 80));
  }
  if (fatalError) throw fatalError;
  if (!(await page.evaluate(() => window.ready === true))) throw new Error('页面初始化超时（30s 内 window.ready 未就绪）');

  page.__checkFatal = () => { if (fatalError) throw fatalError; };
  return page;
}

const frameOf = async (page, t, type = 'image/jpeg', q = 0.92, opts = {}) => {
  page.__checkFatal();
  const dataUrl = await page.evaluate((t, type, q, opts) => window.renderAt(t, type, q, opts), t, type, q, opts);
  page.__checkFatal();
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
};

try {
  if (args.audit) {
    const page = await openPage();
    const planPath = resolve(PROJECT_DIR, 'shots.plan.json');
    let planObj = null;
    if (existsSync(planPath)) {
      try { planObj = JSON.parse(readFileSync(planPath, 'utf8')); } catch (_) {}
    }
    const report = await page.evaluate((p) => window.auditTimeline(p), planObj);
    page.__checkFatal();
    report.fingerprint = computeSourceFingerprint();
    report.auditedAt = new Date().toISOString();
    const outPath = resolve(PROJECT_DIR, typeof args.audit === 'string' ? args.audit : (args.out || 'out/check/audit.json'));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');

    const th = report.thresholds || {};
    console.log(`\n=== mv-studio V3 L2 体检表 (${report.meta.size} @ ${report.meta.fps}fps, dur=${report.meta.duration}s, bpm=${report.meta.bpm}, assets=${report.meta.assets}, fp=${report.fingerprint}) ===`);
    console.log(`阈值参考: motnL>=${th.motnLocalMin} | nov>=${th.noveltyMin} | dur<=${th.maxShotDur}s(硬${th.hardShotDur}s) | frzn<=${th.maxFrozenSec}s`);
    console.log('shot                 t0-t1      dur   motnG   motnL   nov    actFps frzn  issues');
    for (const s of report.shots) {
      const range = `${s.t0.toFixed(1)}-${s.t1.toFixed(1)}s`.padEnd(10);
      const mlFlag = (s.motnLocal < (th.motnLocalMin || 0.0085)) ? '!' : ' ';
      const novFlag = (s.novelty < (th.noveltyMin || 0.036)) ? '!' : ' ';
      const iss = s.issues.length ? s.issues.join('; ') : 'OK';
      console.log(
        `${s.id.padEnd(20)} ${range} ${s.dur.toFixed(1).padStart(4)}s ${s.motnGlobal.toFixed(4)}  ${s.motnLocal.toFixed(4)}${mlFlag} ${s.novelty.toFixed(3)}${novFlag} ${String(s.actorFps.toFixed(1)).padStart(5)}  ${String(s.frozenSec.toFixed(1)).padStart(4)}s ${iss}`
      );
      if (s.tags.length) console.log(`                     tags: ${s.tags.join(' | ')}`);
    }
    if (report.transitions?.list?.length) {
      console.log('\n--- 转场汇总 ---');
      console.log(report.transitions.list.map(t => `${t.from}:${t.type}(${t.dur}s)`).join(' | '));
      for (const w of report.transitions.warnings) console.log('[WARN]', w);
    }
    if (args.ascii !== 'false') {
      console.log('\n--- 中帧 32x18 ASCII 构图缩略图 ---');
      for (const s of report.shots) {
        console.log(`[${s.id} @ ${((s.t0 + s.t1) / 2).toFixed(2)}s]\n${s.ascii}`);
      }
    }
    console.log(`\n已写入详细报告: ${outPath}`);
    const blocks = report.summary?.blocks || 0;
    const warns = report.summary?.warns || 0;
    if (blocks > 0) {
      console.error(`\n[AUDIT BLOCKED] 发现 ${blocks} 项 BLOCK 级问题，${warns} 项 WARN。--frames / --clip 将拒绝渲染，请修复后重跑 --audit！`);
      process.exitCode = 1;
    } else {
      console.log(`\n[AUDIT PASSED] 0 项 BLOCK，${warns} 项 WARN，允许进入 --frames / --clip 渲染。`);
    }
  } else if (args.evolve) {
    const page = await openPage();
    const ids = (args.evolve === true || args.evolve === 'all') ? null : String(args.evolve).split(',').map(s => s.trim()).filter(Boolean);
    const cellW = Number(args.w || 240);
    const url = await page.evaluate((shotIds, cw) => window.renderEvolve(shotIds, cw), ids, cellW);
    page.__checkFatal();
    const out = resolve(PROJECT_DIR, args.out || 'out/check/evolve.jpg');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    console.log(`wrote V3 evolve strip (6帧演进 + 局部差异热图 + 中线时间切片) -> ${out}`);
  } else if (args.look) {
    const page = await openPage();
    const meta = await page.evaluate(() => ({ fps: FPS, dur: DUR }));
    const spec = String(args.look);
    let ts;
    if (spec.includes(':')) {
      const [a, b] = spec.split(':').map(Number);
      ts = [];
      for (let i = Math.round(a * meta.fps); i <= Math.round(b * meta.fps); i++) ts.push(i / meta.fps);
    } else {
      ts = spec.split(',').map(Number);
    }
    const cols = Number(args.cols || (spec.includes(':') ? 6 : Math.min(3, ts.length)));
    const cellW = Number(args.w || Math.min(540, Math.floor(1600 / cols)));
    const crop = args.crop ? String(args.crop).split(',').map(Number) : null;
    const guides = !!args.guides;
    const { url, ms } = await page.evaluate((ts, cols, cellW, crop, guides) => window.renderLook(ts, cols, cellW, crop, guides), ts, cols, cellW, crop, guides);
    page.__checkFatal();
    const out = resolve(PROJECT_DIR, args.out || 'out/check/look.jpg');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    console.log(`${out}  (${ts.length} frames, ${cols} cols)  ms/frame: ${ms.join(' ')}`);
  } else if (args.preview) {
    const page = await openPage();
    const info = await page.evaluate(() => ({ dur: DUR, audio: PROJECT.audio || '', w: W, h: H }));
    const [a, b] = typeof args.preview === 'string' ? args.preview.split(':').map(Number) : [0, info.dur];
    const pFps = Number(args.fps || 12);
    const audio = args.audio || info.audio;
    const out = resolve(PROJECT_DIR, args.out || 'out/check/preview.mp4');
    mkdirSync(dirname(out), { recursive: true });
    const scaleFilter = info.w >= info.h ? 'scale=640:-2' : 'scale=-2:640';
    const ff = spawn('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', String(pFps), '-c:v', 'mjpeg', '-i', '-',
      ...(audio && existsSync(resolve(PROJECT_DIR, audio)) ? ['-ss', String(a), '-t', String(b - a), '-i', resolve(PROJECT_DIR, audio), '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '128k', '-shortest'] : []),
      '-vf', scaleFilter, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      out,
    ], { stdio: ['pipe', 'inherit', 'inherit'] });

    const n = Math.max(1, Math.round((b - a) * pFps));
    const t0 = Date.now();
    for (let i = 0; i < n; i++) {
      const buf = await frameOf(page, a + i / pFps, 'image/jpeg', 0.82);
      if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    }
    ff.stdin.end();
    await new Promise((ok, bad) => ff.on('close', c => (c === 0 ? ok() : bad(new Error('ffmpeg preview failed')))));
    console.log(`wrote preview ${out} (${n} frames @ ${pFps}fps, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } else if (args.clip) {
    assertAuditGate('clip');
    const page = await openPage();
    const info = await page.evaluate(() => ({ dur: DUR, fps: FPS, audio: PROJECT.audio || '' }));
    const [a, b] = args.range ? String(args.range).split(':').map(Number)
      : typeof args.clip === 'string' ? args.clip.split(':').map(Number)
      : [0, info.dur];
    const fps = Number(args.fps || info.fps);
    const audio = args.audio || info.audio;
    const out = resolve(PROJECT_DIR, args.out || 'out/video.mp4');
    mkdirSync(dirname(out), { recursive: true });
    const ff = spawn('ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
      ...(audio && existsSync(resolve(PROJECT_DIR, audio)) ? ['-ss', String(a), '-t', String(b - a), '-i', resolve(PROJECT_DIR, audio), '-map', '0:v', '-map', '1:a', '-c:a', 'aac', '-b:a', '192k', '-shortest'] : []),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      out,
    ], { stdio: ['pipe', 'inherit', 'inherit'] });

    const n = Math.max(1, Math.round((b - a) * fps));
    const start = Date.now();
    for (let i = 0; i < n; i++) {
      const buf = await frameOf(page, a + i / fps, 'image/jpeg', 0.93);
      if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
      if (i % fps === 0 || i === n - 1) console.log(`frame ${i + 1}/${n}  ${((Date.now() - start) / (i + 1)).toFixed(0)} ms/frame`);
    }
    ff.stdin.end();
    await new Promise((ok, bad) => ff.on('close', c => (c === 0 ? ok() : bad(new Error('ffmpeg clip failed')))));
    console.log(`wrote ${out}`);
  } else if (args.frames) {
    assertAuditGate('frames');
    const probe = await openPage();
    const info = await probe.evaluate(() => ({ dur: DUR, fps: FPS }));
    await probe.close();
    const fps = Number(args.fps || info.fps);
    const [a, b] = args.range ? String(args.range).split(':').map(Number) : [0, info.dur];
    const workers = Number(args.workers || 4);
    mkdirSync(FRAMES_DIR, { recursive: true });
    const first = Math.round(a * fps), last = Math.min(Math.ceil(info.dur * fps) - 1, Math.round(b * fps) - 1);
    const todo = [];
    for (let i = first; i <= last; i++) {
      const fp = join(FRAMES_DIR, `f${String(i).padStart(5, '0')}.jpg`);
      if (!existsSync(fp) || statSync(fp).size < 1000) todo.push(i);
    }
    console.log(`${todo.length} frames to render (${last - first + 1 - todo.length} already done), ${workers} workers @ ${fps}fps`);
    let next = 0, done = 0;
    const start = Date.now();
    await Promise.all(Array.from({ length: workers }, async (_, w) => {
      const page = await openPage('#' + w);
      while (next < todo.length) {
        const i = todo[next++];
        const fp = join(FRAMES_DIR, `f${String(i).padStart(5, '0')}.jpg`);
        const buf = await frameOf(page, i / fps, 'image/jpeg', 0.94);
        writeFileSync(fp + '.tmp', buf);
        renameSync(fp + '.tmp', fp);
        if (++done % fps === 0 || done === todo.length) {
          const el = (Date.now() - start) / 1000;
          console.log(`frame ${done}/${todo.length}  ${((el / done) * 1000).toFixed(0)} ms/frame effective  eta ${(((todo.length - done) * el) / done / 60).toFixed(1)} min`);
        }
      }
      await page.close();
    }));
  } else {
    console.log('未指定操作。常用命令：--audit | --evolve=all | --look=0,2,4 | --preview | --clip | --frames | --encode | --serve | --clean=frames');
  }
} catch (err) {
  console.error('\n[mv-studio render FAIL]\n' + (err?.message || err));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
