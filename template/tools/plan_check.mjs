// tools/plan_check.mjs — mv-studio V4 Gate 1 分镜与产能预算硬门禁
// 校验 shots.plan.json 与 assets/gen.plan.json，任一 BLOCK 违规退出码为 1（拒绝生图与渲染）
// V4 新增（绘画/叙事 MV，即 visual:'painted'，hybrid 工程默认）：
//   CODE_VISUAL_SHOT  禁止 vinyl/visualizer/kinetic_type/lyrics 等代码模式镜头充当画面
//   CODE_DECOR_PLANNED 分镜里出现声波/频谱/光环/丝带/几何日等代码装饰
//   TEXT_OVERLAY      除片名/片尾/原词歌词外，禁止任何自编文字、标语、提前展示的歌词
//   FLOATING_ACTOR    站/走/坐/拥抱角色必须有可见承托面（bg.groundY）或底边裁切
//   REUSED_SEQUENCE   同角色同动作同机位跨镜头机械复用（需写 callback 理由）
//   BANNED_TRANSITION carry/push/bloom/flashCut/match/curtain/硬 iris/代码色带 occlude 全部废止
//   FRAMING_MONOTONE  景别单一（长 MV 必须混用 empty/detail/close/medium/wide）
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const PROJECT_DIR = process.cwd();
const MV_HOME = join(homedir(), '.mv-studio');
const planPath = resolve(PROJECT_DIR, process.argv[2] || 'shots.plan.json');
const genPlanPath = resolve(PROJECT_DIR, process.argv[3] || 'assets/gen.plan.json');

const blocks = [];
const warns = [];
const addBlock = (code, target, msg) => blocks.push({ code, target, msg });
const addWarn = (code, target, msg) => warns.push({ code, target, msg });

function readJsonSafe(p) {
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8'));
}

// 剥离中文/英文否定表达（如“无人物、不含人影、不要飞鸟、no people”），防止误报
function stripNegations(text) {
  return String(text || '')
    .replace(/(?:无|没有|不含|不要|切勿|严禁|禁止|不画|避免|去除|移除|不可出现|不能有)[一-龥a-zA-Z0-9、，,\s]{0,14}/g, ' ')
    .replace(/\b(?:no|without|avoid|zero|empty\s+of)\s+[a-z\s,-]{1,24}/gi, ' ');
}

const ACTOR_WORDS_RE = /(人物|人影|剪影|背影|侧脸|少年|少女|女孩|男孩|孩童|小孩|儿童|大人|叔父|恋人|情侣|老人|老者|母亲|母子|双手|手掌|手部|拿着|举着|奔跑|跑动|行走|散步|相拥|拥抱|回眸|转身|挥笔|剪刀|飞鸟|海鸥|鲸鱼|动物|主角|演员)/;

// V4：代码模式（在绘画 MV 中不允许充当画面）
const CODE_MODES = new Set(['vinyl', 'visualizer', 'kinetic_type', 'lyrics', 'spectrum', 'waveform', 'typography', 'rig', 'code']);
// V4：分镜描述里出现即视为“计划用代码画装饰”（若该元素确由 ComfyUI 绘制，在事件上写 asset: id 豁免）
const CODE_DECOR_RE = /(声波|音波|频谱|波形|波纹环|声纹|光环|圆环光|年轮光|环形光晕|丝带|色带|彩带|几何|圆日|矢量|线条装饰|光轨|节拍环|频闪|粒子环|音符粒子|墨点沿)/;
// V4：自编文字 / 标语 / 排版
const TEXT_PLAN_RE = /(文字|字样|标语|题字|竖排|横排|小字|大字|排版|字幕卡|弧线文字|信笺字|口号|金句|标题字|字体动画|kinetic)/i;
// V4：允许的自然转场与废止转场
const NATURAL_TRANSITIONS = new Set(['cut', 'occlude', 'spread', 'matte', 'dissolve', 'evolve']);
const BANNED_TRANSITIONS = new Set(['carry', 'push', 'bloom', 'flashCut', 'flash', 'match', 'curtain', 'iris', 'zoom', 'whip', 'maskWipe', 'wipe']);
// V4：承托面
const GROUND_SUPPORTS = new Set(['ground', 'floor', 'bench', 'step', 'grass', 'sand', 'deck', 'roof', 'bed', 'water_edge']);
const AIR_SUPPORTS = new Set(['floating', 'flying', 'underwater', 'falling', 'swimming']);
const FRAMINGS = new Set(['empty', 'detail', 'close', 'medium', 'wide', 'extreme_wide', 'pov', 'insert']);
// V4：代码允许的“极克制氛围”fx 白名单
const ALLOWED_FX = new Set(['glow', 'dust', 'haze', 'bokeh', 'grain', 'shadow', 'lightwrap']);

