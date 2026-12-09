// tools/lyrics.mjs — 多格式歌词解析（标准 LRC / 增强 LRC / 网易云 yrc / QQ 逐字）+ 自动中文字体子集化
// 用法：
//   node tools/lyrics.mjs song.lrc [--offset=0] [--dur=30] [--out=assets/lyrics.json] [--subset-font] [--font=path.ttf] [--extra="标题"]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import subsetFont from 'subset-font';

const argv = process.argv.slice(2);
const positional = argv.filter(a => !a.startsWith('--'));
const args = Object.fromEntries(argv.filter(a => a.startsWith('--')).map(a => {
  const eq = a.indexOf('=');
  return eq < 0 ? [a.slice(2), true] : [a.slice(2, eq), a.slice(eq + 1)];
}));

const src = positional[0];
const offset = Number(args.offset || 0);
const maxDur = args.dur != null ? Number(args.dur) : null;

function parseTimeTag(min, sec) {
  return Number(min) * 60 + Number(sec);
}

function parseLyricsText(raw) {
  const linesRaw = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
  const parsed = [];

  for (const rawLine of linesRaw) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. 网易云 yrc 格式: [startMs,durMs](charStartMs,charDurMs,0)字...
    const yrcMatch = line.match(/^\[(\d+),(\d+)\](.+)$/);
    if (yrcMatch && yrcMatch[3].includes('(')) {
      const start = Number(yrcMatch[1]) / 1000;
      const end = start + Number(yrcMatch[2]) / 1000;
      const words = [];
      let fullText = '';
      // 匹配 (start,dur,0)text 或 text(start,dur)
      const yrcRe = /\((\d+),(\d+)(?:,\d+)?\)([^(]+)/g;
      const qrcRe = /([^(]+)\((\d+),(\d+)\)/g;
      let m;
      if (yrcMatch[3].startsWith('(')) {
        while ((m = yrcRe.exec(yrcMatch[3])) !== null) {
          const ws = Number(m[1]) / 1000, wd = Number(m[2]) / 1000;
          words.push({ text: m[3], start: ws, end: ws + wd });
          fullText += m[3];
        }
      } else {
        while ((m = qrcRe.exec(yrcMatch[3])) !== null) {
          const ws = Number(m[2]) / 1000, wd = Number(m[3]) / 1000;
          words.push({ text: m[1], start: ws, end: ws + wd });
          fullText += m[1];
        }
      }
      if (fullText.trim()) parsed.push({ start, end, text: fullText.trim(), words: words.length ? words : null });
      continue;
    }

    // 2. 标准 LRC / 增强 LRC: [mm:ss.xx]text 或 [mm:ss.xx]<mm:ss.xx>字...
    const tagRe = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
    const starts = [];
    let lastEnd = 0, tm;
    while ((tm = tagRe.exec(line)) !== null) {
      starts.push(parseTimeTag(tm[1], tm[2]));
      lastEnd = tagRe.lastIndex;
    }
    if (!starts.length) continue;
    const body = line.slice(lastEnd).trim();
    if (!body) continue;

    // 增强 LRC 逐字标签 <mm:ss.xx>
    const enhRe = /<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g;
    let words = null, cleanText = body;
    if (body.includes('<')) {
      const wlist = [];
      let em;
      while ((em = enhRe.exec(body)) !== null) {
        const ws = parseTimeTag(em[1], em[2]);
        if (em[3]) wlist.push({ text: em[3], start: ws, end: ws + 0.3 });
      }
      if (wlist.length) {
        for (let i = 0; i < wlist.length - 1; i++) wlist[i].end = Math.max(wlist[i].start + 0.05, wlist[i + 1].start);
        cleanText = wlist.map(w => w.text).join('').trim();
        words = wlist;
      }
    }

    for (const st of starts) {
      parsed.push({ start: st, end: null, text: cleanText, words: words ? words.map(w => ({ ...w })) : null });
    }
  }

  parsed.sort((a, b) => a.start - b.start);

  // 合并同时间戳的双语翻译行
  const merged = [];
  for (const item of parsed) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.start - item.start) < 0.05 && !prev.trans) {
      prev.trans = item.text;
    } else {
      merged.push({ ...item, trans: '' });
    }
  }

  // 补齐 end 时间，应用 offset 与 dur 裁剪；过滤片头/片尾被截断的极短残留句（Bug 4）
  const out = [];
  const dropped = [];
  const minLead = Number(args['min-lead'] ?? 0.6);
  for (let i = 0; i < merged.length; i++) {
    const cur = merged[i];
    const next = merged[i + 1];
    const endAbs = cur.end ?? (next ? Math.max(cur.start + 0.3, next.start) : cur.start + 3.5);
    const origDur = Math.max(0.1, endAbs - cur.start);
    const startRaw = cur.start - offset;
    const endRaw = endAbs - offset;
    if (endRaw <= 0) continue;
    if (maxDur != null && startRaw >= maxDur) continue;

    const clippedStart = Math.max(0, startRaw);
    const clippedEnd = maxDur != null ? Math.min(maxDur, endRaw) : endRaw;
    const remain = clippedEnd - clippedStart;
    const minKeep = Math.max(minLead, origDur * 0.4);

    if (startRaw < 0 && remain < minKeep) {
      dropped.push({ side: 'lead', text: cur.text, remain: +remain.toFixed(2) });
      continue;
    }
    if (maxDur != null && endRaw > maxDur && remain < minKeep) {
      dropped.push({ side: 'tail', text: cur.text, remain: +remain.toFixed(2) });
      continue;
    }

    const start = +clippedStart.toFixed(3);
    const end = +clippedEnd.toFixed(3);
    const words = cur.words
      ? cur.words
        .map(w => ({ text: w.text, start: +(w.start - offset).toFixed(3), end: +(w.end - offset).toFixed(3) }))
        .filter(w => w.end > 0 && (maxDur == null || w.start < maxDur))
      : null;
    out.push({ index: out.length, start, end, text: cur.text, trans: cur.trans, words });
  }
  if (dropped.length) {
    console.log(`已过滤 ${dropped.length} 条截断残句:`, dropped.map(d => `[${d.side} ${d.remain}s] "${d.text}"`).join(' | '));
  }

  // 标注重复出现的歌词行（辅助副歌推断）
  const freq = new Map();
  for (const l of out) {
    const norm = l.text.replace(/[\s，。！？,.!?]/g, '');
    if (norm.length >= 4) freq.set(norm, (freq.get(norm) || 0) + 1);
  }
  for (const l of out) {
    const norm = l.text.replace(/[\s，。！？,.!?]/g, '');
    l.repeated = (freq.get(norm) || 0) >= 2;
  }
  return out;
}

