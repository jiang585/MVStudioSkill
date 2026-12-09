// src/timeline.js — shots（画面镜头）+ tracks（跨镜头贯穿层）；转场合成由 src/transitions.js 负责
(() => {
  const SHOTS = [];
  const TRACKS = [];
  const LOOPS = {};

  function normalizeShot(item, idx) {
    if (Array.isArray(item)) {
      const [at, fn] = item;
      return {
        id: `s${String(idx + 1).padStart(2, '0')}`,
        at: Number(at),
        dur: null,
        style: null,
        layers: [{ surface: 'brush', draw: (g, f) => fn(f.t, f.lt, f.dur, f) }],
        out: null,
      };
    }
    const layers = Array.isArray(item.layers)
      ? item.layers
      : item.draw
        ? [{ surface: item.surface || (item.mode ? undefined : '2d'), mode: item.mode, opts: item.opts, draw: item.draw }]
        : item.mode
          ? [{ mode: item.mode, opts: item.opts }]
          : [];
    return {
      id: item.id || `s${String(idx + 1).padStart(2, '0')}`,
      at: Number(item.at ?? 0),
      dur: item.dur != null ? Number(item.dur) : null,
      style: item.style || null,
      transparent: !!item.transparent,
      layers,
      out: item.out || null,
      meta: item.meta || {},
    };
  }

  function shots(list) {
    if (!Array.isArray(list)) throw new Error('shots(list) 参数必须是数组');
    const base = SHOTS.length;
    for (let i = 0; i < list.length; i++) SHOTS.push(normalizeShot(list[i], base + i));
    SHOTS.sort((a, b) => a.at - b.at);
    for (let i = 0; i < SHOTS.length; i++) {
      if (SHOTS[i].dur == null) {
        const nextAt = i + 1 < SHOTS.length ? SHOTS[i + 1].at : (PROJECT.duration || 12);
        SHOTS[i].dur = Math.max(0.05, nextAt - SHOTS[i].at);
      }
    }
  }

  function tracks(list) {
    if (!Array.isArray(list)) throw new Error('tracks(list) 参数必须是数组');
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      TRACKS.push({
        id: tr.id || `tr${String(TRACKS.length + 1).padStart(2, '0')}`,
        from: Number(tr.from ?? 0),
        to: tr.to === 'end' || tr.to == null ? Infinity : Number(tr.to),
        mode: tr.mode || null,
        opts: tr.opts || {},
        draw: tr.draw || null,
        blend: tr.blend || 'source-over',
        opacity: tr.opacity ?? 1,
        finish: tr.finish || null,
      });
    }
  }

  window.MV_TIMELINE = {
    SHOTS,
    TRACKS,
    LOOPS,
    shots,
    tracks,
    compositeTransition: (...args) => window.MV_TRANSITIONS.compositeTransition(...args),
    clear() { SHOTS.length = 0; TRACKS.length = 0; },
  };
  window.shots = shots;
  window.tracks = tracks;
  window.LOOPS = LOOPS;
})();
