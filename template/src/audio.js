// src/audio.js — 帧率无关的纯函数音频查询层（固定 100Hz 预计算特征 + 无音频时基于 BPM 的优雅兜底）
(() => {
  const clamp01 = x => Math.max(0, Math.min(1, x));
  let DATA = null;

  function sampleArr(arr, t, sr) {
    if (!arr || !arr.length) return 0;
    const idx = t * sr;
    const i0 = Math.max(0, Math.min(arr.length - 1, Math.floor(idx)));
    const i1 = Math.min(arr.length - 1, i0 + 1);
    const f = Math.max(0, Math.min(1, idx - i0));
    return arr[i0] + (arr[i1] - arr[i0]) * f;
  }

  function sinceEvent(events, t) {
    if (!events || !events.length || t < events[0]) return 999;
    let lo = 0, hi = events.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (events[mid] <= t) lo = mid; else hi = mid - 1;
    }
    return Math.max(0, t - events[lo]);
  }

  function makeSyntheticFallback(bpm, offset, duration) {
    const beatDur = 60 / (bpm || 120);
    return {
      synthetic: true,
      sr: 100,
      bpm: bpm || 120,
      offset: offset || 0,
      duration: duration || 12,
      beatDur,
      sections: [{ name: 'main', start: 0, end: duration || 12 }],
    };
  }

  function createAudioApi() {
    const D = DATA || makeSyntheticFallback(PROJECT.bpm, PROJECT.offset, PROJECT.duration);
    const bpm = D.bpm || PROJECT.bpm || 120;
    const off = D.offset ?? PROJECT.offset ?? 0;
    const beatDur = 60 / bpm;

    const api = {
      bpm,
      offset: off,
      beatDur,
      hasAudio: !D.synthetic,

      beat(t) {
        const bp = (t - off) / beatDur;
        const index = Math.floor(bp);
        const phase = bp - index;
        return { index, phase, pulse: Math.exp(-phase * 6) };
      },

      bar(t, beatsPerBar = 4) {
        const bp = (t - off) / (beatDur * beatsPerBar);
        const index = Math.floor(bp);
        return { index, phase: bp - index };
      },

      v(band, t) {
        if (D.synthetic) {
          const { phase } = api.beat(t);
          if (band === 'bass') return clamp01(0.25 + 0.65 * Math.exp(-phase * 5));
          if (band === 'mid') return clamp01(0.3 + 0.4 * Math.abs(Math.sin(t * 2.4)));
          if (band === 'treble') return clamp01(0.2 + 0.45 * Math.exp(-((phase * 2) % 1) * 7));
          if (band === 'rms') return clamp01(0.35 + 0.45 * Math.exp(-phase * 4));
          if (typeof band === 'number') return clamp01(0.2 + 0.6 * Math.exp(-phase * (3 + (band % 5))) * (0.6 + 0.4 * Math.sin(band * 0.7 + t * 3)));
          return 0;
        }
        if (typeof band === 'number') {
          const b = D.bands && D.bands[Math.max(0, Math.min(D.bands.length - 1, band))];
          return sampleArr(b, t, D.sr);
        }
        const series = D.smooth && D.smooth[band];
        return sampleArr(series, t, D.sr);
      },

      raw(band, t) {
        if (D.synthetic) return api.v(band, t);
        if (typeof band === 'number') return api.v(band, t);
        const series = D.raw && D.raw[band];
        return sampleArr(series, t, D.sr);
      },

      bands(t, count = 32) {
        const out = new Array(count);
        if (D.synthetic || !D.bands || !D.bands.length) {
          for (let i = 0; i < count; i++) out[i] = api.v(i, t);
          return out;
        }
        const srcN = D.bands.length;
        for (let i = 0; i < count; i++) {
          const pos = (i / Math.max(1, count - 1)) * (srcN - 1);
          const i0 = Math.floor(pos), i1 = Math.min(srcN - 1, i0 + 1), frac = pos - i0;
          const v0 = sampleArr(D.bands[i0], t, D.sr);
          const v1 = sampleArr(D.bands[i1], t, D.sr);
          out[i] = v0 + (v1 - v0) * frac;
        }
        return out;
      },

      env(name, t) {
        if (D.synthetic) {
          const s = api.since(name, t);
          const decay = name === 'snare' ? 12 : name === 'vocal' ? 4 : 8;
          return s > 10 ? 0 : Math.exp(-s * decay);
        }
        const series = D.env && D.env[name];
        return sampleArr(series, t, D.sr);
      },

      since(name, t) {
        if (D.synthetic) {
          const { phase, index } = api.beat(t);
          if (name === 'snare') {
            const p = ((index % 2 === 1) ? phase : phase + 1);
            return p * beatDur;
          }
          return phase * beatDur;
        }
        const ev = D.events && D.events[name];
        return sinceEvent(ev, t);
      },

      energy(t) {
        if (D.synthetic) return 0.5 + 0.25 * Math.sin((t / Math.max(1, PROJECT.duration)) * Math.PI);
        return sampleArr(D.energy, t, D.sr);
      },

      section(t) {
        const secs = D.sections || [{ name: 'main', start: 0, end: PROJECT.duration }];
        for (let i = 0; i < secs.length; i++) {
          const s = secs[i];
          if (t >= s.start && (t < s.end || i === secs.length - 1)) {
            const dur = Math.max(0.001, s.end - s.start);
            return { name: s.name, index: i, start: s.start, end: s.end, progress: clamp01((t - s.start) / dur) };
          }
        }
        return { name: 'main', index: 0, start: 0, end: PROJECT.duration, progress: clamp01(t / Math.max(0.001, PROJECT.duration)) };
      },
    };

    return new Proxy(api, {
      get(target, prop, receiver) {
        if (prop === 'then') return undefined;
        if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
        throw new Error(`f.A.${String(prop)} 不存在。可用成员：${Object.keys(target).join(', ')}`);
      },
    });
  }

  window.MV_AUDIO = {
    async load(url) {
      if (!url) { DATA = null; return; }
      const res = await fetch('/' + url.replace(/^\/+/, ''));
      if (!res.ok) throw new Error(`音频特征文件加载失败: ${url} (HTTP ${res.status})`);
      DATA = await res.json();
    },
    setData(d) { DATA = d; },
    createApi: createAudioApi,
  };
})();
