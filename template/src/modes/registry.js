// src/modes/registry.js — 模式插件注册中心（kit 可组合原语 + preset 示范 + Proxy 防幻觉）
(() => {
  const MODES = new Map();
  const CACHES = new Map();
  const RAW_KITS = {};

  function wrapKitProxy(modeName, kitObj) {
    return new Proxy(kitObj, {
      get(target, prop, receiver) {
        if (prop === 'then') return undefined;
        if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
        throw new Error(`MV.kit.${modeName}.${String(prop)} 不存在。可用原语：${Object.keys(target).join(', ')}`);
      },
    });
  }

  const kitProxy = new Proxy(RAW_KITS, {
    get(target, prop, receiver) {
      if (prop === 'then') return undefined;
      if (typeof prop === 'symbol' || prop in target) return Reflect.get(target, prop, receiver);
      throw new Error(`MV.kit.${String(prop)} 不存在。已注册模式：${Array.from(MODES.keys()).join(', ')}`);
    },
  });

  function registerMode(name, def) {
    if (!name || typeof name !== 'string') throw new Error('MV.mode(name, def): name 必须是非空字符串');
    if (!def || typeof def !== 'object') throw new Error(`MV.mode("${name}"): def 必须是对象`);
    const surface = def.surface || '2d';
    if (!['brush', '2d'].includes(surface)) {
      throw new Error(`MV.mode("${name}"): V1 surface 仅支持 'brush' 或 '2d'，收到 "${surface}"`);
    }
    const entry = {
      name,
      surface,
      params: def.params || {},
      setup: typeof def.setup === 'function' ? def.setup : null,
      kit: def.kit || {},
      preset: typeof def.preset === 'function' ? def.preset : null,
      description: def.description || '',
    };
    MODES.set(name, entry);
    RAW_KITS[name] = wrapKitProxy(name, entry.kit);
    return entry;
  }

  async function runSetupAll(env) {
    for (const [name, entry] of MODES.entries()) {
      if (entry.setup) {
        const res = await entry.setup(env);
        CACHES.set(name, res ? Object.freeze({ ...res }) : Object.freeze({}));
      } else {
        CACHES.set(name, Object.freeze({}));
      }
    }
  }

  window.MV = {
    mode: registerMode,
    kit: kitProxy,
    getMode(name) {
      const m = MODES.get(name);
      if (!m) throw new Error(`未注册的模式 "${name}"。已注册：${Array.from(MODES.keys()).join(', ')}`);
      return m;
    },
    hasMode(name) { return MODES.has(name); },
    listModes() { return Array.from(MODES.keys()); },
    getCache(name) { return CACHES.get(name) || Object.freeze({}); },
    runSetupAll,
  };
})();
