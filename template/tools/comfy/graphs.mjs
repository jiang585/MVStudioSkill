// tools/comfy/graphs.mjs — ComfyUI API 图构建器（转写自 G:\huajing\src\api\graphs.ts，零外部路径依赖）
// 包含：Qwen-Image 2.1 文生图 / 多参考图编辑 / Z-Image 2K 放大精修 / ComfyUI 原生 BiRefNet 抠图。

export const DEFAULT_MODELS = {
  qwenUnet: 'qwen_image_2.1_int8_convrot.safetensors',
  qwenClip: 'qwen3vl_8b_int8_convrot.safetensors',
  qwenVae: 'qwen_image_2.1_vae_bf16.safetensors',
  zUnet: 'z_image_turbo_int8_convrot.safetensors',
  zClip: 'qwen_3_4b_fp8_mixed.safetensors',
  zVae: 'ae.safetensors',
  esrgan: 'RealESRGAN_x4.pth',
  birefnet: 'birefnet-general.safetensors',
};

export const QWEN_DEFAULTS = { steps: 25, cfg: 1.0, sampler: 'euler', scheduler: 'simple' };
export const ZIMAGE_DEFAULTS = { steps: 8, cfg: 1.0, sampler: 'res_multistep', scheduler: 'simple', shift: 3 };
export const UPSCALE_DEFAULTS = { steps: 5, cfg: 1.0, sampler: 'dpmpp_2m_sde', scheduler: 'beta', denoise: 0.33, scaleBy: 0.5 };

function qwenLoaders(unet, clip, vae, M = DEFAULT_MODELS) {
  return {
    [unet]: { class_type: 'UNETLoader', inputs: { unet_name: M.qwenUnet, weight_dtype: 'default' } },
    [clip]: { class_type: 'CLIPLoader', inputs: { clip_name: M.qwenClip, type: 'qwen_image', device: 'default' } },
    [vae]: { class_type: 'VAELoader', inputs: { vae_name: M.qwenVae } },
  };
}

function refImageInputs(refs, startNodeId) {
  const inputs = {};
  const nodes = {};
  refs.forEach((name, i) => {
    const id = String(startNodeId + i);
    nodes[id] = { class_type: 'LoadImage', inputs: { image: name } };
    inputs[`images.image_${i + 1}`] = [id, 0];
  });
  return { inputs, nodes, nextId: startNodeId + refs.length };
}

function upscaleChain(srcImage, base, opts, M = DEFAULT_MODELS) {
  const n = (i) => String(base + i);
  const o = { ...UPSCALE_DEFAULTS, ...opts };
  const nodes = {
    [n(0)]: { class_type: 'SplitImageWithAlpha', inputs: { image: srcImage } },
    [n(1)]: { class_type: 'UpscaleModelLoader', inputs: { model_name: M.esrgan } },
    [n(2)]: { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: [n(1), 0], image: [n(0), 0] } },
    [n(3)]: { class_type: 'ImageScaleBy', inputs: { image: [n(2), 0], upscale_method: 'lanczos', scale_by: o.scaleBy } },
    [n(4)]: { class_type: 'VAELoader', inputs: { vae_name: M.zVae } },
    [n(5)]: { class_type: 'VAEEncode', inputs: { pixels: [n(3), 0], vae: [n(4), 0] } },
    [n(6)]: { class_type: 'UNETLoader', inputs: { unet_name: M.zUnet, weight_dtype: 'default' } },
    [n(7)]: { class_type: 'CLIPLoader', inputs: { clip_name: M.zClip, type: 'lumina2', device: 'default' } },
    [n(8)]: { class_type: 'ModelSamplingAuraFlow', inputs: { model: [n(6), 0], shift: ZIMAGE_DEFAULTS.shift } },
    [n(9)]: { class_type: 'CLIPTextEncode', inputs: { clip: [n(7), 0], text: o.prompt || 'masterpiece, highly detailed' } },
    [n(10)]: { class_type: 'CLIPTextEncode', inputs: { clip: [n(7), 0], text: '' } },
    [n(11)]: {
      class_type: 'KSampler',
      inputs: {
        model: [n(8), 0], positive: [n(9), 0], negative: [n(10), 0], latent_image: [n(5), 0],
        seed: o.seed ?? 42, steps: o.steps, cfg: o.cfg, sampler_name: o.sampler, scheduler: o.scheduler, denoise: o.denoise,
      },
    },
    [n(12)]: { class_type: 'VAEDecode', inputs: { samples: [n(11), 0], vae: [n(4), 0] } },
  };
  return { nodes, lastId: n(12) };
}

