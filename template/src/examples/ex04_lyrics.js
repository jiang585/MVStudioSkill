// src/examples/ex04_lyrics.js — 单模式示例：精致歌词滚动 / 淡墨竖排
// 核心底线：1) 输出仅由 t 决定；2) 歌词作为跨镜头 track 独立存在，不受切镜重置。
(() => {
  MV_LYRICS.setLines([
    { start: 0.3, end: 2.8, text: '风吹过站台最后一盏灯', trans: 'The wind passes the last platform lamp' },
    { start: 2.8, end: 5.4, text: '远山在纸页边缘慢慢晕开', trans: 'Distant hills bleed softly along the paper' },
    { start: 5.4, end: 8.0, text: '把未说出口的句子留给明天', trans: 'Leave the unspoken lines for tomorrow' },
  ]);

  shots([
    {
      id: 'lyric_bg',
      at: 0,
      dur: 8,
      style: 'ink-wash',
      layers: [
        {
          surface: '2d',
          draw(g, f) {
            // 极简水墨宣纸渐变与缓慢移动的淡墨圆月
            const moonX = lerp(f.W * 0.78, f.W * 0.72, ease(f.k));
            const moonY = lerp(f.H * 0.24, f.H * 0.20, ease(f.k));
            const r = Math.min(f.W, f.H) * 0.11;
            g.fillStyle = f.S.alpha(f.S.color('main', 1), 0.28);
            g.beginPath(); g.arc(moonX, moonY, r, 0, TAU); g.fill();
            f.tag('moon', [moonX - r, moonY - r, r * 2, r * 2]);
          },
        },
      ],
    },
  ]);

  tracks([
    {
      from: 0,
      to: 8,
      mode: 'lyrics',
      draw(g, f) {
        MV.kit.lyrics.scrollList(g, f, [f.W * 0.1, f.H * 0.14, f.W * 0.76, f.H * 0.72], { align: 'left' });
      },
    },
    { from: 0, to: 'end', finish: 'auto' },
  ]);
})();