if (!existsSync(planPath)) {
  console.error(`[BLOCK] PLAN_MISSING: 未找到 ${planPath}。必须在 Gate 1 编写机器可读的 shots.plan.json 并通过 plan_check。`);
  process.exit(1);
}

let plan;
try { plan = readJsonSafe(planPath); }
catch (e) {
  console.error(`[BLOCK] PLAN_SYNTAX: ${planPath} JSON 解析失败: ${e.message}`);
  process.exit(1);
}

// 判定视觉模式：hybrid 工程或未声明时默认 painted；只有用户明确选择“纯排版/可视化 MV”才可写 visual:'graphic'
let isHybridProject = false;
const cfgPath = resolve(PROJECT_DIR, 'src/config.js');
if (existsSync(cfgPath)) isHybridProject = /assets\s*:\s*['"]hybrid['"]/.test(readFileSync(cfgPath, 'utf8'));
const visual = plan.visual || 'painted';
const painted = visual === 'painted';
if (visual === 'graphic' && isHybridProject) {
  addWarn('VISUAL_MODE_CONFLICT', 'shots.plan.json', 'config 为 hybrid 却声明 visual:"graphic"；graphic 只用于用户明确要求的纯歌词/可视化 MV，绘画叙事 MV 请删掉该字段');
}
if (visual === 'graphic' && (!plan.visualApprovedNote || String(plan.visualApprovedNote).trim().length < 6)) {
  addBlock('VISUAL_MODE_UNAPPROVED', 'shots.plan.json', 'visual:"graphic"（允许代码模式画面）必须由用户在对话中明确选择，并写入 visualApprovedNote');
}

const shots = Array.isArray(plan.shots) ? plan.shots : [];
if (!shots.length) addBlock('PLAN_EMPTY', 'shots.plan.json', 'shots 数组不能为空');

// 片名 / 片尾镜头：允许出现片名与演职员文字
const isTitleShot = s => s.role === 'title' || s.role === 'credits';

let totalDur = 0;
let newBgCount = 0;
let newActorFrames = 0;
let reusedActorFrames = 0;
let newFgCount = 0;
const seqUse = new Map();      // char|action|angle -> [shotId...]
const framingSeq = [];
const outTypes = [];

for (const s of shots) {
  const sid = s.id || '(unnamed)';
  const dur = Number(s.dur || 0);
  totalDur += dur;
  const events = Array.isArray(s.events) ? s.events : [];
  const actors = Array.isArray(s.actors) ? s.actors : [];

  // 1. 单镜时长硬上限（默认 8s；写明 long 理由且事件达标最多放宽到 12s；超过 12s 一律拒绝）
  if (dur > 12) {
    addBlock('OVERLONG_SHOT', sid, `单镜时长 ${dur.toFixed(1)}s 超过 12s 硬上限，必须拆镜！`);
  } else if (dur > 8) {
    const needEvents = Math.ceil(dur / 3);
    if (!s.long || String(s.long).trim().length < 4) {
      addBlock('OVERLONG_SHOT', sid, `单镜时长 ${dur.toFixed(1)}s > 8s，必须拆镜或在镜头上写明 "long": "理由"（最多 12s）`);
    } else if (events.length < needEvents) {
      addBlock('EVENT_DENSITY', sid, `放宽至 ${dur.toFixed(1)}s 的镜头至少需要 ${needEvents} 个事件，当前仅 ${events.length} 个`);
    }
  }

  // 2. 事件密度：首个事件 <= 1.5s，相邻事件间隔 <= 3.0s
  if (dur >= 3) {
    if (!events.length) {
      addBlock('EVENT_DENSITY', sid, '缺少 events（早/中/后事件时间点列表），禁止无事件空镜');
    } else {
      const sorted = [...events].sort((a, b) => Number(a.t) - Number(b.t));
      if (Number(sorted[0].t) > 1.5) addBlock('EVENT_DENSITY', sid, `首个事件在 ${sorted[0].t}s（须 <= 1.5s）`);
      for (let i = 1; i < sorted.length; i++) {
        const gap = Number(sorted[i].t) - Number(sorted[i - 1].t);
        if (gap > 3.2) addBlock('EVENT_DENSITY', sid, `事件间隔 ${gap.toFixed(1)}s 超过 3s 上限（${sorted[i - 1].t}s -> ${sorted[i].t}s）`);
      }
      if (dur - Number(sorted[sorted.length - 1].t) > 3.8) {
        addWarn('EVENT_TAIL_GAP', sid, `最后一个事件距镜尾 ${(dur - Number(sorted[sorted.length - 1].t)).toFixed(1)}s，建议补尾段微动事件`);
      }
    }
  }

  // 3. V4：绘画 MV 禁止代码模式镜头
  if (painted && s.mode && CODE_MODES.has(s.mode)) {
    addBlock('CODE_VISUAL_SHOT', sid, `绘画 MV 中镜头 mode="${s.mode}" 是代码画面（黑胶/声波/排版/rig 不得填充时长）。所有画面元素必须 100% 由 ComfyUI 绘制，代码只做位移/多帧驱动/双底图扩散/极克制光尘/歌词`);
  }

  // 4. V4：代码装饰与自编文字（扫描事件描述、bg 提示词、note）
  if (painted) {
    for (const ev of events) {
      const what = stripNegations(ev.what || '');
      const md = what.match(CODE_DECOR_RE);
      if (md && !ev.asset) {
        addBlock('CODE_DECOR_PLANNED', `${sid}@${ev.t}s`, `事件 "${ev.what}" 计划使用代码装饰 "${md[1]}"（声波/光环/丝带/几何日均禁止）。若该元素确由 ComfyUI 绘制成素材，请在事件上写 "asset": "<素材id>"`);
      }
      const mt = what.match(TEXT_PLAN_RE);
      if (mt && !isTitleShot(s)) {
        addBlock('TEXT_OVERLAY', `${sid}@${ev.t}s`, `事件 "${ev.what}" 计划在画面上放文字 "${mt[1]}"。除片名镜头(role:"title")、片尾(role:"credits")与按时间轴出现的原词歌词外，禁止任何自编文字/标语/提前展示的歌词`);
      }
    }
    for (const k of ['text', 'caption', 'slogan', 'subtitle', 'quote', 'typography']) {
      if (s[k] && !isTitleShot(s)) addBlock('TEXT_OVERLAY', sid, `镜头字段 "${k}" 会在画面上叠加自编文字（"${String(s[k]).slice(0, 24)}"），绘画 MV 只允许片名/片尾/原词歌词`);
    }
    if (Array.isArray(s.fx)) {
      for (const fx of s.fx) {
        const name = typeof fx === 'string' ? fx : fx?.type;
        if (!ALLOWED_FX.has(name)) addBlock('CODE_DECOR_PLANNED', `${sid}.fx`, `代码 fx "${name}" 不在白名单（${[...ALLOWED_FX].join('/')}）；花瓣、落叶、飞鸟、光斑等具象粒子必须用 ComfyUI 素材`);
      }
    }
  }

  // 5. 每镜至少一个会动的主体（多帧演员 / 双底图扩散 / 局部流动区 / 移动前景遮挡 / 面积>=10%素材动体）
  const hasDualBg = Boolean(s.bg?.dual || s.bg?.spread || (Array.isArray(s.bg?.assets) && s.bg.assets.length >= 2));
  const hasLiving = Array.isArray(s.bg?.living) && s.bg.living.length > 0;
  const hasFg = Array.isArray(s.fg) && s.fg.length > 0;
  const hasDynamicMode = !painted && CODE_MODES.has(s.mode);
  const hasAnimatedSubject = actors.length > 0 || hasDualBg || hasLiving || hasFg || hasDynamicMode || Number(s.movingArea || 0) >= 0.10;
  if (!hasAnimatedSubject && !isTitleShot(s)) {
    addBlock('NO_ANIMATED_SUBJECT', sid, '镜头缺少会动的主体（多帧 actors、bg.dual/spread 双底图扩散、bg.living 局部流动、fg 前景遮挡层、>=10% 素材动体 之一）');
  }

  // 6. 景别
  if (painted) {
    if (!s.framing) addWarn('FRAMING_MISSING', sid, '未声明 framing（empty/detail/close/medium/wide/extreme_wide/pov/insert），无法检查景别配比');
    else if (!FRAMINGS.has(s.framing)) addBlock('FRAMING_INVALID', sid, `framing="${s.framing}" 非法`);
    framingSeq.push({ sid, framing: s.framing || '?' });
  }

  // 7. 承托面（FLOATING_ACTOR）
  const groundY = s.bg?.groundY;
  for (const act of actors) {
    const aid = `${sid}.${act.id || 'actor'}`;
    const support = act.support || 'ground';
    if (AIR_SUPPORTS.has(support)) {
      if (!act.supportReason || String(act.supportReason).trim().length < 4) {
        addBlock('FLOATING_ACTOR', aid, `support="${support}" 必须写 supportReason（剧情为何在飞/漂/水下）；否则改为站在可见地面上`);
      }
    } else if (painted) {
      const cropBottom = act.crop === 'bottom' || act.crop === 'waist' || act.crop === 'chest';
      const surfaceOk = typeof groundY === 'number' && groundY > 0.45 && groundY <= 1.0;
      if (!GROUND_SUPPORTS.has(support)) {
        addBlock('FLOATING_ACTOR', aid, `support="${support}" 未知；可选 ${[...GROUND_SUPPORTS].join('/')} 或 ${[...AIR_SUPPORTS].join('/')}+supportReason`);
      } else if (!surfaceOk && !cropBottom) {
        addBlock('FLOATING_ACTOR', aid, `站立/行走/坐/拥抱角色没有可见承托面：bg.groundY 未声明（0.45~1.0，底图中地面线的归一化高度）。纯天空场景请改用 crop:"bottom"（半身裁到画面底边）或让底图画出云丘/星海地面并写 groundY`);
      }
    }
  }

  // 8. 演员帧数下限 + 跨镜头复用统计
  for (const act of actors) {
    const mode = act.mode || 'once+idle';
    const frames = Number(act.frames || 0);
    const isLoop = mode === 'loop' || /^(run|walk|sprint|hold_hands_walk)/i.test(String(act.action || ''));
    const minFrames = isLoop ? 8 : Math.max(4, Math.min(8, Math.ceil(dur / 1.5)));
    if (frames < minFrames) {
      addBlock('ACTOR_FRAMES_LOW', `${sid}.${act.id || 'actor'}`, `帧数 ${frames} < 最低要求 ${minFrames}（mode=${mode}, dur=${dur.toFixed(1)}s）`);
    }
    const action = String(act.action || '').replace(/^lib:/, '');
    const angle = act.angle || act.view || s.framing || 'default';
    const key = `${act.char || act.id}|${action}|${angle}`;
    if (!seqUse.has(key)) seqUse.set(key, []);
    seqUse.get(key).push({ sid, callback: act.callback });

    const castKey = act.char && action ? join(MV_HOME, 'cast', act.char, action) : null;
    if (castKey && existsSync(castKey)) reusedActorFrames += frames;
    else if (seqUse.get(key).length === 1) newActorFrames += frames;   // 同项目内同序列只计一次
  }

  if (s.bg) {
    if (Array.isArray(s.bg.assets)) newBgCount += s.bg.assets.length;
    else if (s.bg.asset) newBgCount += 1;
    if (s.bg.prompt && !s.bg.crowd) {
      const m = stripNegations(s.bg.prompt).match(ACTOR_WORDS_RE);
      if (m) addBlock('BAKED_ACTOR', `${sid}.bg`, `背景提示词包含表演主体词 "${m[1]}"（禁止将角色焊死在背景图里；若是远景不表演点景请声明 bg.crowd）`);
    }
  }
  if (Array.isArray(s.fg)) newFgCount += s.fg.length;

  // 9. 转场
  if (s.out) {
    const type = s.out.type || 'dissolve';
    outTypes.push({ sid, type });
    if (painted) {
      if (BANNED_TRANSITIONS.has(type)) {
        addBlock('BANNED_TRANSITION', `${sid}.out`, `转场 "${type}" 已废止（硬甩/闪白/匹配缩放/色带幕布）。改用：occlude（ComfyUI 抠图前景遮挡：枝叶/帘/花瓣/雾/水/门窗穿越，carrier:"asset:<id>"）、spread（双底图从锚点有机扩散）、evolve（同构图双底图演化）、matte（mask:"asset:<灰度图>"）、cut、dissolve`);
      } else if (!NATURAL_TRANSITIONS.has(type)) {
        addBlock('BANNED_TRANSITION', `${sid}.out`, `未知转场 "${type}"`);
      } else if (type === 'occlude' && !/^asset:/.test(String(s.out.carrier || ''))) {
        addBlock('BANNED_TRANSITION', `${sid}.out`, 'occlude 转场必须用 ComfyUI 生成并抠图的前景载体：carrier:"asset:<id>"（禁止代码椭圆/色带幕布）');
      } else if (type === 'matte' && !/^asset:/.test(String(s.out.mask || ''))) {
        addBlock('BANNED_TRANSITION', `${sid}.out`, 'matte 转场必须使用 ComfyUI 生成的灰度遮罩：mask:"asset:<id>"（水洗/墨晕/雾），禁止程序噪声色带');
      }
    }
  }
}

// 10. V4：跨镜头机械复用
for (const [key, uses] of seqUse.entries()) {
  if (uses.length < 2) continue;
  const offenders = uses.slice(1).filter(u => !u.callback || String(u.callback).trim().length < 4);
  if (offenders.length) {
    const [ch, act, ang] = key.split('|');
    addBlock('REUSED_SEQUENCE', offenders.map(o => o.sid).join(','),
      `角色 ${ch} 的动作 "${act}"（机位 ${ang}）在 ${uses.length} 个镜头重复使用（首次 ${uses[0].sid}）。换景别/机位（angle、framing 不同即视为新序列）、改为空镜或特写，或在复用镜头的 actor 上写 callback:"呼应理由"`);
  }
}

// 11. V4：景别配比
if (painted && framingSeq.length >= 4) {
  let run = 1;
  for (let i = 1; i < framingSeq.length; i++) {
    run = framingSeq[i].framing === framingSeq[i - 1].framing ? run + 1 : 1;
    if (run === 4) addBlock('FRAMING_MONOTONE', framingSeq[i].sid, `连续 4 镜同景别 "${framingSeq[i].framing}"，请插入空镜/特写/不同机位`);
  }
  const kinds = new Set(framingSeq.map(f => f.framing).filter(f => f !== '?'));
  const needKinds = totalDur > 60 ? 4 : 3;
  if (kinds.size && kinds.size < needKinds) {
    addBlock('FRAMING_MONOTONE', 'shots.plan.json', `全片仅 ${kinds.size} 种景别（${[...kinds].join('/')}），${totalDur > 60 ? '>60s' : ''} 至少需要 ${needKinds} 种（empty 空镜微动 / detail 细节特写 / close / medium / wide）`);
  }
}

// 12. 转场多样性
if (painted && outTypes.length >= 4) {
  const dis = outTypes.filter(o => o.type === 'dissolve').length;
  if (dis > Math.ceil(outTypes.length / 4)) addWarn('DISSOLVE_HEAVY', 'shots.plan.json', `dissolve 共 ${dis}/${outTypes.length}，超过 1/4；优先设计 occlude/spread/evolve`);
}

// 13. 同步检查 assets/gen.plan.json
const genPlan = readJsonSafe(genPlanPath);
let genItemsBg = 0, genItemsActor = 0;
if (genPlan) {
  const items = Array.isArray(genPlan) ? genPlan : (genPlan.items || []);
  for (const it of items) {
    const isBg = it.role === 'bg' || (/^(bg_|ref_)/i.test(it.id || '') && (!it.matte || it.matte === 'none'));
    if (isBg) {
      genItemsBg++;
      if (!it.crowd) {
        const m = stripNegations(it.prompt || '').match(ACTOR_WORDS_RE);
        if (m) addBlock('BAKED_ACTOR', `gen.plan:${it.id}`, `背景素材提示词出现主体词 "${m[1]}"（必须人景分离，背景留空景、角色单独抠图多帧生成！）`);
      }
      if (painted && it.support !== 'sky' && it.groundY == null) {
        addWarn('BG_GROUND_UNDECLARED', `gen.plan:${it.id}`, '背景底图未声明 groundY（地面线高度 0~1）；有角色站立的底图必须声明，comfy_asset 会自动追加“画面下部有清晰可见的地面”提示');
      }
    } else {
      genItemsActor++;
    }
  }
}

// 14. 长 MV（>60s）强制分章并行
if (totalDur > 60) {
  const chapters = Array.isArray(plan.chapters) ? plan.chapters : [];
  if (!chapters.length) {
    addBlock('LONG_MV_UNSPLIT', 'shots.plan.json', `总时长 ${totalDur.toFixed(1)}s > 60s，必须按 PARALLEL.md 在 shots.plan.json 中划分 chapters（每章 30-45s 并行验收）`);
  } else {
    for (const ch of chapters) {
      if (Number(ch.dur || 0) > 48) addBlock('LONG_MV_UNSPLIT', `chapter:${ch.id}`, `章节时长 ${ch.dur}s > 48s，请继续拆小防止上下文溢出`);
    }
  }
}

// 15. 基于实测 bench.json 的真实显卡与渲染预算核算 + A/B/C 三档确认
const bench = readJsonSafe(join(MV_HOME, 'bench.json')) || { bgSec: 110, actorSec: 170, renderMsPerFrame: 40 };
const budgetCfg = readJsonSafe(join(MV_HOME, 'budget.json')) || { maxGpuMinutes: 25 };

const effBg = genPlan ? genItemsBg : newBgCount;
const effActor = genPlan ? genItemsActor : newActorFrames + newFgCount;
const gpuSec = effBg * (bench.bgSec || 110) + effActor * (bench.actorSec || 170);
const gpuMin = +(gpuSec / 60).toFixed(1);
const renderSec = Math.round((totalDur * 24 * (bench.renderMsPerFrame || 40)) / 1000 / 4);

if (gpuMin > (budgetCfg.maxGpuMinutes || 25)) {
  if (!plan.tier || !['A', 'B', 'C'].includes(plan.tier) || !plan.tierApprovedNote || String(plan.tierApprovedNote).trim().length < 6) {
    addBlock('BUDGET_UNAPPROVED', 'budget',
      `预计显卡生成耗时 ${gpuMin} 分钟（超过阈值 ${budgetCfg.maxGpuMinutes || 25} 分钟；底图 ${effBg} 张 + 表演/前景帧 ${effActor} 张，动作库复用跳过 ${reusedActorFrames} 帧）。\n` +
      `      必须向用户报告真实耗时并让用户三选一后写入 tier 与 tierApprovedNote（三档画面均 100% ComfyUI 绘制，没有代码画面档）：\n` +
      `      - 档位 A（全密度）：每镜都有多帧表演，强制分章并行，可挂机跑完；\n` +
      `      - 档位 B（镜型配比）：演员多帧镜 ≈40%，其余为 empty 空镜微动（双底图扩散/局部流动/前景视差）与 detail 细节特写（单道具 3-4 帧），角色动作入库后换机位复用；\n` +
      `      - 档位 C（精品选段）：缩短至 35–60s 高潮精华段做满配多帧演出。`);
  }
}

// 输出汇总
console.log(`\n=== mv-studio V4 Gate 1 分镜与产能体检 (${planPath}) ===`);
console.log(`视觉模式: ${visual} | 总时长: ${totalDur.toFixed(1)}s | 镜头数: ${shots.length} | 均长: ${(totalDur / Math.max(1, shots.length)).toFixed(1)}s | 档位: ${plan.tier || '未确认'}`);
console.log(`预算估算: 底图 ${effBg} 张 + 动帧/前景 ${effActor} 帧 (复用 ${reusedActorFrames} 帧) -> GPU 约 ${gpuMin} 分钟 | 1080p 渲染约 ${renderSec} 秒`);
if (painted && framingSeq.length) {
  const cnt = {};
  for (const f of framingSeq) cnt[f.framing] = (cnt[f.framing] || 0) + 1;
  console.log(`景别配比: ${Object.entries(cnt).map(([k, v]) => `${k}×${v}`).join(' ')}`);
}

if (warns.length) {
  console.log('\n--- WARN 提示 ---');
  for (const w of warns) console.log(`[WARN] ${w.code} (${w.target}): ${w.msg}`);
}

if (blocks.length) {
  const byCode = {};
  for (const b of blocks) byCode[b.code] = (byCode[b.code] || 0) + 1;
  console.error(`\n--- BLOCK 阻断 (${blocks.length} 项：${Object.entries(byCode).map(([k, v]) => `${k}×${v}`).join(' ')}) ---`);
  for (const b of blocks) console.error(`[BLOCK] ${b.code} (${b.target}): ${b.msg}`);
  process.exit(1);
} else {
  console.log('\n[PLAN PASSED] Gate 1 分镜与预算体检全部通过，允许进入离线生图与编码阶段。');
}