/** Qwen-Image 2.1 文生图 */
export function buildTxt2Img(o, M = DEFAULT_MODELS) {
  const opts = { ...QWEN_DEFAULTS, ...o };
  const width = Math.max(64, Math.round((opts.width || 1024) / 8) * 8);
  const height = Math.max(64, Math.round((opts.height || 1024) / 8) * 8);
  const g = { ...qwenLoaders('1', '2', '3', M) };
  g['4'] = {
    class_type: 'TextEncodeQwenImage21',
    inputs: { clip: ['2', 0], prompt: opts.prompt, negative_prompt: opts.negative || '', resolution: 1024 },
  };
  g['5'] = { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } };
  g['6'] = {
    class_type: 'KSampler',
    inputs: {
      model: ['1', 0], positive: ['4', 0], negative: ['4', 1], latent_image: ['5', 0],
      seed: opts.seed ?? 42, steps: opts.steps, cfg: opts.cfg, sampler_name: opts.sampler, scheduler: opts.scheduler, denoise: 1.0,
    },
  };
  g['7'] = { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['3', 0] } };
  g['8'] = { class_type: 'SaveImage', inputs: { images: ['7', 0], filename_prefix: opts.filenamePrefix || 'mvs_gen' } };
  return g;
}

/** Qwen-Image 2.1 单图/多参考图编辑（提示词用 <image1> <image2> 引用） */
export function buildEdit(o, M = DEFAULT_MODELS) {
  const opts = { ...QWEN_DEFAULTS, resolution: 1024, ...o };
  if (!opts.refs || !opts.refs.length) throw new Error('buildEdit 至少需要 1 张参考图');
  const g = { ...qwenLoaders('1', '3', '4', M) };
  const useCache = opts.cache ?? (opts.refs.length > 1);
  const modelNode = useCache ? '2' : '1';
  if (useCache) {
    g['2'] = { class_type: 'QwenImage21Cache', inputs: { model: ['1', 0], device: 'auto', dtype: 'default' } };
  }
  const refs = refImageInputs(opts.refs, 10);
  Object.assign(g, refs.nodes);
  const encId = String(refs.nextId);
  g[encId] = {
    class_type: 'TextEncodeQwenImage21',
    inputs: {
      clip: ['3', 0], prompt: opts.prompt, negative_prompt: opts.negative || '',
      resolution: Math.min(1024, opts.resolution), vae: ['4', 0], ...refs.inputs,
    },
  };
  const samplerId = String(refs.nextId + 1);
  g[samplerId] = {
    class_type: 'KSampler',
    inputs: {
      model: [modelNode, 0], positive: [encId, 0], negative: [encId, 1], latent_image: [encId, 2],
      seed: opts.seed ?? 42, steps: opts.steps, cfg: opts.cfg, sampler_name: opts.sampler, scheduler: opts.scheduler, denoise: 1.0,
    },
  };
  const decodeId = String(refs.nextId + 2);
  g[decodeId] = { class_type: 'VAEDecode', inputs: { samples: [samplerId, 0], vae: ['4', 0] } };
  g[String(refs.nextId + 3)] = {
    class_type: 'SaveImage',
    inputs: { images: [decodeId, 0], filename_prefix: opts.filenamePrefix || 'mvs_edit' },
  };
  return g;
}

/** 2K 放大精修 */
export function buildUpscale(o, M = DEFAULT_MODELS) {
  const g = { '1': { class_type: 'LoadImage', inputs: { image: o.input } } };
  const chain = upscaleChain(['1', 0], 2, o.upscale || {}, M);
  Object.assign(g, chain.nodes);
  g['15'] = { class_type: 'SaveImage', inputs: { images: [chain.lastId, 0], filename_prefix: o.filenamePrefix || 'mvs_up' } };
  return g;
}

/** ComfyUI 原生 BiRefNet 抠图（输出带透明通道 PNG） */
export function buildBiRefNetMatte(o, M = DEFAULT_MODELS) {
  return {
    '1': { class_type: 'LoadImage', inputs: { image: o.input } },
    '2': { class_type: 'LoadBackgroundRemovalModel', inputs: { bg_removal_name: o.modelName || M.birefnet } },
    '3': { class_type: 'RemoveBackground', inputs: { bg_removal_model: ['2', 0], image: ['1', 0] } },
    '4': { class_type: 'InvertMask', inputs: { mask: ['3', 0] } },
    // JoinImageWithAlpha 的 alpha 输入在 ComfyUI 中 0=不透明、1=透明（与 Mask 约定一致，先 InvertMask 得透明蒙版）
    '5': { class_type: 'JoinImageWithAlpha', inputs: { image: ['1', 0], alpha: ['4', 0] } },
    '6': { class_type: 'SaveImage', inputs: { images: ['5', 0], filename_prefix: o.filenamePrefix || 'mvs_matte' } },
  };
}
