// src/modes/lyrics.js — 歌词滚动 / 逐字卡拉 OK / 竖排诗词原语工具箱（surface: '2d'）
// 替代原 karaoke.js，支持闭式弹簧平滑滚动与三种画幅自适应换行。
(() => {
  function layoutLine(g, text, maxW, fontCss) {
    g.save();
    g.font = fontCss;
    const chars = [...String(text || '')];
    const rows = [];
    let cur = '';
    for (const ch of chars) {
      const next = cur + ch;
      if (cur && g.measureText(next).width > maxW) {
        rows.push(cur);
        cur = ch;
      } else {
        cur = next;
      }
    }
    if (cur) rows.push(cur);
    g.restore();
    return rows.length ? rows : [''];
  }

  function charTimes(line, f) {
    return f.L.charTimes(line);
  }

  // 闭式弹簧歌词滚动偏移（纯函数：每次换行视为一个弹簧事件之和）
  function scrollY(t, lines, lineHeight, damping = 7.5, freq = 13) {
    if (!lines || !lines.length) return 0;
    const events = [[0, 0]];
    for (let i = 0; i < lines.length; i++) {
      events.push([lines[i].start, i * lineHeight]);
    }
    return springTo(t, events, damping, freq);
  }

  function karaokeFill(g, f, text, x, y, progress, o = {}) {
    if (!text) return;
    const size = o.size ?? Math.round(Math.min(f.W, f.H) * 0.052);
    const fontCss = o.font || f.S.font('lyric').css(size);
    const baseCol = o.baseColor || f.S.color('light');
    const fillCol = o.fillColor || f.S.color('accent', 0);
    const barCol = o.barColor ?? f.S.alpha(f.S.isDark() ? f.S.color('ground') : f.S.color('ink'), 0.84);

    g.save();
    g.font = fontCss;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    const total = g.measureText(text).width;
    const padX = size * 0.7;
    const padY = size * 0.42;
    const x0 = x - total / 2;

    if (barCol) {
      const bx = x0 - padX, by = y - size * 0.5 - padY * 0.5;
      const bw = total + padX * 2, bh = size + padY;
      g.fillStyle = barCol;
      if (g.roundRect) { g.beginPath(); g.roundRect(bx, by, bw, bh, bh * 0.35); g.fill(); }
      else g.fillRect(bx, by, bw, bh);
    }

    g.fillStyle = baseCol;
    g.fillText(text, x0, y);

    g.save();
    g.beginPath();
    g.rect(x0 - 2, y - size, total * clamp(progress, 0, 1) + 4, size * 2);
    g.clip();
    g.fillStyle = fillCol;
    g.fillText(text, x0, y);
    g.restore();

    // 可选 pun 梗替换（红笔划掉 from + 金字弹出 to）
    if (o.pun && f.t > o.pun.at) {
      const age = f.t - o.pun.at;
      const idx = text.indexOf(o.pun.from);
      if (idx >= 0) {
        const px = x0 + g.measureText(text.slice(0, idx)).width;
        const pw = g.measureText(o.pun.from).width;
        const k = easeOut(age / 0.25);
        g.strokeStyle = '#D8394E'; g.lineCap = 'round'; g.lineWidth = Math.max(4, size * 0.13);
        g.beginPath(); g.moveTo(px - 6, y + 4); g.lineTo(px - 6 + (pw + 12) * k, y - 6 * k); g.stroke();
        const pop = backOut(clamp((age - 0.18) / 0.32));
        if (pop > 0.02) {
          g.save();
          g.translate(px + pw / 2, y - size * 1.15);
          g.rotate(-0.1);
          g.scale(pop, pop);
          g.font = f.S.font('display').css(size * 1.25);
          g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillStyle = f.S.color('accent', 0);
          g.fillText(o.pun.to, 0, 0);
          g.restore();
        }
      }
    }

    g.restore();
    f.reportText(text, [x0, y - size / 2, total, size], fontCss, fillCol);
  }

  function scrollList(g, f, rect, o = {}) {
    const lines = o.lines || f.L.lines;
    if (!lines || !lines.length) return;
    const [rx, ry, rw, rh] = rect;
    const size = o.size ?? Math.round(Math.min(f.W, f.H) * 0.044);
    const lineHeight = o.lineHeight ?? size * 2.15;
    const align = o.align || 'center';
    const focusY = ry + rh * (o.focusRatio ?? 0.45);
    const curScroll = scrollY(f.t, lines, lineHeight);
    const activeCol = o.activeColor || f.S.color('accent', 0);
    const idleCol = o.idleColor || f.S.color('ink');
    const fontCss = o.font || f.S.font('lyric').css(size);
    const activeFontCss = o.activeFont || f.S.font('display').css(size * 1.08);

    g.save();
    g.beginPath(); g.rect(rx, ry, rw, rh); g.clip();

    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      const y = focusY + i * lineHeight - curScroll;
      if (y < ry - lineHeight || y > ry + rh + lineHeight) continue;
      const dist = Math.abs(y - focusY) / Math.max(1, rh * 0.55);
      const isAct = f.t >= L.start && f.t < L.end;
      const alpha = isAct ? 1 : clamp(0.62 - dist * 0.52, 0.12, 0.62);
      const sc = isAct ? 1.04 : clamp(0.94 - dist * 0.08, 0.82, 0.94);

      const x = align === 'left' ? rx + 24 : align === 'right' ? rx + rw - 24 : rx + rw / 2;
      g.save();
      g.globalAlpha = alpha;
      g.translate(x, y);
      g.scale(sc, sc);
      g.font = isAct ? activeFontCss : fontCss;
      g.textAlign = align;
      g.textBaseline = 'middle';

      const rows = layoutLine(g, L.text, rw - 48, g.font);
      const row = rows[0]; // 主行
      if (isAct) {
        const prog = f.L.charProgress(L, f.t);
        const tw = g.measureText(row).width;
        const leftX = align === 'left' ? 0 : align === 'right' ? -tw : -tw / 2;
        g.fillStyle = f.S.alpha(idleCol, 0.45);
        g.fillText(row, 0, 0);
        g.save();
        g.beginPath(); g.rect(leftX - 4, -size, tw * prog + 8, size * 2); g.clip();
        g.fillStyle = activeCol;
        g.fillText(row, 0, 0);
        g.restore();
        f.reportText(L.text, [x + leftX, y - size / 2, tw, size], activeFontCss, activeCol);
      } else {
        g.fillStyle = idleCol;
        g.fillText(row, 0, 0);
      }

      if (L.trans) {
        g.font = f.S.font('lyric').css(size * 0.58);
        g.fillStyle = f.S.alpha(idleCol, 0.7);
        g.fillText(L.trans, 0, size * 0.86);
      }
      g.restore();
    }
    g.restore();
  }

  function verticalLine(g, f, text, x, y, progress = 1, o = {}) {
    if (!text) return;
    const chars = [...String(text)];
    const size = o.size ?? Math.round(Math.min(f.W, f.H) * 0.052);
    const step = size * (o.spacing ?? 1.18);
    const fontCss = o.font || f.S.font('display').css(size);
    const col = o.color || f.S.color('ink');
    const acc = o.accent || f.S.color('accent', 0);

    g.save();
    g.font = fontCss;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const litCount = Math.ceil(chars.length * clamp(progress, 0, 1));
    for (let i = 0; i < chars.length; i++) {
      const cy = y + i * step;
      const a = i < litCount ? 1 : 0.25;
      g.fillStyle = i === litCount - 1 && progress < 1 ? acc : f.S.alpha(col, a);
      g.fillText(chars[i], x, cy);
    }
    if (o.seal) {
      const sy = y + chars.length * step + size * 0.35;
      const s = size * 0.62;
      g.fillStyle = acc;
      g.fillRect(x - s / 2, sy - s / 2, s, s);
      g.fillStyle = f.S.color('ground');
      g.font = f.S.font('display').css(s * 0.58);
      g.fillText(o.seal, x, sy + 1);
    }
    g.restore();
    f.reportText(text, [x - size / 2, y - size / 2, size, chars.length * step], fontCss, col);
  }

  MV.mode('lyrics', {
    surface: '2d',
    description: '歌词滚动 / 逐字卡拉 OK / 竖排诗词原语工具箱',
    params: { layout: 'karaoke' }, // 'karaoke' | 'scroll' | 'vertical'
    kit: { layoutLine, charTimes, scrollY, karaokeFill, scrollList, verticalLine },
    preset(g, f) {
      const { karaokeFill, scrollList, verticalLine } = MV.kit.lyrics;
      const layout = f.opts.layout || 'karaoke';
      if (layout === 'scroll') {
        scrollList(g, f, [f.W * 0.1, f.H * 0.14, f.W * 0.8, f.H * 0.72]);
        return;
      }
      const line = f.L.active(f.t);
      if (!line) return;
      const prog = f.L.charProgress(line, f.t);
      if (layout === 'vertical') {
        verticalLine(g, f, line.text, f.W * 0.84, f.H * 0.16, prog, { seal: '韵' });
      } else {
        karaokeFill(g, f, line.text, f.W * 0.5, f.H * 0.90, prog, { pun: line.opt?.pun });
      }
    },
  });
})();
