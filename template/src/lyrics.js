// src/lyrics.js — 纯函数歌词查询层（兼容标准 LRC / 增强 LRC / yrc / QQ 逐字格式输出的 lyrics.json）
(() => {
  const clamp01 = x => Math.max(0, Math.min(1, x));
  let LINES = [];

  function normalizeLines(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map((item, idx) => {
      if (Array.isArray(item)) {
        const [start, end, text, opt = {}] = item;
        return { index: idx, start, end, text: String(text || ''), trans: opt.trans || '', words: opt.words || null, opt };
      }
      return {
        index: idx,
        start: Number(item.start || 0),
        end: Number(item.end ?? (item.start + 3)),
        text: String(item.text || ''),
        trans: String(item.trans || ''),
        words: Array.isArray(item.words) ? item.words : null,
        opt: item.opt || {},
      };
    });
  }

  function createLyricsApi() {
    const api = {
      lines: LINES,
      count: LINES.length,

      active(t) {
        for (let i = 0; i < LINES.length; i++) {
          const L = LINES[i];
          if (t >= L.start && t < L.end) return L;
        }
        return null;
      },

      activeIndex(t) {
        for (let i = 0; i < LINES.length; i++) {
          if (t >= LINES[i].start && t < LINES[i].end) return i;
        }
        // 返回最近刚结束的句索引（用于平滑滚动锚点）
        let last = -1;
        for (let i = 0; i < LINES.length; i++) {
          if (t >= LINES[i].start) last = i;
        }
        return last;
      },

      near(t, before = 2, after = 3) {
        const idx = Math.max(0, api.activeIndex(t));
        const out = [];
        for (let i = Math.max(0, idx - before); i <= Math.min(LINES.length - 1, idx + after); i++) {
          out.push({ ...LINES[i], rel: i - idx, isActive: t >= LINES[i].start && t < LINES[i].end });
        }
        return out;
      },

      charProgress(line, t) {
        if (!line) return 0;
        if (t <= line.start) return 0;
        if (t >= line.end) return 1;
        if (line.words && line.words.length) {
          const totalChars = line.words.reduce((s, w) => s + [...w.text].length, 0) || 1;
          let done = 0;
          for (const w of line.words) {
            const len = [...w.text].length;
            if (t >= w.end) done += len;
            else if (t > w.start) {
              done += len * clamp01((t - w.start) / Math.max(0.001, w.end - w.start));
              break;
            } else break;
          }
          return clamp01(done / totalChars);
        }
        const singDur = line.opt?.sing ?? Math.max(0.1, (line.end - line.start) * 0.9);
        return clamp01((t - line.start) / singDur);
      },

      charTimes(line) {
        if (!line) return [];
        const chars = [...line.text];
        if (!chars.length) return [];
        if (line.words && line.words.length) {
          const out = [];
          for (const w of line.words) {
            const wc = [...w.text];
            const d = (w.end - w.start) / Math.max(1, wc.length);
            wc.forEach((ch, j) => out.push({ ch, start: w.start + j * d, end: w.start + (j + 1) * d }));
          }
          return out;
        }
        const dur = Math.max(0.1, (line.opt?.sing ?? (line.end - line.start) * 0.9));
        const step = dur / chars.length;
        return chars.map((ch, i) => ({ ch, start: line.start + i * step, end: line.start + (i + 1) * step }));
      },

      allText() {
        return LINES.map(l => l.text + (l.trans || '')).join('');
      },
    };

    return new Proxy(api, {
      get(target, prop, receiver) {
        if (prop === 'then') return undefined;
        if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
        throw new Error(`f.L.${String(prop)} 不存在。可用成员：${Object.keys(target).join(', ')}`);
      },
    });
  }

  window.MV_LYRICS = {
    async load(url) {
      if (!url) return;
      const res = await fetch('/' + url.replace(/^\/+/, ''));
      if (!res.ok) throw new Error(`歌词文件加载失败: ${url} (HTTP ${res.status})`);
      const json = await res.json();
      LINES = normalizeLines(Array.isArray(json) ? json : json.lines || []);
    },
    setLines(arr) { LINES = normalizeLines(arr); },
    createApi: createLyricsApi,
  };
})();
