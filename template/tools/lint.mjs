// tools/lint.mjs — V4 L1 静态检查器（技术安全底线 + 绘画 MV 代码绘图/自编文字/废止转场硬阻断）
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import * as acorn from 'acorn';

const PROJECT_DIR = process.cwd();
const P5_GLOBALS = new Set([
  'line', 'text', 'color', 'scale', 'rect', 'ellipse', 'circle', 'triangle', 'quad', 'arc', 'point',
  'fill', 'noFill', 'stroke', 'noStroke', 'strokeWeight', 'rotate', 'translate', 'push', 'pop',
  'background', 'clear', 'image', 'loadImage', 'createCanvas', 'createGraphics', 'redraw', 'loop', 'noLoop',
  'random', 'randomSeed', 'noise', 'noiseSeed', 'map', 'dist', 'lerp', 'bezier', 'curve',
  'width', 'height', 'frameCount', 'OVERLAY', 'BLEND', 'ADD', 'MULTIPLY', 'SCREEN', 'WEBGL', 'PI', 'HALF_PI',
]);

const PATH_DRAW_OPS = new Set(['moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'arc', 'arcTo', 'ellipse', 'roundRect', 'rect']);
const PAINT_OPS = new Set(['fill', 'stroke', 'fillRect', 'strokeRect']);
const ORGANIC_PATH_OPS = new Set(['lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'arcTo']);
// V4：绘画 MV 中禁止的代码笔刷/形状 API（引擎 helper 与 p5.brush）
const CODE_BRUSH_FNS = new Set(['paint', 'inkLine', 'ink', 'skyWash', 'bandPts', 'ellPts', 'rrPts', 'starPts', 'heartPts', 'rectPts', 'ribbon', 'drawFigure']);
// V4：绘画 MV 中禁止的代码模式 kit
const CODE_MODE_KIT_RE = /^(vinyl|visualizer|kinetic|kineticType|kinetic_type|spectrum|waveform|bars|typography|rig)$/i;
const CODE_MODES = new Set(['vinyl', 'visualizer', 'kinetic_type', 'lyrics', 'spectrum', 'waveform', 'typography', 'rig', 'code']);
const BANNED_TRANSITIONS = new Set(['carry', 'push', 'bloom', 'flashCut', 'flash', 'match', 'curtain', 'iris', 'zoom', 'whip', 'maskWipe', 'wipe']);

const errors = [];
const warnings = [];
const addErr = (file, line, col, code, msg, hint) => errors.push({ file, line, col, code, msg, hint });
const addWarn = (file, line, col, code, msg, hint) => warnings.push({ file, line, col, code, msg, hint });

// 检测是否为 hybrid 项目
let isHybridProject = false;
const cfgPath = resolve(PROJECT_DIR, 'src/config.js');
if (existsSync(cfgPath)) {
  const cfgTxt = readFileSync(cfgPath, 'utf8');
  isHybridProject = /assets\s*:\s*['"]hybrid['"]/.test(cfgTxt);
}
// V4：绘画 MV 判定（hybrid 工程默认 painted，除非 shots.plan.json 由用户明确声明 visual:"graphic"）
let isPainted = isHybridProject;

// 读取可选 shots.plan.json 用于核对 SHOT_PLAN_MISMATCH
const planPath = resolve(PROJECT_DIR, 'shots.plan.json');
let planShots = null;
if (existsSync(planPath)) {
  try {
    const pj = JSON.parse(readFileSync(planPath, 'utf8'));
    if (Array.isArray(pj.shots)) planShots = new Map(pj.shots.map(s => [s.id, s]));
    if (pj.visual === 'graphic') isPainted = false;
    else if (pj.visual === 'painted') isPainted = true;
  } catch (e) {
    addErr('shots.plan.json', 1, 0, 'PLAN_SYNTAX', `shots.plan.json JSON 语法错误: ${e.message}`, '请修复 shots.plan.json 后重跑 tools/plan_check.mjs。');
  }
} else if (isHybridProject) {
  addWarn('shots.plan.json', 1, 0, 'PLAN_MISSING', 'Hybrid 工程缺少 shots.plan.json（V3 新项目必须先写 shots.plan.json 并过 tools/plan_check.mjs）', '运行 node tools/plan_check.mjs 完成 Gate 1 分镜与预算体检。');
}

function walk(node, fn, parent = null) {
  if (!node || typeof node !== 'object') return;
  fn(node, parent);
  for (const k of Object.keys(node)) {
    if (k === 'loc' || k === 'start' || k === 'end') continue;
    const v = node[k];
    if (Array.isArray(v)) v.forEach(item => walk(item, fn, node));
    else if (v && typeof v.type === 'string') walk(v, fn, node);
  }
}

function getNumericLiteral(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'number') return node.value;
  if (node.type === 'UnaryExpression' && node.operator === '-' && node.argument?.type === 'Literal' && typeof node.argument.value === 'number') {
    return -node.argument.value;
  }
  return null;
}

let totalPoseCalls = 0;
let totalBgDrawCalls = 0;
const foundCodeShots = new Map();

function lintJsFile(absPath, isScene = false) {
  const rel = relative(PROJECT_DIR, absPath).replace(/\\/g, '/');
  const code = readFileSync(absPath, 'utf8');
  const lines = code.split(/\r?\n/);

  let ast;
  try {
    ast = acorn.parse(code, { ecmaVersion: 2022, sourceType: 'script', locations: true });
  } catch (e) {
    addErr(rel, e.loc?.line || 1, e.loc?.column || 0, 'S01_SYNTAX', e.message, '请修复 JavaScript 语法错误后再渲染。');
    return;
  }

  for (const stmt of ast.body) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id && P5_GLOBALS.has(stmt.id.name)) {
      addErr(rel, stmt.loc.start.line, stmt.loc.start.column, 'S02_P5_GLOBAL',
        `顶层定义了与 p5 全局同名的函数 "${stmt.id.name}"`,
        '请将整个场景文件包裹在 (() => { ... })() 中，或改用其他函数名。');
    }
    if (stmt.type === 'VariableDeclaration') {
      for (const decl of stmt.declarations) {
        if (decl.id?.type === 'Identifier' && P5_GLOBALS.has(decl.id.name)) {
          addErr(rel, decl.loc.start.line, decl.loc.start.column, 'S02_P5_GLOBAL',
            `顶层定义了与 p5 全局同名的变量 "${decl.id.name}"`,
            '请包裹在 IIFE (() => { ... })() 中，或更换变量名。');
        }
      }
    }
  }

  let beginP5 = 0, endP5 = 0, arcPtCount = 0, rawStrokeCount = 0, rectPtsInBrush = 0;

  // V4：tracks([...]) 内的 mode:'lyrics' 歌词轨道是合法的（按 LRC 时间轴叠字）；shots([...]) 内才是画面
  const trackRanges = [];
  walk(ast, n => {
    if (n.type === 'CallExpression' && n.callee?.type === 'Identifier' && n.callee.name === 'tracks' && n.arguments[0]) trackRanges.push([n.arguments[0].start, n.arguments[0].end]);
  });
  const inTracks = n => trackRanges.some(([a, b]) => n.start >= a && n.end <= b);

  walk(ast, (node, parent) => {
    const lineNo = node.loc?.start?.line || 1;
    const lineText = lines[lineNo - 1] || '';
    const allowNondet = lineText.includes('@allow-nondet');

    // 检查 shots([...]) 与 shots.plan.json 一致性
    if (isScene && node.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'shots' && node.arguments[0]?.type === 'ArrayExpression') {
      for (const el of node.arguments[0].elements) {
        if (!el || el.type !== 'ObjectExpression') continue;
        let sid = null, dur = null;
        for (const prop of el.properties) {
          const k = prop.key?.name || prop.key?.value;
          if (k === 'id' && prop.value?.type === 'Literal') sid = String(prop.value.value);
          if (k === 'dur') dur = getNumericLiteral(prop.value);
        }
        if (sid) foundCodeShots.set(sid, { dur, file: rel, line: el.loc?.start?.line || lineNo });
      }
    }

    // V4 shots([...]) 中的代码模式与废止转场
    if (isScene && isPainted && node.type === 'Property' && parent?.type === 'ObjectExpression') {
      const k = node.key?.name || node.key?.value;
      const isLyricTrack = k === 'mode' && node.value?.value === 'lyrics' && inTracks(node);
      if (k === 'mode' && node.value?.type === 'Literal' && CODE_MODES.has(String(node.value.value)) && !isLyricTrack) {
        addErr(rel, lineNo, 0, 'CODE_MODE_IN_ART', `绘画 MV 中出现代码模式镜头 mode:"${node.value.value}"`,
          '黑胶/声波/排版/rig 不得充当画面；改为 ComfyUI 绘制的空镜微动、细节特写或多帧演员镜头。');
      }
      if (k === 'out' && node.value?.type === 'ObjectExpression') {
        const props = Object.fromEntries(node.value.properties.filter(p => p.key).map(p => [p.key.name || p.key.value, p.value]));
        const tv = props.type?.type === 'Literal' ? String(props.type.value) : null;
        if (tv && BANNED_TRANSITIONS.has(tv)) {
          addErr(rel, lineNo, 0, 'BANNED_TRANSITION', `转场 out.type:"${tv}" 已废止（硬甩/闪白/匹配缩放/色带幕布）`,
            '改用 occlude（carrier:"asset:<抠图前景>"）/ spread（双底图锚点扩散）/ evolve / matte（mask:"asset:<灰度图>"）/ cut / dissolve。');
        }
        if (tv === 'occlude' && !(props.carrier?.type === 'Literal' && /^asset:/.test(String(props.carrier.value)))) {
          addErr(rel, lineNo, 0, 'BANNED_TRANSITION', 'occlude 转场的 carrier 必须是 "asset:<ComfyUI 抠图前景 id>"（禁止代码函数画椭圆/色带）',
            '用 comfy_asset 生成 kind:"fg-occluder" 的枝叶/帘/花瓣/雾/门框素材，再写 carrier:"asset:fg_xxx"。');
        }
        if (tv === 'matte' && !(props.mask?.type === 'Literal' && /^asset:/.test(String(props.mask.value)))) {
          addErr(rel, lineNo, 0, 'BANNED_TRANSITION', 'matte 转场的 mask 必须是 "asset:<ComfyUI 灰度遮罩 id>"（禁止程序噪声/墨晕色带）',
            '生成 kind:"matte-mask" 的水洗/墨晕/雾灰度图，或改用 spread。');
        }
      }
    }

    // V4 CODE_DRAWING：绘画 MV 中，fallback 以外的任何 Canvas 路径绘制/填充/描边都视为代码画画面元素（不再有函数名白名单）
    if (isScene && isPainted && (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')) {
      let fnName = node.id?.name || '';
      if (!fnName && parent?.type === 'Property') fnName = parent.key?.name || parent.key?.value || '';
      if (!fnName && parent?.type === 'VariableDeclarator') fnName = parent.id?.name || '';
      const isFallback = fnName === 'fallback';
      const headerContext = lines.slice(Math.max(0, lineNo - 3), lineNo).join('\n') + '\n' + lineText;
      const fxAnno = headerContext.match(/@fx:\s*(glow|dust|haze|bokeh|shadow|lightwrap)/i);
      const legacyAnno = /@code-prop:/i.test(headerContext);
      const isTopLevelFn = node.type !== 'ArrowFunctionExpression' || parent?.type === 'VariableDeclarator';

      if (!isFallback && isTopLevelFn && (fnName || node.type !== 'ArrowFunctionExpression')) {
        let pathOps = 0, organic = 0, paintOps = 0, textOps = 0, isMask = false, hasAsset = false;
        const scanFn = (n, p) => {
          if (!n || typeof n !== 'object') return;
          if (n !== node.body && (n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression' || n.type === 'FunctionDeclaration')) {
            const pk = p?.type === 'Property' ? (p.key?.name || p.key?.value) : null;
            if (pk === 'fallback') return;       // fallback 是素材缺失时的兜底
            if (p?.type === 'VariableDeclarator' || n.type === 'FunctionDeclaration') return; // 嵌套命名函数单独统计
          }
          if (n.type === 'Literal' && typeof n.value === 'string' && /^destination-(in|out)$/.test(n.value)) isMask = true;
          if (n.type === 'CallExpression' && n.callee?.type === 'MemberExpression' && n.callee.property?.type === 'Identifier') {
            const prop = n.callee.property.name;
            if (PATH_DRAW_OPS.has(prop)) pathOps++;
            if (ORGANIC_PATH_OPS.has(prop)) organic++;
            if (PAINT_OPS.has(prop)) paintOps++;
            if (prop === 'fillText' || prop === 'strokeText') textOps++;
            if (prop === 'asset' || prop === 'pose' || prop === 'plate' || prop === 'spread' || prop === 'drawImage') hasAsset = true;
          }
          for (const k of Object.keys(n)) {
            if (k === 'loc' || k === 'start' || k === 'end') continue;
            const v = n[k];
            if (Array.isArray(v)) v.forEach(item => scanFn(item, n));
            else if (v && typeof v.type === 'string') scanFn(v, n);
          }
        };
        scanFn(node.body, node);
        const label = fnName || '(匿名函数)';
        const lyricRenderer = textOps > 0 && /f\.L\.|L\.active\(|charProgress\(/.test(code.slice(node.start, node.end));
        if (paintOps > 0 && (pathOps > 0 || paintOps >= 2) && !lyricRenderer) {
          if (isMask && hasAsset) {
            // 遮罩合成（destination-in/out 作用于位图）：允许，但推荐改用引擎 f.spread()/转场
            addWarn(rel, lineNo, 0, 'CODE_MASK', `"${label}()" 用代码路径做位图遮罩（${pathOps} 次路径）`, '优先改用引擎 f.spread(idA, idB, p, {origin}) 或 out:{type:"spread"}，避免项目内重复造轮子。');
          } else if (fxAnno && organic === 0) {
            addWarn(rel, lineNo, 0, 'CODE_FX', `"${label}()" 声明为 @fx:${fxAnno[1]} 的代码氛围光效`, 'V4 只允许极克制的局部辉光/空气尘；不得画环、带、波纹、几何日。');
          } else if (fxAnno && organic > 0) {
            addErr(rel, lineNo, 0, 'CODE_DRAWING', `"${label}()" 声明 @fx:${fxAnno[1]} 却含 ${organic} 次有机路径（lineTo/bezier），属于代码画形状`, '光效只能是径向渐变辉光；具象或装饰形状必须由 ComfyUI 绘制。');
          } else {
            addErr(rel, lineNo, 0, 'CODE_DRAWING',
              `绘画 MV 中 "${label}()" 用 Canvas 画画面元素（路径 ${pathOps} 次 + 填充/描边 ${paintOps} 次）${legacyAnno ? '；V4 已取消 @code-prop 豁免' : ''}`,
              '背景/道具/前景/角色/装饰（声波、圆环、丝带、几何日、均匀圆点粒子）一律由 ComfyUI 绘制并抠图；代码只允许位移/多帧驱动/双底图扩散/@fx 局部辉光与空气尘/歌词。');
          }
        }
        const readsLyrics = /f\.L\.|L\.active\(|charProgress\(/.test(code.slice(node.start, node.end));
        if (textOps > 0 && !/@title-card/.test(headerContext) && !readsLyrics) {
          addErr(rel, lineNo, 0, 'NON_LYRIC_TEXT', `"${label}()" 在画面上绘制文字（fillText/strokeText ${textOps} 次）`,
            '歌词只走引擎 lyrics 轨道（按 LRC 时间轴）；片名/片尾卡在函数上方加 // @title-card；禁止自编标语与提前展示歌词。');
        }
      }
    }

    // V4：禁用代码模式 kit（MV.kit.vinyl / visualizer / kinetic_type / lyrics …，调用或解构均算）
    if (isScene && isPainted && node.type === 'MemberExpression' && node.property?.type === 'Identifier') {
      const obj = node.object;
      const isKit = (obj?.type === 'MemberExpression' && obj.property?.name === 'kit') || (obj?.type === 'Identifier' && obj.name === 'kit');
      const pn = node.property.name;
      if (isKit && (CODE_MODE_KIT_RE.test(pn) || (pn === 'lyrics' && !inTracks(node)))) {
        addErr(rel, lineNo, node.loc.start.column, 'CODE_MODE_IN_ART', `绘画 MV 中使用代码模式 kit.${pn}`,
          pn === 'lyrics' ? '整屏歌词排版不能当画面；歌词只走 lyrics 轨道叠在绘画镜头上。' : '黑胶/声波/频谱/排版不能充当画面；改为 ComfyUI 绘制镜头。');
      }
    }

    // V4：禁用代码笔刷
    if (isScene && isPainted && node.type === 'CallExpression') {
      if (node.callee.type === 'Identifier' && CODE_BRUSH_FNS.has(node.callee.name) && !lineText.includes('@fallback')) {
        const inFallback = lines.slice(Math.max(0, lineNo - 6), lineNo).join('\n').match(/fallback\s*[:(=]/);
        if (!inFallback) addErr(rel, lineNo, node.loc.start.column, 'CODE_DRAWING', `绘画 MV 中调用代码笔刷 ${node.callee.name}()`, '水彩/墨线/色带由 ComfyUI 底图承担；仅可在 fallback 中使用。');
      }
      if (node.callee.type === 'MemberExpression' && node.callee.object?.type === 'Identifier' && node.callee.object.name === 'brush') {
        addErr(rel, lineNo, node.loc.start.column, 'CODE_DRAWING', '绘画 MV 中调用 p5.brush 绘制', 'p5.brush 只用于纯代码工程或 fallback。');
      }
      if (node.callee.type === 'Identifier' && node.callee.name === 'text') {
        addErr(rel, lineNo, node.loc.start.column, 'NON_LYRIC_TEXT', 'p5 text() 在画面上绘制文字', '歌词只走 lyrics 轨道；片名/片尾卡加 // @title-card 并用 fillText。');
      }
    }

    if (node.type === 'CallExpression' && !allowNondet) {
      if (node.callee.type === 'MemberExpression' && node.callee.object?.type === 'Identifier' && node.callee.property?.type === 'Identifier') {
        const pair = `${node.callee.object.name}.${node.callee.property.name}`;
        if (pair === 'Math.random' || pair === 'Date.now' || pair === 'performance.now') {
          addErr(rel, lineNo, node.loc.start.column, 'S03_NONDET',
            `禁止在渲染逻辑中调用 ${pair}()（破坏并行渲染确定性）`,
            '请改用 f.rng("key")()、hash(i) 或基于 f.t 的纯函数表达式。');
        }
        if (node.callee.property.name === 'beginP5') beginP5++;
        if (node.callee.property.name === 'endP5') endP5++;
        if (isScene && node.callee.property.name === 'pose') totalPoseCalls++;
        if (isScene && node.callee.property.name === 'asset') {
          const arg0 = node.arguments[0];
          if (arg0?.type === 'Literal' && /^bg_|^ref_/i.test(String(arg0.value))) totalBgDrawCalls++;
        }
        if (isScene && node.callee.property.name === 'stroke' && !lineText.includes('@allow-const-stroke')) {
          rawStrokeCount++;
        }
      }
      if (node.callee.type === 'Identifier') {
        if (node.callee.name === 'requestAnimationFrame') {
          addErr(rel, lineNo, node.loc.start.column, 'S03_NONDET', '禁止调用 requestAnimationFrame()', '由 mv-studio 引擎统一按时间 t 驱动每帧渲染。');
        }
        if (isScene && node.callee.name === 'drawBg') totalBgDrawCalls++;
        if (isScene && node.callee.name === 'arcPt') arcPtCount++;
        if (isScene && node.callee.name === 'rectPts' && !lineText.includes('@allow-rect-edge')) {
          if (/H\s*\*\s*0\.[1-8]/.test(lineText)) rectPtsInBrush++;
        }
      }
    }

    if (node.type === 'NewExpression' && node.callee?.name === 'Date' && node.arguments.length === 0 && !allowNondet) {
      addErr(rel, lineNo, node.loc.start.column, 'S03_NONDET', '禁止调用无参 new Date()（依赖墙钟时间）', '请使用 f.t 计算时间。');
    }

    if (node.type === 'Literal' && typeof node.value === 'string' && /^https?:\/\//i.test(node.value)) {
      addErr(rel, lineNo, node.loc.start.column, 'S04_EXTERNAL_URL',
        `检测到远程外链: ${node.value.slice(0, 60)}`,
        '模板必须零外链，请将资源下载到本地 assets/ 或 fonts/ 目录。');
    }
  });

  // V3 MANUAL_POSE_SWITCH：检测手写 Math.floor(f.lt * k) % n 切图或手写 if (f.lt < ...) poseId = '...'
  if (isScene && isHybridProject) {
    lines.forEach((ln, idx) => {
      if (/@allow-manual-pose/.test(ln)) return;
      if (/Math\.floor\(\s*f\.(?:lt|t)\s*\*\s*[\d.]+\s*\)\s*%\s*\d+/.test(ln) && /['"][a-zA-Z0-9_]+['"]/.test(ln)) {
        addErr(rel, idx + 1, 0, 'MANUAL_POSE_SWITCH',
          '检测到手写 Math.floor(f.lt * k) % n 切换角色/多帧素材 ID（易沦为低频 2 帧眨眼且逃逸审计）',
          '请统一改用 f.pose(baseId, f.lt, { fps, mode, ids/sequence }) 或 { keys, tailLoop }。');
      }
      if (/if\s*\(\s*f\.lt\s*<\s*[\d.]+\s*\)\s*(?:poseId|flickId|handsId|frameId|actId)\s*=\s*['"]/.test(ln)) {
        addErr(rel, idx + 1, 0, 'MANUAL_POSE_SWITCH',
          '检测到手写 if (f.lt < ...) 切换多帧素材 ID',
          'V3 的 f.pose() 已原生支持非均匀时间表 { keys: [[0,"f1"], [0.85,"f2"], ...], tailLoop: {...} }，请改用 f.pose() 以便 L2 精准统计帧率与停滞。');
      }
    });
  }

  if (beginP5 !== endP5) {
    addErr(rel, 1, 0, 'S05_CAM_UNBALANCED',
      `cam.beginP5 (${beginP5} 次) 与 cam.endP5 (${endP5} 次) 数量不匹配`,
      '每个 cam.beginP5(...) 必须在同层结尾配对 cam.endP5()。');
  }
  if (arcPtCount >= 2) {
    addWarn(rel, 1, 0, 'W02_ARCPT_CHAIN',
      `场景内出现 ${arcPtCount} 次 arcPt() 调用，疑似拼接抛物线轨迹（易产生 V 形锐角）`,
      '连续飞行轨迹请改用一条 path([...], {kind:"centripetal"}) + motion() + trail()。');
  }
  if (rectPtsInBrush > 0) {
    addWarn(rel, 1, 0, 'W03_RECTPTS_EDGE',
      `检测到 ${rectPtsInBrush} 处落入画幅内的 rectPts() 色带（易产生横贯水平直边伪影）`,
      '大面积天空/云带/海面请改用 skyWash() 或 bandPts()。');
  }
  if (rawStrokeCount >= 3) {
    addWarn(rel, 1, 0, 'W04_CONST_STROKE',
      `场景内直接调用 Canvas g.stroke() 共 ${rawStrokeCount} 次（恒宽线条易显廉价 SVG 感）`,
      '手绘/有机线条请优先使用压感墨线 ink(g, pts, {w0, w1}) 或混合模式素材。');
  }
}

const studioPath = resolve(PROJECT_DIR, 'studio.html');
let studioHtml = '';
if (existsSync(studioPath)) {
  studioHtml = readFileSync(studioPath, 'utf8');
  studioHtml.split(/\r?\n/).forEach((l, i) => {
    if (/https?:\/\//i.test(l) && !/^\s*<!--/.test(l)) {
      addErr('studio.html', i + 1, 0, 'S04_EXTERNAL_URL', 'studio.html 包含远程外链', '移除外链，改用本地 /vendor/ 或 /fonts/ 资源。');
    }
  });
}

if (existsSync(cfgPath)) lintJsFile(cfgPath, false);

const scenesDir = resolve(PROJECT_DIR, 'src/scenes');
if (existsSync(scenesDir)) {
  for (const f of readdirSync(scenesDir).filter(x => x.endsWith('.js'))) {
    lintJsFile(join(scenesDir, f), true);
    if (studioHtml && !studioHtml.includes(`src/scenes/${f}`)) {
      addWarn(`src/scenes/${f}`, 1, 0, 'W01_UNREGISTERED_SCENE',
        '场景文件未在 studio.html 中通过 <script> 引入',
        `若需启用该场景，请在 studio.html 加入 <script src="/src/scenes/${f}"></script>。`);
    }
  }
}

// 核对 shots.plan.json 与代码 shots() 一致性
if (planShots) {
  for (const [sid, ps] of planShots.entries()) {
    const cs = foundCodeShots.get(sid);
    if (!cs) {
      addErr('shots.plan.json', 1, 0, 'SHOT_PLAN_MISMATCH', `计划中的镜头 "${sid}" 未在 src/scenes/*.js 中实现`, '请同步代码与 shots.plan.json。');
    } else if (cs.dur != null && Math.abs(cs.dur - Number(ps.dur || 0)) > 0.15) {
      addErr(cs.file, cs.line, 0, 'SHOT_PLAN_MISMATCH',
        `镜头 "${sid}" 代码时长 (${cs.dur}s) 与 shots.plan.json (${ps.dur}s) 不一致`,
        '请保持分镜计划与场景代码一致（误差 <= 0.15s）。');
    }
  }
}

// Hybrid 全片零 f.pose() 警示
if (isHybridProject && totalBgDrawCalls >= 3 && totalPoseCalls === 0) {
  addWarn('src/scenes/', 1, 0, 'ZOOM_ONLY_BG',
    `Hybrid 工程调用了 ${totalBgDrawCalls} 次底图绘制但全片 f.pose() 调用为 0（极易退化为静态图慢推 PPT！）`,
    '核心角色/多帧演出请改用 f.pose() 驱动。');
}

const modesDir = resolve(PROJECT_DIR, 'src/modes');
if (existsSync(modesDir)) {
  for (const f of readdirSync(modesDir).filter(x => x.endsWith('.js') && x !== '_template.js' && x !== 'registry.js')) {
    lintJsFile(join(modesDir, f), false);
  }
}

if (warnings.length) {
  console.log('=== L1 Lint 提示（不阻断） ===');
  for (const w of warnings) console.log(`[WARN] ${w.file}:${w.line}:${w.col} [${w.code}] ${w.msg} -> ${w.hint}`);
}

if (errors.length) {
  console.error('\n=== L1 Lint V4 阻断未通过 ===');
  for (const e of errors) console.error(`[ERR]  ${e.file}:${e.line}:${e.col} [${e.code}] ${e.msg}\n       ${e.hint}`);
  process.exit(1);
} else {
  console.log(`L1 Lint 通过（0 条阻断错误${isPainted ? '，绘画 MV 规则已启用' : ''}）。`);
}
