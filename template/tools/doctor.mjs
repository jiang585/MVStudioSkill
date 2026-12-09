// tools/doctor.mjs — L0 环境、沙箱能力与 ComfyUI 实测自检
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import puppeteer from 'puppeteer-core';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = process.cwd();
const SKILL_ROOT = resolve(__dirname, '../..');
const MV_HOME = process.env.MV_STUDIO_HOME || join(homedir(), '.mv-studio');
const COMFY_URL = process.env.COMFY_URL || 'http://127.0.0.1:8188';

let fatal = 0;
const ok = (k, v) => console.log(`[OK]   ${k.padEnd(20)} ${v}`);
const warn = (k, v) => console.log(`[WARN] ${k.padEnd(20)} ${v}`);
const fail = (k, v) => { fatal++; console.log(`[FAIL] ${k.padEnd(20)} ${v}`); };

console.log('=== mv-studio V2 L0 环境与沙箱能力自检 ===');

// 1. Node
const major = Number(process.versions.node.split('.')[0]);
if (major >= 18) ok('node', process.version); else fail('node', `${process.version} (需要 >= 18)`);

// 2. FFmpeg
const ff = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
if (ff.status === 0) ok('ffmpeg', (ff.stdout.split(/\r?\n/)[0] || 'ok').trim());
else fail('ffmpeg', '未找到 ffmpeg，请安装并加入 PATH');

// 3. Browser
const browsers = [
  process.env.CHROME_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const foundBrowser = browsers.find(p => existsSync(p));
if (foundBrowser) ok('browser', foundBrowser);
else fail('browser', '未检测到 Edge/Chrome，请设置 CHROME_PATH');

// 4. Vendored libs
for (const vf of ['p5.min.js', 'p5.brush.js', 'rough.js', 'opentype.min.js']) {
  const p1 = resolve(PROJECT_DIR, 'vendor', vf);
  const p2 = resolve(SKILL_ROOT, 'vendor', vf);
  if (existsSync(p1)) ok(`vendor/${vf}`, p1);
  else if (existsSync(p2)) ok(`vendor/${vf}`, p2 + ' (via skill root)');
  else fail(`vendor/${vf}`, '缺失！请通过 scripts/init.mjs 重新初始化项目');
}

// 5. Local Chinese TTF/OTF fonts
const fontCandidates = [
  join(MV_HOME, 'fonts/LXGWWenKai-Regular.ttf'),
  'C:/Windows/Fonts/NotoSerifSC-VF.ttf',
  'C:/Windows/Fonts/SourceHanSansCN-Regular.otf',
  'C:/Windows/Fonts/NotoSansSC-VF.ttf',
  'C:/Windows/Fonts/STKAITI.TTF',
  'C:/Windows/Fonts/simkai.ttf',
];
const validFonts = fontCandidates.filter(p => existsSync(p) && ['.ttf', '.otf'].includes(extname(p).toLowerCase()));
if (validFonts.length) ok('fonts (ttf/otf)', validFonts.slice(0, 3).join(' | '));
else warn('fonts (ttf/otf)', '未找到常见中文字体 .ttf/.otf，建议放入 ~/.mv-studio/fonts/');

// 6. 实测能否写入 ~/.mv-studio（沙箱检测 1）
try {
  mkdirSync(join(MV_HOME, 'styles'), { recursive: true });
  const probe = join(MV_HOME, '.doctor_write_probe');
  writeFileSync(probe, 'ok');
  rmSync(probe, { force: true });
  const cnt = readdirSync(join(MV_HOME, 'styles')).length;
  ok('home writable', `${MV_HOME} (styles=${cnt})`);
} catch (e) {
  warn('home writable', `无法写入 ${MV_HOME} (${e.code || e.message}) -> 涉及风格库读写命令需在沙箱外运行`);
}

// 7. 实测能否启动无头 Edge（沙箱检测 2）
if (foundBrowser && !process.argv.includes('--skip-browser-probe')) {
  try {
    const b = await puppeteer.launch({
      executablePath: foundBrowser,
      headless: true,
      args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--window-size=320,180'],
    });
    await b.close();
    ok('headless browser', '可正常拉起无头浏览器');
  } catch (e) {
    warn('headless browser', `当前环境无法启动无头 Edge (${String(e.message).split(/\r?\n/)[0]}) -> render.mjs / style_lab.mjs 需在沙箱外运行`);
  }
}

// 8. 实测 ComfyUI 8188 端口与抠图节点（沙箱检测 3 + 混合模式探测）
try {
  const res = await fetch(`${COMFY_URL}/system_stats`, { signal: AbortSignal.timeout(1500) });
  if (res.ok) {
    let matteInfo = '未检测到 BiRefNet（将使用纯色底抠像兜底）';
    try {
      const oi = await fetch(`${COMFY_URL}/object_info`, { signal: AbortSignal.timeout(2500) });
      if (oi.ok) {
        const info = await oi.json();
        const bi = Object.keys(info).filter(k => /birefnet/i.test(k));
        if (bi.length) matteInfo = `BiRefNet 就绪 (${bi.slice(0, 3).join(', ')})`;
      }
    } catch (_) {}
    ok('comfyui (8188)', `在线 · ${matteInfo}`);
  } else {
    warn('comfyui (8188)', `HTTP ${res.status}（混合模式将按需启动或降级为纯代码模式）`);
  }
} catch (_) {
  const hasLocalComfy = existsSync('E:/ComfyUI/start_comfy.py');
  warn('comfyui (8188)', hasLocalComfy
    ? '当前未启动（检测到 E:\\ComfyUI，可用 node tools/comfy_asset.mjs doctor 在沙箱外按需启动；不启动时自动降级纯代码模式）'
    : '未连接（纯代码模式不受影响；混合模式需在沙箱外运行并启动 ComfyUI）');
}

// 9. Skill 安装目录
for (const root of [join(homedir(), '.agents', 'skills', 'mv-studio'), join(homedir(), '.claude', 'skills', 'mv-studio')]) {
  if (existsSync(root)) ok('skill install', root);
  else warn('skill install', `${root} 未安装（可用 node scripts/init.mjs --install 同步）`);
}

console.log(fatal ? `\n检查未通过：${fatal} 项必须修复。` : '\n环境自检完成。');
process.exit(fatal ? 1 : 0);
