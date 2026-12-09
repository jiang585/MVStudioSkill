// src/styles.js — 运行时风格系统（内联 OKLCH/OKLab 色彩转换与感知均匀混色，零外部依赖）
(() => {
  const clamp01 = x => Math.max(0, Math.min(1, x));

  // ---------- OKLab / OKLCH <-> sRGB (~45 lines) ----------
  function srgbToLinear(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function linearToSrgb(c) { c = clamp01(c); return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; }

  function rgbToOklab(r, g, b) {
    const lr = srgbToLinear(r / 255), lg = srgbToLinear(g / 255), lb = srgbToLinear(b / 255);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    ];
  }

  function oklabToRgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    return [
      Math.round(linearToSrgb(lr) * 255),
      Math.round(linearToSrgb(lg) * 255),
      Math.round(linearToSrgb(lb) * 255),
    ];
  }

  function rgbToHex(r, g, b) {
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase();
  }

  function parseColorToRgb(input) {
    if (!input || typeof input !== 'string') return [243, 235, 220];
    const s = input.trim();
    if (s.startsWith('#')) {
      const h = s.length === 4 ? s[1] + s[1] + s[2] + s[2] + s[3] + s[3] : s.slice(1, 7);
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const m = s.match(/^oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)/i);
    if (m) {
      const L = m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1]);
      const C = parseFloat(m[2]);
      const H = parseFloat(m[3]) * Math.PI / 180;
      return oklabToRgb(L, C * Math.cos(H), C * Math.sin(H));
    }
    const m2 = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (m2) return [Math.round(+m2[1]), Math.round(+m2[2]), Math.round(+m2[3])];
    return [243, 235, 220];
  }

  function toHex(c) {
    const [r, g, b] = parseColorToRgb(c);
    return rgbToHex(r, g, b);
  }

  function oklabMix(colA, colB, k) {
    k = clamp01(k);
    const a = rgbToOklab(...parseColorToRgb(colA));
    const b = rgbToOklab(...parseColorToRgb(colB));
    return rgbToHex(...oklabToRgb(
      a[0] + (b[0] - a[0]) * k,
      a[1] + (b[1] - a[1]) * k,
      a[2] + (b[2] - a[2]) * k
    ));
  }

  function hexAlpha(col, alpha = 1) {
    const [r, g, b] = parseColorToRgb(col);
    return `rgba(${r},${g},${b},${clamp01(alpha).toFixed(3)})`;
  }

  function relLuminance(col) {
    const [r, g, b] = parseColorToRgb(col).map(v => srgbToLinear(v / 255));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrastRatio(colA, colB) {
    const l1 = relLuminance(colA), l2 = relLuminance(colB);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  // ---------- 内置保底风格（未加载 styles/<id>/style.json 时兜底） ----------
  const FALLBACK_STYLE = {
    schema: 1,
    id: 'warm-paper',
    name: '暖纸水彩',
    palette: {
      ground: { c: 'oklch(0.935 0.024 85)', w: 0.5 },
      ink: { c: 'oklch(0.24 0.036 305)', w: 0.1 },
      main: [{ c: 'oklch(0.65 0.125 42)', w: 0.2 }, { c: 'oklch(0.76 0.075 232)', w: 0.12 }],
      accent: [{ c: 'oklch(0.78 0.14 78)', w: 0.04 }],
      light: { c: 'oklch(0.975 0.024 88)' },
    },
    tone: { ground: 'light', key: 0.76, contrast: 0.56, satProfile: 'even' },
    surface: { kind: 'paper', amount: 0.34, scale: 1.0, animated: false },
    edge: { softness: 0.35, line: { presence: 0.8, weight: 0.5, color: 'ink', wobble: 0.55 } },
    fill: { kind: 'wash', bleed: 0.42, texture: 0.48 },
    light: { glow: 0.35, bloom: 0.15, direction: 'top-left' },
    depth: { atmosphere: 0.38 },
    shape: { roundness: 0.65, geometric: 0.25, density: 0.45 },
    motion: { energy: 0.5, boilFps: 12, camera: 'floaty', cutRate: 'medium' },
    type: {
      display: { fallback: '"STKaiTi", "KaiTi", "Noto Serif SC", serif', weight: 700, tracking: 0.04 },
      lyric: { fallback: '"STKaiTi", "KaiTi", "Noto Serif SC", serif', weight: 400, tracking: 0.03 },
    },
    notes: { artDirection: '', avoid: [], signature: '' },
    modeHints: {},
  };

  const STORE = new Map([['warm-paper', FALLBACK_STYLE]]);

  function deepGet(obj, path, fallback) {
    if (!obj || !path) return fallback;
    const parts = String(path).split('.');
    let cur = obj;
    for (const p of parts) {
      if (cur == null || typeof cur !== 'object' || !(p in cur)) return fallback;
      cur = cur[p];
    }
    return cur === undefined ? fallback : cur;
  }

  function extractHex(entry, fallback) {
    if (!entry) return toHex(fallback);
    if (typeof entry === 'string') return toHex(entry);
    if (entry.c) return toHex(entry.c);
    return toHex(fallback);
  }

  function blendObjects(a, b, k) {
    if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * k;
    if (typeof a === 'string' && typeof b === 'string') {
      if ((a.startsWith('#') || a.startsWith('oklch(')) && (b.startsWith('#') || b.startsWith('oklch('))) {
        return oklabMix(a, b, k);
      }
      return k < 0.5 ? a : b;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      const len = Math.max(a.length, b.length);
      const out = [];
      for (let i = 0; i < len; i++) {
        const va = a[Math.min(i, a.length - 1)], vb = b[Math.min(i, b.length - 1)];
        out.push(blendObjects(va, vb, k));
      }
      return out;
    }
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      const out = {};
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const key of keys) {
        if (key in a && key in b) out[key] = blendObjects(a[key], b[key], k);
        else out[key] = key in a ? a[key] : b[key];
      }
      return out;
    }
    return k < 0.5 ? a : b;
  }

  function makeStyleApi(raw) {
    const data = raw || FALLBACK_STYLE;
    const pal = data.palette || FALLBACK_STYLE.palette;
    const api = {
      id: data.id || 'custom',
      name: data.name || data.id || 'custom',
      data,
      get(path, fallback = undefined) { return deepGet(data, path, fallback); },
      color(role = 'main', idx = 0) {
        if (role === 'ground') return extractHex(pal.ground, '#F3EBDC');
        if (role === 'ink') return extractHex(pal.ink, '#2B2233');
        if (role === 'light') return extractHex(pal.light, '#FFF5E2');
        if (role === 'main') {
          const arr = Array.isArray(pal.main) && pal.main.length ? pal.main : [{ c: '#D97757' }];
          return extractHex(arr[((idx % arr.length) + arr.length) % arr.length], '#D97757');
        }
        if (role === 'accent') {
          const arr = Array.isArray(pal.accent) && pal.accent.length ? pal.accent : [{ c: '#E8AA38' }];
          return extractHex(arr[((idx % arr.length) + arr.length) % arr.length], '#E8AA38');
        }
        return toHex(role);
      },
      colors(role = 'main') {
        const arr = pal[role];
        if (Array.isArray(arr)) return arr.map(x => extractHex(x, '#D97757'));
        return [api.color(role, 0)];
      },
      isDark() { return deepGet(data, 'tone.ground', 'light') === 'dark'; },
      font(slot = 'display') {
        const f = deepGet(data, `type.${slot}`, {});
        const family = f.family || f.loadedFamily || f.fallback || '"STKaiTi", "KaiTi", serif';
        return {
          family,
          weight: f.weight ?? (slot === 'display' ? 700 : 400),
          tracking: f.tracking ?? 0.04,
          css(sizePx) { return `${this.weight} ${Math.round(sizePx)}px ${this.family}`; },
        };
      },
      mix: oklabMix,
      alpha: hexAlpha,
      contrast: contrastRatio,
      blend(otherId, k) {
        const other = typeof otherId === 'string' ? (STORE.get(otherId) || FALLBACK_STYLE) : (otherId?.data || otherId || FALLBACK_STYLE);
        return makeStyleApi(blendObjects(data, other, clamp01(k)));
      },
    };
    return new Proxy(api, {
      get(target, prop, receiver) {
        if (prop === 'then') return undefined;
        if (typeof prop === 'symbol' || prop in target || prop === 'toJSON') return Reflect.get(target, prop, receiver);
        throw new Error(`f.S.${String(prop)} 不存在。可用成员：${Object.keys(target).join(', ')}`);
      },
    });
  }

  async function loadStyleById(id) {
    if (!id) return STORE.get('warm-paper');
    if (STORE.has(id) && id !== 'warm-paper') return STORE.get(id);
    const urls = [`/styles/${id}/style.json`, `/__builtin_styles/${id}/style.json`];
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          const json = await res.json();
          json.id = json.id || id;
          STORE.set(id, json);
          return json;
        }
      } catch (_) {}
    }
    if (STORE.has(id)) return STORE.get(id);
    throw new Error(`找不到风格 "${id}"（已检查 styles/${id}/style.json 与内置风格库）`);
  }

  window.MV_COLOR = { parseColorToRgb, rgbToOklab, oklabToRgb, toHex, oklabMix, hexAlpha, contrastRatio, relLuminance };
  window.MV_STYLE_STORE = {
    register(styleObj) { if (styleObj && styleObj.id) STORE.set(styleObj.id, styleObj); },
    get(id) { return makeStyleApi(STORE.get(id) || STORE.get(PROJECT.style) || FALLBACK_STYLE); },
    has(id) { return STORE.has(id); },
    list() { return Array.from(STORE.keys()); },
    load: loadStyleById,
    blend(idA, idB, k) { return this.get(idA).blend(idB, k); },
  };
})();