// 寻找可用的本地 .ttf / .otf 字体（严格跳过 .ttc，优先 OFL 开源字体）
function findLocalFont(preferred) {
  const homeFonts = join(process.env.MV_STUDIO_HOME || join(homedir(), '.mv-studio'), 'fonts');
  const candidates = [
    preferred,
    join(homeFonts, 'LXGWWenKai-Regular.ttf'),
    join(homeFonts, 'SourceHanSansCN-Regular.otf'),
    'C:/Windows/Fonts/NotoSerifSC-VF.ttf',
    'C:/Windows/Fonts/SourceHanSansCN-Regular.otf',
    'C:/Windows/Fonts/NotoSansSC-VF.ttf',
    'C:/Windows/Fonts/STKAITI.TTF',
    'C:/Windows/Fonts/simkai.ttf',
    'C:/Windows/Fonts/simhei.ttf',
    '/System/Library/Fonts/Supplemental/Songti.ttc', // 会被 .ttc 过滤
  ].filter(Boolean);

  for (const p of candidates) {
    if (!existsSync(p)) continue;
    const ext = extname(p).toLowerCase();
    if (ext === '.ttc' || ext === '.otc') {
      if (p === preferred) console.warn(`[warn] 跳过不支持的字体集合格式 (.ttc): ${p}`);
      continue;
    }
    if (ext === '.ttf' || ext === '.otf') return p;
  }
  return null;
}

async function runSubsetFont(chars, fontPath, outFontPath) {
  const chosen = findLocalFont(fontPath);
  if (!chosen) {
    console.warn('[warn] 未找到可子集化的本地 .ttf/.otf 字体，将使用系统回退字体。');
    return null;
  }
  const baseChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,!?;:\'"()-—…·《》【】「」，。！？、：； ';
  const uniq = Array.from(new Set([...(baseChars + chars)])).join('');
  const buf = readFileSync(chosen);
  const t0 = Date.now();
  const sub = await subsetFont(buf, uniq, { targetFormat: 'truetype' });
  mkdirSync(dirname(outFontPath), { recursive: true });
  writeFileSync(outFontPath, sub);
  const isCommercialRisk = /msyh|simhei|simkai|simfang|stkaiti/i.test(chosen);
  console.log(`subset-font: ${chosen} (${(buf.length / 1024 / 1024).toFixed(1)}MB) -> ${outFontPath} (${(sub.length / 1024).toFixed(1)}KB, ${uniq.length} chars, ${Date.now() - t0}ms)`);
  if (isCommercialRisk) console.log('提示：当前子集化自 Windows 系统字体，若用于商业发布建议将开源 OFL 字体放入 ~/.mv-studio/fonts/。');
  return outFontPath;
}

if (!src && !args['subset-font']) {
  console.error('用法: node tools/lyrics.mjs <song.lrc|yrc> [--offset=0] [--dur=30] [--out=assets/lyrics.json] [--subset-font] [--font=path.ttf] [--extra="额外文字"]');
  process.exit(1);
}

let allChars = String(args.extra || '');
if (src) {
  if (!existsSync(src)) { console.error(`歌词文件不存在: ${src}`); process.exit(1); }
  const lines = parseLyricsText(readFileSync(src, 'utf8'));
  const outPath = resolve(args.out || 'assets/lyrics.json');
  mkdirSync(dirname(outPath), { recursive: true });
  const hasWords = lines.some(l => l.words && l.words.length);
  const chorusCount = lines.filter(l => l.repeated).length;
  writeFileSync(outPath, JSON.stringify({ offset, hasWordTiming: hasWords, lines }, null, 2), 'utf8');
  console.log(`parsed ${lines.length} lyric lines (word-level=${hasWords}, repeated-chorus=${chorusCount}) -> ${outPath}`);
  allChars += lines.map(l => l.text + (l.trans || '')).join('');
}

if (args['subset-font']) {
  const lyricFontOut = resolve(args['out-font'] || 'fonts/lyric.ttf');
  const displayFontOut = resolve(args['out-display-font'] || 'fonts/display.ttf');
  await runSubsetFont(allChars, args.font, lyricFontOut);
  if (!args['out-font']) await runSubsetFont(allChars, args['display-font'] || args.font, displayFontOut);
}
