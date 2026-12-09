// tools/audio_grid.mjs — 纯 Node + FFmpeg + fft.js 音频分析、切片、100Hz 频谱包络与节拍器核对工具
// 用法：
//   node tools/audio_grid.mjs assets/song.mp3 [--from=0] [--to=30] [--out=assets/audio_features.json]
//   node tools/audio_grid.mjs assets/song.mp3 --from=30 --to=62 --cut=assets/clip.m4a --out=assets/audio_features.json
//   node tools/audio_grid.mjs assets/clip.m4a --click=out/check/click.m4a
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import FFT from 'fft.js';

const argv = process.argv.slice(2);
const positional = argv.filter(a => !a.startsWith('--'));
const args = Object.fromEntries(argv.filter(a => a.startsWith('--')).map(a => {
  const eq = a.indexOf('=');
  return eq < 0 ? [a.slice(2), true] : [a.slice(2, eq), a.slice(eq + 1)];
}));

const src = positional[0];
if (!src || !existsSync(src)) {
  console.error('用法: node tools/audio_grid.mjs <audio-file> [--from=S] [--to=E] [--out=assets/audio_features.json] [--cut=assets/clip.m4a] [--click=out/check/click.m4a]');
  process.exit(1);
}

const fromSec = Number(args.from || 0);
const toSec = args.to != null ? Number(args.to) : null;
const SR = 22050;
const TARGET_HZ = 100; // 固定 100Hz 特征采样率（与视频 fps 解耦）
const WIN = 1024;
const HOP = Math.round(SR / TARGET_HZ); // 221 samples ≈ 100Hz

// 1. 可选切片 (--cut)
if (args.cut) {
  const cutPath = resolve(args.cut);
  mkdirSync(dirname(cutPath), { recursive: true });
  const len = toSec != null ? Math.max(0.5, toSec - fromSec) : null;
  const af = len && len > 2.5 ? `afade=t=in:d=0.2,afade=t=out:st=${(len - 1.5).toFixed(3)}:d=1.5` : 'afade=t=in:d=0.2';
  const ffArgs = [
    '-y', '-loglevel', 'error',
    ...(fromSec > 0 ? ['-ss', String(fromSec)] : []),
    ...(len != null ? ['-t', String(len)] : []),
    '-i', src, '-vn', '-sn', '-dn', '-map', '0:a:0',
    '-af', af, '-c:a', 'aac', '-b:a', '192k', cutPath,
  ];
  const r = spawnSync('ffmpeg', ffArgs, { stdio: 'inherit' });
  if (r.status !== 0) { console.error('ffmpeg 切片失败'); process.exit(1); }
  console.log(`cut audio -> ${cutPath}`);
}

// 2. 用 FFmpeg 解码单声道 float32 PCM
const pcmArgs = [
  '-v', 'error',
  ...(fromSec > 0 ? ['-ss', String(fromSec)] : []),
  ...(toSec != null ? ['-t', String(Math.max(0.5, toSec - fromSec))] : []),
  '-i', src, '-vn', '-sn', '-dn', '-map', '0:a:0', '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-',
];
const pcmRes = spawnSync('ffmpeg', pcmArgs, { maxBuffer: 256 * 1024 * 1024 });
if (pcmRes.status !== 0) {
  console.error('ffmpeg 解码 PCM 失败:', pcmRes.stderr?.toString() || '');
  process.exit(1);
}
const pcm = new Float32Array(pcmRes.stdout.buffer, pcmRes.stdout.byteOffset, Math.floor(pcmRes.stdout.byteLength / 4));
const duration = pcm.length / SR;
if (pcm.length < WIN * 2) {
  console.error('音频过短，无法分析');
  process.exit(1);
}

// 3. STFT -> 32 对数频段 + bass/mid/treble/rms + 谱通量 onset
const fft = new FFT(WIN);
const hann = new Float32Array(WIN);
for (let i = 0; i < WIN; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (WIN - 1)));

