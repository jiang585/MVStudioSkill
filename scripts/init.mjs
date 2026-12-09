// scripts/init.mjs — 跨平台纯 Node 脚手架、多 Agent 安装器与跨项目去重历史记录器
// 用法（单条命令，PowerShell 5.1 / cmd / bash 通用）：
//   node scripts/init.mjs <target-dir> [--style=warm-paper] [--size=1920x1080] [--fps=24] [--assets=code|hybrid] [--keep-demo] [--no-install-deps]
//   node scripts/init.mjs --install
//   node scripts/init.mjs --history
//   node scripts/init.mjs --record-history --concept="..." --motif="..." --modes="..." --opening="..." --transition="..." --style="..."
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

process.on('uncaughtException', (err) => {
  console.error('\n[init.mjs uncaughtException]', err?.stack || err);
  process.exit(1);
});
process.on('unhandledRejection', (err) => {
  console.error('\n[init.mjs unhandledRejection]', err?.stack || err);
  process.exit(1);
});

const __dirname = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = resolve(__dirname, '..');
const TEMPLATE_DIR = resolve(SKILL_ROOT, 'template');
const VENDOR_DIR = resolve(SKILL_ROOT, 'vendor');
const BUILTIN_STYLES = resolve(SKILL_ROOT, 'styles');

function resolveUserHome() {
  const preferred = process.env.MV_STUDIO_HOME || join(homedir(), '.mv-studio');
  try {
    mkdirSync(join(preferred, 'styles'), { recursive: true });
    return preferred;
  } catch (_) {
    const fb = resolve(process.cwd(), '.mv-studio');
    mkdirSync(join(fb, 'styles'), { recursive: true });
    return fb;
  }
}

// 按相对路径第一段过滤，避免误伤 outro.js / outline.js / output_*.js
function makeTopDirFilter(baseDir, excludedTopDirs) {
  const excluded = new Set(excludedTopDirs);
  return (src) => {
    const rel = relative(baseDir, src);
    if (!rel) return true;
    const firstSeg = rel.split(sep)[0];
    return !excluded.has(firstSeg);
  };
}

