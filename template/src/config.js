// src/config.js — 项目总控配置（无全局 mode；按 shot/track 自由组合）
const PROJECT = {
  title: 'mv-studio-demo',
  duration: 12,
  size: '1920x1080',   // '1920x1080' | '1080x1920' | '1080x1080'
  fps: 24,             // 水彩推荐 24；纯可视化/歌词滚动可设 30 或 60
  bpm: 120,
  offset: 0,
  style: 'warm-paper', // 默认风格 id（位于项目 styles/<id>/style.json）
  assets: 'code',      // 'code'（纯代码兜底）| 'hybrid'（启用 assets/gen/ 下的 ComfyUI 素材）
  grade: true,         // 统一风格色调映射（让位图素材与代码层融为同一媒介）
  audio: '',           // 例如 'assets/clip.m4a'
  audioFeatures: '',   // 例如 'assets/audio_features.json'
  lyrics: '',          // 例如 'assets/lyrics.json'
  cover: '',           // 例如 'assets/cover.jpg'
};