const nFrames = Math.floor((pcm.length - WIN) / HOP);
const BANDS = 32;
const minF = 40, maxF = 10000;
const binEdges = [];
for (let b = 0; b <= BANDS; b++) {
  const f = minF * Math.pow(maxF / minF, b / BANDS);
  binEdges.push(Math.max(1, Math.min(WIN / 2 - 1, Math.round((f * WIN) / SR))));
}

const rawRms = new Float32Array(nFrames);
const rawBass = new Float32Array(nFrames);
const rawMid = new Float32Array(nFrames);
const rawTreble = new Float32Array(nFrames);
const fluxAll = new Float32Array(nFrames);
const fluxKick = new Float32Array(nFrames);
const fluxSnare = new Float32Array(nFrames);
const bandsData = Array.from({ length: BANDS }, () => new Float32Array(nFrames));

const realIn = new Float32Array(WIN);
const complexOut = fft.createComplexArray();
const prevMag = new Float32Array(WIN / 2);

const binBassEnd = Math.round((180 * WIN) / SR);
const binMidEnd = Math.round((2500 * WIN) / SR);
const binTrebleEnd = Math.min(WIN / 2 - 1, Math.round((10000 * WIN) / SR));

for (let fi = 0; fi < nFrames; fi++) {
  const off = fi * HOP;
  let sq = 0;
  for (let i = 0; i < WIN; i++) {
    const v = pcm[off + i];
    sq += v * v;
    realIn[i] = v * hann[i];
  }
  rawRms[fi] = Math.sqrt(sq / WIN);

  fft.realTransform(complexOut, realIn);
  let bass = 0, mid = 0, treb = 0, fAll = 0, fKick = 0, fSnare = 0;
  for (let k = 1; k < binTrebleEnd; k++) {
    const re = complexOut[2 * k], im = complexOut[2 * k + 1];
    const mag = Math.log1p(Math.hypot(re, im));
    const diff = Math.max(0, mag - prevMag[k]);
    prevMag[k] = mag;
    fAll += diff;
    if (k <= binBassEnd) { bass += mag; fKick += diff; }
    else if (k <= binMidEnd) { mid += mag; fSnare += diff; }
    else { treb += mag; fSnare += diff * 0.6; }
  }
  rawBass[fi] = bass / Math.max(1, binBassEnd);
  rawMid[fi] = mid / Math.max(1, binMidEnd - binBassEnd);
  rawTreble[fi] = treb / Math.max(1, binTrebleEnd - binMidEnd);
  fluxAll[fi] = fAll;
  fluxKick[fi] = fKick;
  fluxSnare[fi] = fSnare;

  for (let b = 0; b < BANDS; b++) {
    const b0 = binEdges[b], b1 = Math.max(b0 + 1, binEdges[b + 1]);
    let s = 0;
    for (let k = b0; k < b1; k++) s += prevMag[k];
    bandsData[b][fi] = s / (b1 - b0);
  }
}

function normalizeArr(arr, p = 0.98) {
  const sorted = Array.from(arr).sort((a, b) => a - b);
  const peak = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 1e-6;
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) out[i] = Math.min(1, Math.max(0, arr[i] / peak));
  return out;
}

function smoothAR(arr, atk = 0.55, rel = 0.12) {
  const out = new Float32Array(arr.length);
  let cur = 0;
  for (let i = 0; i < arr.length; i++) {
    const x = arr[i];
    cur += (x > cur ? atk : rel) * (x - cur);
    out[i] = cur;
  }
  return out;
}

function pickPeaks(flux, minGapFrames = 18, threshMul = 1.45) {
  // 自适应局部均值阈值拾峰
  const win = 40;
  const events = [];
  let last = -minGapFrames;
  for (let i = 2; i < flux.length - 2; i++) {
    let mean = 0;
    const a = Math.max(0, i - win), b = Math.min(flux.length, i + win);
    for (let j = a; j < b; j++) mean += flux[j];
    mean /= (b - a);
    const v = flux[i];
    if (v > mean * threshMul && v > 0.12 && v >= flux[i - 1] && v >= flux[i + 1] && i - last >= minGapFrames) {
      events.push(+(i / TARGET_HZ).toFixed(3));
      last = i;
    }
  }
  return events;
}