function safeCopy(src, dst, filter) {
  try {
    if (filter && !filter(src)) return;
    const st = statSync(src);
    if (st.isDirectory()) {
      mkdirSync(dst, { recursive: true });
      for (const name of readdirSync(src)) {
        safeCopy(join(src, name), join(dst, name), filter);
      }
    } else {
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(src, dst);
    }
  } catch (err) {
    throw new Error(`复制失败: ${src} -> ${dst} (${err.code || 'ERR'}: ${err.message})`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const positional = argv.filter(a => !a.startsWith('--'));
  const args = Object.fromEntries(argv.filter(a => a.startsWith('--')).map(a => {
    const eq = a.indexOf('=');
    return eq < 0 ? [a.slice(2), true] : [a.slice(2, eq), a.slice(eq + 1)];
  }));

  // 1. 查看 / 写入跨项目去重历史
  if (args.history || args['record-history']) {
    const home = resolveUserHome();
    const histPath = join(home, 'history.jsonl');
    if (args['record-history']) {
      const rec = {
        date: new Date().toISOString().slice(0, 10),
        concept: args.concept || '',
        motif: args.motif || '',
        modes: args.modes || '',
        opening: args.opening || '',
        mainTransition: args.transition || '',
        style: args.style || '',
      };
      appendFileSync(histPath, JSON.stringify(rec) + '\n', 'utf8');
      console.log(`已记录到跨项目去重日志: ${histPath}`);
    } else if (!existsSync(histPath)) {
      console.log('尚无历史 MV 记录（首次创作）。');
    } else {
      const lines = readFileSync(histPath, 'utf8').trim().split(/\r?\n/).filter(Boolean).slice(-5);
      console.log(`=== 最近 ${lines.length} 支 MV（新项目请避开重复母题/开场/主转场） ===`);
      lines.forEach((l, i) => console.log(`${i + 1}. ${l}`));
    }
    return;
  }

  // 2. 同步安装 Skill 到本机各 Agent 目录
  if (args.install) {
    const targets = [
      join(homedir(), '.agents', 'skills', 'mv-studio'),
      join(homedir(), '.claude', 'skills', 'mv-studio'),
    ];
    const filter = (src) => {
      const rel = relative(SKILL_ROOT, src);
      if (!rel) return true;
      const segs = rel.split(sep);
      if (['.git', 'doc', '.mv-studio', 'node_modules', 'out'].includes(segs[0])) return false;
      if (segs[0] === 'template' && ['node_modules', 'out'].includes(segs[1])) return false;
      return true;
    };
    // V3 防覆盖保护：若安装目录存在比源码库更新且内容不同的文件，默认拒绝盲目覆盖，防止源码分叉丢改动！
    function findNewerInDst(srcDir, dstDir, acc = []) {
      if (!existsSync(dstDir)) return acc;
      for (const name of readdirSync(srcDir)) {
        const sp = join(srcDir, name);
        if (filter && !filter(sp)) continue;
        const dp = join(dstDir, name);
        if (!existsSync(dp)) continue;
        const sst = statSync(sp), dstSt = statSync(dp);
        if (sst.isDirectory() && dstSt.isDirectory()) findNewerInDst(sp, dp, acc);
        else if (!sst.isDirectory() && !dstSt.isDirectory()) {
          if (dstSt.mtimeMs > sst.mtimeMs + 2000 && !readFileSync(sp).equals(readFileSync(dp))) {
            acc.push(relative(SKILL_ROOT, sp));
          }
        }
      }
      return acc;
    }

    let failed = 0;
    for (const dst of targets) {
      try {
        if (!args.force) {
          const newer = findNewerInDst(SKILL_ROOT, dst);
          if (newer.length) {
            throw new Error(`安装目录存在 ${newer.length} 个比源码库更新的文件，拒绝盲目覆盖: ${newer.join(', ')}（请先合并回源码库，或加 --force 强制覆盖）`);
          }
        }
        mkdirSync(dst, { recursive: true });
        safeCopy(SKILL_ROOT, dst, filter);
        console.log(`[OK] 已同步安装 skill -> ${dst}`);
      } catch (e) {
        failed++;
        console.warn(`[WARN] 安装到 ${dst} 失败: ${e.message}`);
        if (/EPERM|EACCES/i.test(e.message)) {
          console.warn('       提示：写入用户家目录需在沙箱外运行。');
        }
      }
    }
    if (failed === targets.length) process.exit(1);
    return;
  }

  // 3. 初始化新 MV 项目
  const targetArg = positional[0];
  if (!targetArg) {
    console.error('用法: node scripts/init.mjs <target-dir> [--style=warm-paper] [--size=1920x1080] [--fps=24] [--assets=code|hybrid] [--keep-demo]');
    console.error('      node scripts/init.mjs --install | --history');
    process.exit(1);
  }

  const targetDir = resolve(targetArg);
  if (existsSync(join(targetDir, 'studio.html'))) {
    throw new Error(`目标目录已存在 studio.html，拒绝覆盖: ${targetDir}`);
  }

  const styleId = String(args.style || 'warm-paper');
  const size = String(args.size || '1920x1080');
  const fps = Number(args.fps || 24);
  const assetsMode = String(args.assets || 'code');
  const keepDemo = !!args['keep-demo'];

  console.log(`[1/5] 创建目标目录: ${targetDir}`);
  mkdirSync(targetDir, { recursive: true });

  console.log('[2/5] 复制 template 与锁定版本 vendor...');
  safeCopy(TEMPLATE_DIR, targetDir, makeTopDirFilter(TEMPLATE_DIR, ['node_modules', 'out']));
  safeCopy(VENDOR_DIR, join(targetDir, 'vendor'));
  for (const d of ['assets', 'assets/gen', 'fonts', 'out/check', 'styles']) {
    mkdirSync(join(targetDir, d), { recursive: true });
  }

  console.log(`[3/5] 冻结复制风格 (${styleId})...`);
  const userHome = resolveUserHome();
  const stylesToFreeze = keepDemo ? new Set(['warm-paper', 'dark-neon', 'ink-wash', styleId]) : new Set([styleId]);
  for (const sid of stylesToFreeze) {
    const srcDir = [join(userHome, 'styles', sid), join(BUILTIN_STYLES, sid)].find(d => existsSync(join(d, 'style.json')));
    if (srcDir) safeCopy(srcDir, join(targetDir, 'styles', sid));
    else console.warn(`[WARN] 未找到风格 "${sid}"，跳过冻结复制（稍后可 style_lab pull）。`);
  }

  console.log('[4/5] 写入 src/config.js 与 studio.html...');
  const cfgPath = join(targetDir, 'src', 'config.js');
  let cfgText = readFileSync(cfgPath, 'utf8');
  cfgText = cfgText
    .replace(/size:\s*'[^']*'/, `size: '${size}'`)
    .replace(/fps:\s*\d+/, `fps: ${fps}`)
    .replace(/style:\s*'[^']*'/, `style: '${styleId}'`)
    .replace(/assets:\s*'[^']*'/, `assets: '${assetsMode}'`);
  writeFileSync(cfgPath, cfgText, 'utf8');

  if (!keepDemo) {
    const studioPath = join(targetDir, 'studio.html');
    const html = readFileSync(studioPath, 'utf8')
      .replace('<script src="/src/scenes/demo.js"></script>', '<!-- <script src="/src/scenes/demo.js"></script> (仅示范，请替换为你的场景文件) -->');
    writeFileSync(studioPath, html, 'utf8');
  }

  // V4：自动写入 Gate 1 机器可读分镜模板 shots.plan.json（含 framing / groundY / support / 素材载体转场）
  const shotsPlanPath = join(targetDir, 'shots.plan.json');
  if (!existsSync(shotsPlanPath)) {
    writeFileSync(shotsPlanPath, JSON.stringify({
      visual: 'painted',
      tier: '',
      tierApprovedNote: '',
      chapters: [],
      shots: [
        {
          id: 's01_example',
          at: 0,
          dur: 6.0,
          framing: 'medium',
          bg: { asset: 'bg_s01_lane', groundY: 0.80, prompt: '黄昏小巷空景，画面下部是清晰的青石板地面，无人物' },
          fg: ['fg_s01_branch'],
          actors: [{ id: 'hero', char: 'hero', action: 'lib:turn_head', angle: 'side', frames: 5, mode: 'once+idle', support: 'ground' }],
          events: [{ t: 0.8, what: '角色抬头' }, { t: 2.6, what: '风吹动前景枝叶' }, { t: 4.8, what: '发梢与衣角微风尾段循环' }],
          out: { type: 'occlude', carrier: 'asset:fg_ginkgo_sweep', motion: 'sweep', dur: 0.8 },
        },
        {
          id: 's02_example_empty',
          at: 6,
          dur: 5.0,
          framing: 'empty',
          bg: { assets: ['bg_s02_lane_dusk', 'bg_s02_lane_night'], spread: true, groundY: 0.80, prompt: '同一条小巷的空景，无人物' },
          events: [{ t: 0.6, what: '银杏叶贴地滑过' }, { t: 2.4, what: '巷口窗灯由近及远亮起' }, { t: 4.2, what: '夜色从窗灯处洇开' }],
          out: { type: 'cut' },
        },
      ],
    }, null, 2), 'utf8');
  }

  if (!args['no-install-deps']) {
    const existingNm = join(TEMPLATE_DIR, 'node_modules');
    if (existsSync(existingNm) && args['copy-deps']) {
      console.log('[5/5] 复用 template/node_modules...');
      safeCopy(existingNm, join(targetDir, 'node_modules'));
    } else {
      console.log('[5/5] 安装 Node 工具依赖 (puppeteer-core / acorn / fft.js / subset-font / culori)...');
      // Node >= 18.20.2 在 Windows 上 spawn npm.cmd 必须加 shell: true，否则报 EINVAL
      const r = spawnSync('npm', ['install', '--no-audit', '--no-fund'], {
        cwd: targetDir,
        stdio: 'inherit',
        shell: process.platform === 'win32',
      });
      if (r.error) {
        console.warn(`[WARN] npm 启动失败 (${r.error.code || r.error.message})，请进入项目目录手动执行 npm install`);
      } else if (r.status !== 0) {
        console.warn(`[WARN] npm install 返回退出码 ${r.status}（沙箱内无外网时属正常，请在沙箱外运行 npm install）`);
      }
    }
  } else {
    console.log('[5/5] 已按 --no-install-deps 跳过 npm install。');
  }

  console.log(`\n== mv-studio 项目初始化完成: ${targetDir}`);
  console.log(`   画幅=${size} | fps=${fps} | assets=${assetsMode} | 冻结风格=${Array.from(stylesToFreeze).join(', ')}`);
  console.log('   下一步：运行 node tools/doctor.mjs 确认环境，然后复制 src/examples/ 中的示例改造。');
}

main().catch((err) => {
  console.error('\n[init.mjs ERROR]', err?.stack || err);
  process.exit(1);
});
