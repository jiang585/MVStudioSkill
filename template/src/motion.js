// src/motion.js — V2 丝滑运动轨迹（弧长样条 / 连续速度曲线 / 渐细拖尾）+ 双关节解析 IK + 跑步步态 + 延迟跟随
// 所有函数 100% 为时间 t 的纯函数（允许确定性 LUT 缓存，零跨帧状态）。
(() => {
  const clamp01 = x => Math.max(0, Math.min(1, x));

  // ---------- 1. 向心 Catmull-Rom 弧长参数化样条 path(pts, opts) ----------
  // alpha = 0.5（向心参数化）数学上保证绝不产生尖点与自交，彻底消灭拼接 arcPt 带来的 V 形锐角。
  function crPoint(p0, p1, p2, p3, t, alpha = 0.5) {
    const dist = (a, b) => Math.max(1e-4, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const t0 = 0;
    const t1 = t0 + Math.pow(dist(p0, p1), alpha);
    const t2 = t1 + Math.pow(dist(p1, p2), alpha);
    const t3 = t2 + Math.pow(dist(p2, p3), alpha);
    const u = t1 + (t2 - t1) * t;
    const mix = (a, b, ta, tb) => {
      const k = (u - ta) / Math.max(1e-6, tb - ta);
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    };
    const A1 = mix(p0, p1, t0, t1);
    const A2 = mix(p1, p2, t1, t2);
    const A3 = mix(p2, p3, t2, t3);
    const B1 = mix(A1, A2, t0, t2);
    const B2 = mix(A2, A3, t1, t3);
    return mix(B1, B2, t1, t2);
  }

  function path(pts, opts = {}) {
    if (!Array.isArray(pts) || pts.length < 2) throw new Error('path(pts) 至少需要 2 个点');
    const alpha = opts.kind === 'uniform' ? 0 : opts.kind === 'chordal' ? 1 : 0.5;
    const closed = !!opts.closed;
    const samplesPerSeg = opts.samplesPerSeg || 32;

    // 构造首尾幽灵控制点
    const P = pts.map(p => [Number(p[0]), Number(p[1])]);
    const n = P.length;
    const getPt = (i) => {
      if (closed) return P[((i % n) + n) % n];
      if (i < 0) return [P[0][0] * 2 - P[1][0], P[0][1] * 2 - P[1][1]];
      if (i >= n) return [P[n - 1][0] * 2 - P[n - 2][0], P[n - 1][1] * 2 - P[n - 2][1]];
      return P[i];
    };

    const segCount = closed ? n : n - 1;
    const rawPts = [];
    for (let i = 0; i < segCount; i++) {
      const p0 = getPt(i - 1), p1 = getPt(i), p2 = getPt(i + 1), p3 = getPt(i + 2);
      const count = i === segCount - 1 ? samplesPerSeg : samplesPerSeg;
      for (let k = 0; k < count; k++) rawPts.push(crPoint(p0, p1, p2, p3, k / samplesPerSeg, alpha));
    }
    rawPts.push(closed ? P[0] : P[n - 1]);

    // 预建弧长查找表
    const cumLen = new Float64Array(rawPts.length);
    for (let i = 1; i < rawPts.length; i++) {
      cumLen[i] = cumLen[i - 1] + Math.hypot(rawPts[i][0] - rawPts[i - 1][0], rawPts[i][1] - rawPts[i - 1][1]);
    }
    const totalLen = Math.max(1e-6, cumLen[cumLen.length - 1]);

    function at(s) {
      const target = clamp01(s) * totalLen;
      let lo = 0, hi = cumLen.length - 1;
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1;
        if (cumLen[mid] <= target) lo = mid; else hi = mid;
      }
      const span = Math.max(1e-6, cumLen[hi] - cumLen[lo]);
      const f = (target - cumLen[lo]) / span;
      return [
        rawPts[lo][0] + (rawPts[hi][0] - rawPts[lo][0]) * f,
        rawPts[lo][1] + (rawPts[hi][1] - rawPts[lo][1]) * f,
      ];
    }

    function tangent(s) {
      const eps = 0.002;
      const a = at(Math.max(0, s - eps));
      const b = at(Math.min(1, s + eps));
      const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
      return [dx / d, dy / d];
    }

    return { at, tangent, length: totalLen, points: rawPts };
  }

  // ---------- 2. 连续速度时间曲线 motion(t, keys, opts) — Fritsch-Carlson 单调三次插值 ----------
  // 中间关键帧速度连续且不归零；只有起止端可 ease，或显式 { hold: true } 才停顿。
  function evalScalarSpline(t, ts, vs, holds, endsEase) {
    const n = ts.length;
    if (n === 1 || t <= ts[0]) return vs[0];
    if (t >= ts[n - 1]) return vs[n - 1];

    // 计算各段斜率 d[i]
    const h = new Float64Array(n - 1);
    const d = new Float64Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      h[i] = Math.max(1e-6, ts[i + 1] - ts[i]);
      d[i] = (vs[i + 1] - vs[i]) / h[i];
    }

    // 计算每个节点的切线斜率 m[i]
    const m = new Float64Array(n);
    m[0] = endsEase || holds[0] ? 0 : d[0];
    m[n - 1] = endsEase || holds[n - 1] ? 0 : d[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (holds[i] || d[i - 1] * d[i] <= 0) {
        m[i] = 0;
      } else {
        // 加权调和均值（Fritsch-Carlson），保单调且中间速度连续不为 0
        const w1 = 2 * h[i] + h[i - 1];
        const w2 = h[i] + 2 * h[i - 1];
        m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
      }
    }

    // 找所在区间做三次 Hermite 求值
    let i = 0;
    while (i < n - 2 && t >= ts[i + 1]) i++;
    const u = (t - ts[i]) / h[i];
    const u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    return h00 * vs[i] + h10 * h[i] * m[i] + h01 * vs[i + 1] + h11 * h[i] * m[i + 1];
  }

  function motion(t, keys, opts = {}) {
    if (!keys || !keys.length) return 0;
    const endsEase = opts.ends !== 'linear';
    const ts = keys.map(k => Number(k[0]));
    const holds = keys.map(k => Boolean(k[2]?.hold));
    const firstVal = keys[0][1];
    if (Array.isArray(firstVal)) {
      return firstVal.map((_, dim) => evalScalarSpline(t, ts, keys.map(k => Number(k[1][dim])), holds, endsEase));
    }
    return evalScalarSpline(t, ts, keys.map(k => Number(k[1])), holds, endsEase);
  }

  // ---------- 3. 渐细柔光拖尾 trail(g, f, P, sOf, opts) ----------
  function trail(g, f, P, sOf, o = {}) {
    const secs = o.secs ?? 0.65;
    const samples = Math.max(8, o.samples ?? 26);
    const w0 = o.w0 ?? 10;
    const w1 = o.w1 ?? 0.5;
    const wobble = o.wobble ?? 3.5;
    const col = o.color || f.S.color('light');
    const glowAmt = o.glow ?? 0.75;
    const dt = secs / (samples - 1);

    const pts = [];
    for (let i = 0; i < samples; i++) {
      const ti = f.t - i * dt;
      const si = clamp01(typeof sOf === 'function' ? sOf(ti) : sOf);
      const p = P.at(si);
      const tan = P.tangent(si);
      const nx = -tan[1], ny = tan[0];
      // 按弧长连续计算微幅波动（整条路径无断层）
      const wob = wobble * Math.sin(si * 24 - f.t * 4.5) * (i / samples);
      pts.push({ x: p[0] + nx * wob, y: p[1] + ny * wob, nx, ny, u: i / (samples - 1) });
    }

    // 过滤重叠点
    const valid = pts.filter((p, idx) => idx === 0 || Math.hypot(p.x - pts[idx - 1].x, p.y - pts[idx - 1].y) > 0.4);
    if (valid.length < 3) return;

    const buildRibbon = (scaleW) => {
      const L = [], R = [];
      for (let i = 0; i < valid.length; i++) {
        const p = valid[i];
        const half = (w0 * (1 - p.u) + w1 * p.u) * 0.5 * scaleW * Math.sin(Math.min(1, (1 - p.u) * 5) * Math.PI * 0.5);
        L.push([p.x + p.nx * half, p.y + p.ny * half]);
        R.push([p.x - p.nx * half, p.y - p.ny * half]);
      }
      return L.concat(R.reverse());
    };

    const drawPoly = (poly) => {
      g.beginPath();
      g.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]);
      g.closePath();
      g.fill();
    };

    const head = valid[0], tail = valid[valid.length - 1];
    g.save();
    // 柔光外晕（加法混合）
    if (glowAmt > 0.05) {
      g.globalCompositeOperation = 'lighter';
      for (const [mul, a] of [[2.8, 0.14 * glowAmt], [1.7, 0.28 * glowAmt]]) {
        const gr = g.createLinearGradient(head.x, head.y, tail.x, tail.y);
        gr.addColorStop(0, f.S.alpha(col, a));
        gr.addColorStop(0.65, f.S.alpha(col, a * 0.35));
        gr.addColorStop(1, f.S.alpha(col, 0));
        g.fillStyle = gr;
        drawPoly(buildRibbon(mul));
      }
    }
    // 核心实色渐细光带
    g.globalCompositeOperation = 'source-over';
    const grCore = g.createLinearGradient(head.x, head.y, tail.x, tail.y);
    grCore.addColorStop(0, f.S.alpha(col, 0.92));
    grCore.addColorStop(0.55, f.S.alpha(col, 0.48));
    grCore.addColorStop(1, f.S.alpha(col, 0));
    g.fillStyle = grCore;
    drawPoly(buildRibbon(1.0));
    g.restore();
  }

  // ---------- 4. 延迟跟随链 followChain(t, anchorFn, opts)（发丝/衣摆/丝带，纯函数） ----------
  function followChain(t, anchorFn, o = {}) {
    const count = o.count ?? 6;
    const delay = o.delay ?? 0.042;
    const dragX = o.dragX ?? -8;
    const dragY = o.dragY ?? 6;
    const waveAmp = o.waveAmp ?? 3;
    const pts = [];
    for (let i = 0; i < count; i++) {
      const k = i / Math.max(1, count - 1);
      const base = anchorFn(t - i * delay);
      const flutter = Math.sin(t * 7.5 - i * 0.9) * waveAmp * k;
      pts.push([base[0] + dragX * k, base[1] + dragY * k + flutter]);
    }
    return pts;
  }

  // ---------- 5. 两段解析 IK + 四阶段跑步步态 rig() / gait() / drawFigure() ----------
  function solveIK2(root, target, L1, L2, bendSign = 1) {
    const dx = target[0] - root[0], dy = target[1] - root[1];
    const maxReach = (L1 + L2) * 0.985; // 永不完全拉直，保持自然微弯
    const minReach = Math.abs(L1 - L2) + 0.05 * (L1 + L2);
    const d = Math.max(minReach, Math.min(maxReach, Math.hypot(dx, dy) || 1e-4));
    const baseAngle = Math.atan2(dy, dx);
    const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
    const angleA = Math.acos(cosA);
    const a1 = baseAngle + bendSign * angleA;
    const mid = [root[0] + Math.cos(a1) * L1, root[1] + Math.sin(a1) * L1];
    const end = [root[0] + (dx / Math.max(1e-4, Math.hypot(dx, dy))) * d, root[1] + (dy / Math.max(1e-4, Math.hypot(dx, dy))) * d];
    // 计算关节弯曲角（度，0 = 笔直，> 0 = 弯曲角度）
    const v1x = root[0] - mid[0], v1y = root[1] - mid[1];
    const v2x = end[0] - mid[0], v2y = end[1] - mid[1];
    const cosJ = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / Math.max(1e-4, Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y))));
    const bendDeg = 180 - (Math.acos(cosJ) * 180) / Math.PI;
    return { root, mid, end, bendDeg };
  }

  function gait(t, o = {}) {
    const kind = o.kind || 'run';
    const dir = o.dir ?? 1; // +1 向右跑, -1 向左跑
    const speed = o.speed ?? (kind === 'walk' ? 0.6 : 1.0);
    const cadence = o.cadence ?? (kind === 'walk' ? 1.8 : 2.8); // 步频（周期/秒）
    const stride = o.stride ?? (kind === 'walk' ? 0.65 : 1.05);
    const ph = ((t * cadence + (o.phase || 0)) % 1 + 1) % 1;
    const rad = ph * Math.PI * 2;

    // 单腿 4 阶段（触地 0..0.15 -> 下压 0.15..0.35 -> 蹬伸 0.35..0.5 -> 摆动高抬膝 0.5..1.0）
    const footCurve = (p) => {
      const q = ((p % 1) + 1) % 1;
      if (q < 0.45) {
        // 支撑相：脚贴地向后蹬
        const k = q / 0.45;
        return { x: dir * stride * (0.52 - 1.05 * k), y: 0 };
      }
      // 摆动相：后勾脚跟 -> 前摆高抬膝 -> 准备触地
      const k = (q - 0.45) / 0.55;
      const lift = kind === 'walk' ? 0.24 : 0.48;
      const fx = dir * stride * (-0.53 + 1.05 * ease(k));
      const fy = -Math.sin(k * Math.PI) * lift * (0.7 + 0.5 * Math.sin(k * Math.PI * 0.8));
      return { x: fx, y: fy };
    };

    const footL = footCurve(ph);
    const footR = footCurve(ph + 0.5);
    // 骨盆上下起伏：每个步态周期两次最低点（双腿下压相）与两次腾空最高点
    const bobAmp = kind === 'walk' ? 0.08 : 0.17;
    const pelvisY = -Math.cos(rad * 2 - 0.5) * bobAmp;
    // 躯干前倾随速度与腾空相动态变化（绝非常数）
    const leanDeg = dir * ((kind === 'walk' ? 5 : 14) * speed + 4.5 * Math.sin(rad * 2));
    // 手臂反向摆动相位
    const armSwingL = -Math.sin(rad) * (kind === 'walk' ? 0.45 : 0.95);
    const armSwingR = Math.sin(rad) * (kind === 'walk' ? 0.45 : 0.95);

    return { kind, dir, speed, phase: ph, footL, footR, pelvisY, leanDeg, armSwingL, armSwingR };
  }

  function rig(o = {}) {
    const u = o.unit ?? 20;
    const child = o.proportions === 'child';
    const thigh = u * (child ? 1.55 : 2.1);
    const shin = u * (child ? 1.50 : 2.05);
    const torsoH = u * (child ? 2.15 : 2.7);
    const upperArm = u * (child ? 1.15 : 1.55);
    const foreArm = u * (child ? 1.10 : 1.45);
    const headR = u * (child ? 0.95 : 0.88);
    const totalH = thigh + shin + torsoH + headR * 2;

    function solve(x, groundY, G, extra = {}) {
      const dir = G.dir ?? 1;
      const leanRad = (G.leanDeg * Math.PI) / 180;
      const legReach = thigh + shin;
      const hip = [x, groundY - legReach * 0.90 + G.pelvisY * u];
      const shoulder = [hip[0] + Math.sin(leanRad) * torsoH, hip[1] - Math.cos(leanRad) * torsoH];
      const neck = [shoulder[0] + Math.sin(leanRad * 0.5) * u * 0.35, shoulder[1] - Math.cos(leanRad * 0.5) * u * 0.35];
      const head = [neck[0] + Math.sin(leanRad * 0.2) * headR * 0.85, neck[1] - headR * 0.95];

      const fLTarget = [x + G.footL.x * legReach * 0.55, groundY + G.footL.y * legReach * 0.65];
      const fRTarget = [x + G.footR.x * legReach * 0.55, groundY + G.footR.y * legReach * 0.65];

      // 膝盖朝跑步方向弯曲（screen y 向下，向右跑时 knee 向前弯 bendSign = -1）
      const kneeSign = dir >= 0 ? -1 : 1;
      const elbowSign = -kneeSign;
      const legL = solveIK2(hip, fLTarget, thigh, shin, kneeSign);
      const legR = solveIK2(hip, fRTarget, thigh, shin, kneeSign);

      const defHandL = [shoulder[0] + dir * G.armSwingL * (upperArm + foreArm) * 0.65, shoulder[1] + (upperArm + foreArm) * 0.58 - Math.abs(G.armSwingL) * u * 0.45];
      const defHandR = [shoulder[0] + dir * G.armSwingR * (upperArm + foreArm) * 0.65, shoulder[1] + (upperArm + foreArm) * 0.58 - Math.abs(G.armSwingR) * u * 0.45];

      const armL = solveIK2(shoulder, extra.handLTarget || defHandL, upperArm, foreArm, elbowSign);
      const armR = solveIK2(shoulder, extra.handRTarget || extra.handTarget || defHandR, upperArm, foreArm, elbowSign);

      return {
        id: extra.id || o.id || 'rig',
        u, dir, totalH, headR, leanDeg: G.leanDeg, pelvisY: hip[1],
        hip, shoulder, neck, head, legL, legR, armL, armR,
      };
    }

    return { solve, totalH, u };
  }

  function drawLimbRibbon(g, j, wRoot, wMid, wEnd, col) {
    const pts = through([j.root, j.mid, j.end], 6);
    const L = [], R = [];
    for (let i = 0; i < pts.length; i++) {
      const k = i / Math.max(1, pts.length - 1);
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
      const w = (k < 0.5 ? lerp(wRoot, wMid, k * 2) : lerp(wMid, wEnd, (k - 0.5) * 2)) * 0.5;
      L.push([pts[i][0] - (dy / d) * w, pts[i][1] + (dx / d) * w]);
      R.push([pts[i][0] + (dy / d) * w, pts[i][1] - (dx / d) * w]);
    }
    const poly = L.concat(R.reverse());
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]);
    g.closePath();
    g.fill();
  }

  function drawFigure(g, f, J, o = {}) {
    const col = o.color || f.S.color('light');
    const farCol = o.farColor || f.S.mix(col, f.S.color('main', 0), 0.25);
    const u = J.u;

    g.save();
    if (o.glow) {
      g.shadowColor = o.glowColor || f.S.alpha(col, 0.55);
      g.shadowBlur = u * (o.glow === true ? 1.1 : o.glow);
    }
    // 远侧手臂与远侧腿
    drawLimbRibbon(g, J.armL, u * 0.58, u * 0.44, u * 0.32, farCol);
    drawLimbRibbon(g, J.legL, u * 0.78, u * 0.56, u * 0.36, farCol);

    // 有机躯干（微弧腰线 + 衣摆，不是硬矩形）
    const dx = J.shoulder[0] - J.hip[0], dy = J.shoulder[1] - J.hip[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const wTop = u * 0.72, wBot = u * (o.coat ? 1.05 : 0.68);
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(J.shoulder[0] - nx * wTop, J.shoulder[1] - ny * wTop);
    g.quadraticCurveTo(
      (J.shoulder[0] + J.hip[0]) * 0.5 - nx * wTop * 0.85,
      (J.shoulder[1] + J.hip[1]) * 0.5 - ny * wTop * 0.85,
      J.hip[0] - nx * wBot, J.hip[1] - ny * wBot
    );
    g.lineTo(J.hip[0] + nx * wBot, J.hip[1] + ny * wBot);
    g.quadraticCurveTo(
      (J.shoulder[0] + J.hip[0]) * 0.5 + nx * wTop * 0.85,
      (J.shoulder[1] + J.hip[1]) * 0.5 + ny * wTop * 0.85,
      J.shoulder[0] + nx * wTop, J.shoulder[1] + ny * wTop
    );
    g.closePath();
    g.fill();

    // 近侧腿与近侧手臂
    drawLimbRibbon(g, J.legR, u * 0.82, u * 0.58, u * 0.38, col);
    drawLimbRibbon(g, J.armR, u * 0.62, u * 0.46, u * 0.34, col);

    // 颅骨 + 下颌侧脸剪影（替代机械正圆）
    const r = J.headR, d = J.dir;
    g.fillStyle = col;
    g.beginPath();
    g.ellipse(J.head[0], J.head[1] - r * 0.06, r * 0.96, r * 1.02, -d * 0.08, 0, TAU);
    g.fill();
    g.beginPath();
    g.moveTo(J.head[0] + d * r * 0.72, J.head[1] + r * 0.15);
    g.quadraticCurveTo(J.head[0] + d * r * 1.08, J.head[1] + r * 0.45, J.head[0] + d * r * 0.52, J.head[1] + r * 0.96);
    g.lineTo(J.head[0] - d * r * 0.35, J.head[1] + r * 0.82);
    g.closePath();
    g.fill();

    // 延迟跟随发尾（若传入 hairAnchorFn）
    if (o.hairAnchor) {
      const hPts = followChain(f.t, o.hairAnchor, { count: 6, delay: 0.04, dragX: -d * u * 1.35, dragY: u * 0.45, waveAmp: u * 0.28 });
      const poly = ribbon(hPts, u * 0.68, u * 0.08);
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]);
      g.closePath();
      g.fill();
    }
    g.restore();

    // 上报骨骼与包围盒遥测（供 --audit 检测停顿/折角/木偶腿）
    f.tag(J.id, [J.hip[0] - u * 2.5, J.head[1] - J.headR, u * 5, J.totalH]);
    if (typeof f.reportRig === 'function') {
      f.reportRig(J.id, {
        kneeL: J.legL.bendDeg,
        kneeR: J.legR.bendDeg,
        pelvisY: J.pelvisY,
        totalH: J.totalH,
        leanDeg: Math.abs(J.leanDeg),
      });
    }
  }

  window.MV_MOTION = { path, motion, trail, followChain, rig, gait, solveIK2, drawFigure };
  window.path = path;
  window.motion = motion;
  window.trail = trail;
  window.followChain = followChain;
  window.rig = rig;
  window.gait = gait;
  window.drawFigure = drawFigure;
})();