function buildEnvelopeFromEvents(events, len, sr, decayRate = 8) {
  const out = new Float32Array(len);
  let ei = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    while (ei + 1 < events.length && events[ei + 1] <= t) ei++;
    if (events.length && t >= events[ei]) out[i] = Math.exp(-(t - events[ei]) * decayRate);
  }
  return out;
}

const nRms = normalizeArr(rawRms);
const nBass = normalizeArr(rawBass);
const nMid = normalizeArr(rawMid);
const nTreb = normalizeArr(rawTreble);
const nFluxAll = normalizeArr(fluxAll, 0.99);
const nFluxKick = normalizeArr(fluxKick, 0.99);
const nFluxSnare = normalizeArr(fluxSnare, 0.99);

// 4. 自相关测 BPM（输出主候选 + 半速/倍速）+ 相位对齐
const acMinLag = Math.floor((TARGET_HZ * 60) / 180);
const acMaxLag = Math.ceil((TARGET_HZ * 60) / 65);
const scores = [];
for (let lag = acMinLag; lag <= acMaxLag; lag++) {
  let s = 0;
  const lim = nFluxAll.length - lag;
  for (let i = 0; i < lim; i++) s += nFluxAll[i] * nFluxAll[i + lag];
  scores.push({ bpm: (TARGET_HZ * 60) / lag, score: s / Math.max(1, lim) });
}
scores.sort((a, b) => b.score - a.score);
const primaryBpm = +(scores[0]?.bpm || 120).toFixed(2);
const beatDur = 60 / primaryBpm;

// 梳状滤波找最佳首拍相位
let bestPhase = 0, bestComb = -1;
for (let p = 0; p < beatDur; p += 0.005) {
  let c = 0;
  for (let t = p; t < duration; t += beatDur) {
    const idx = Math.floor(t * TARGET_HZ);
    if (idx < nFluxAll.length) c += nFluxAll[idx];
  }
  if (c > bestComb) { bestComb = c; bestPhase = p; }
}
const offsetSec = +bestPhase.toFixed(3);

// 5. 长窗能量曲线（2 秒滑动均值）与粗段落推断
const energy = new Float32Array(nFrames);
const eWin = TARGET_HZ; // ±1s
for (let i = 0; i < nFrames; i++) {
  let s = 0, cnt = 0;
  for (let j = Math.max(0, i - eWin); j < Math.min(nFrames, i + eWin); j++) { s += nRms[j]; cnt++; }
  energy[i] = s / Math.max(1, cnt);
}
const nEnergy = normalizeArr(energy, 0.99);

// 粗分段落（每 4 小节评估一次能量，高能量标 chorus，低能量标 verse/intro/outro）
const barDur = beatDur * 4;
const blockDur = Math.max(4, barDur * 4);
const sections = [];
for (let t = 0; t < duration; t += blockDur) {
  const t1 = Math.min(duration, t + blockDur);
  const i0 = Math.floor(t * TARGET_HZ), i1 = Math.min(nEnergy.length, Math.floor(t1 * TARGET_HZ));
  let avgE = 0;
  for (let i = i0; i < i1; i++) avgE += nEnergy[i];
  avgE /= Math.max(1, i1 - i0);
  const name = t === 0 && avgE < 0.45 ? 'intro'
    : t1 >= duration - 0.5 && avgE < 0.45 ? 'outro'
    : avgE >= 0.62 ? 'chorus' : 'verse';
  sections.push({ name, start: +t.toFixed(2), end: +t1.toFixed(2), energy: +avgE.toFixed(2) });
}

const kickEvents = pickPeaks(nFluxKick, 22, 1.5);
const snareEvents = pickPeaks(nFluxSnare, 18, 1.55);
const onsetEvents = pickPeaks(nFluxAll, 14, 1.45);

const roundArr = (a) => Array.from(a, v => Math.round(v * 1000) / 1000);
const outObj = {
  sr: TARGET_HZ,
  duration: +duration.toFixed(3),
  bpm: primaryBpm,
  bpmCandidates: {
    primary: primaryBpm,
    halfTime: +(primaryBpm / 2).toFixed(2),
    doubleTime: +(primaryBpm * 2).toFixed(2),
  },
  offset: offsetSec,
  sections,
  raw: { rms: roundArr(nRms), bass: roundArr(nBass), mid: roundArr(nMid), treble: roundArr(nTreb) },
  smooth: {
    rms: roundArr(smoothAR(nRms, 0.45, 0.12)),
    bass: roundArr(smoothAR(nBass, 0.55, 0.14)),
    mid: roundArr(smoothAR(nMid, 0.45, 0.12)),
    treble: roundArr(smoothAR(nTreb, 0.60, 0.18)),
  },
  env: {
    kick: roundArr(buildEnvelopeFromEvents(kickEvents, nFrames, TARGET_HZ, 7.5)),
    snare: roundArr(buildEnvelopeFromEvents(snareEvents, nFrames, TARGET_HZ, 10)),
    vocal: roundArr(smoothAR(nMid, 0.30, 0.08)),
    onset: roundArr(buildEnvelopeFromEvents(onsetEvents, nFrames, TARGET_HZ, 9)),
  },
  events: { kick: kickEvents, snare: snareEvents, onset: onsetEvents },
  energy: roundArr(nEnergy),
  bands: bandsData.map(b => roundArr(smoothAR(normalizeArr(b, 0.99), 0.55, 0.15))),
};

const outPath = resolve(args.out || 'assets/audio_features.json');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(outObj), 'utf8');

console.log(`=== audio_grid 分析完成 ===`);
console.log(`时长: ${duration.toFixed(2)}s | 主 BPM: ${primaryBpm} (半速 ${outObj.bpmCandidates.halfTime} / 倍速 ${outObj.bpmCandidates.doubleTime}) | 首拍偏移: ${offsetSec}s`);
console.log(`事件检测: kick=${kickEvents.length}, snare=${snareEvents.length}, onset=${onsetEvents.length}`);
console.log(`粗分段落: ${sections.map(s => `${s.name}(${s.start}-${s.end}s E=${s.energy})`).join(' -> ')}`);
console.log(`已写入: ${outPath}`);

// 6. 可选生成“原曲 + 节拍器”核对音频 (--click)
if (args.click) {
  const clickBpm = Number(args.bpm || primaryBpm);
  const clickBeat = 60 / clickBpm;
  const clickPcm = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) clickPcm[i] = pcm[i] * 0.72;
  let beatIdx = 0;
  for (let t = offsetSec; t < duration; t += clickBeat) {
    const startSample = Math.floor(t * SR);
    const freq = beatIdx % 4 === 0 ? 1320 : 880;
    const clickLen = Math.floor(SR * 0.035);
    for (let j = 0; j < clickLen && startSample + j < clickPcm.length; j++) {
      const env = Math.exp((-j / SR) * 90);
      clickPcm[startSample + j] = Math.max(-1, Math.min(1, clickPcm[startSample + j] + Math.sin((2 * Math.PI * freq * j) / SR) * 0.55 * env));
    }
    beatIdx++;
  }
  const clickOut = resolve(args.click);
  mkdirSync(dirname(clickOut), { recursive: true });
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', '-', '-c:a', 'aac', '-b:a', '160k', clickOut], { stdio: ['pipe', 'inherit', 'inherit'] });
  ff.stdin.write(Buffer.from(clickPcm.buffer));
  ff.stdin.end();
  await new Promise((ok, bad) => ff.on('close', c => (c === 0 ? ok() : bad(new Error('ffmpeg click encode failed')))));
  console.log(`已生成节拍器核对音频 (${clickBpm} BPM): ${clickOut}`);
}
