// 이미지 불러오기·줄이기: 영상용(최대 2048px)과 Claude 분석용(최대 1568px JPEG)

const RENDER_MAX = 2048;
const AI_MAX = 1568;
const MIN_SIDE = 120;

/** 홈페이지 이미지가 CORS로 막힐 때 거쳐 가는 공개 이미지 변환 서비스. */
export const IMAGE_PROXY = 'https://images.weserv.nl/';

let idSeq = 0;
function newId() {
  idSeq += 1;
  return (globalThis.crypto?.randomUUID?.() || `img-${Date.now()}-${idSeq}`);
}

export class ImageLoadError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ImageLoadError';
  }
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new ImageLoadError('이미지를 변환하지 못했습니다.'))), type, quality);
  });
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function decode(blob) {
  const isSvg = /svg/i.test(blob.type);
  if (!isSvg) {
    try {
      return await createImageBitmap(blob);
    } catch {
      /* fall through to <img> decoding */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 1024;
    const h = img.naturalHeight || 1024;
    const scale = isSvg ? Math.max(1, 1600 / Math.max(w, h)) : 1;
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await createImageBitmap(c);
  } catch {
    throw new ImageLoadError('이미지 형식을 읽을 수 없습니다. JPG·PNG·WEBP로 바꿔 주세요.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function detectAlpha(bitmap, type) {
  if (!/png|webp|gif|avif|svg/i.test(type)) return false;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 245) transparent++;
  return transparent > size * size * 0.02;
}

function scaled(bitmap, max) {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  return { w: Math.max(1, Math.round(bitmap.width * scale)), h: Math.max(1, Math.round(bitmap.height * scale)) };
}

async function resize(bitmap, max, type, quality, background) {
  const { w, h } = scaled(bitmap, max);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  return { blob: await canvasToBlob(c, type, quality), w, h };
}

/**
 * Blob → 앱에서 쓰는 이미지 자료.
 * @returns {Promise<{id:string,name:string,source:'upload'|'homepage',url:string,blob:Blob,width:number,height:number,
 *   hasAlpha:boolean,thumbUrl:string,ai:{media_type:string,data:string}}>}
 */
export async function assetFromBlob(blob, { name = 'image', source = 'upload', url = '' } = {}) {
  if (/heic|heif/i.test(blob.type) || /\.(heic|heif)$/i.test(name)) {
    throw new ImageLoadError('HEIC 사진은 브라우저가 읽지 못합니다. JPG나 PNG로 바꿔 올려 주세요.');
  }
  const bitmap = await decode(blob);
  try {
    if (Math.min(bitmap.width, bitmap.height) < MIN_SIDE) {
      throw new ImageLoadError(`이미지가 너무 작습니다 (${bitmap.width}×${bitmap.height}).`);
    }
    const hasAlpha = detectAlpha(bitmap, blob.type);
    const render = await resize(bitmap, RENDER_MAX, hasAlpha ? 'image/png' : 'image/jpeg', 0.92, hasAlpha ? null : '#ffffff');
    const ai = await resize(bitmap, AI_MAX, 'image/jpeg', 0.85, '#ffffff');
    return {
      id: newId(),
      name,
      source,
      url,
      blob: render.blob,
      width: render.w,
      height: render.h,
      hasAlpha,
      thumbUrl: URL.createObjectURL(render.blob),
      ai: { media_type: 'image/jpeg', data: await blobToBase64(ai.blob) },
    };
  } finally {
    bitmap.close?.();
  }
}

export function releaseAsset(asset) {
  if (asset?.thumbUrl) URL.revokeObjectURL(asset.thumbUrl);
}

export function proxiedUrl(url) {
  return `${IMAGE_PROXY}?url=${encodeURIComponent(url)}&w=2048&h=2048&fit=inside&we`;
}

async function fetchBlob(url, signal) {
  const res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
  if (!res.ok) throw new ImageLoadError(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (!blob.size) throw new ImageLoadError('빈 파일');
  return blob;
}

/** 홈페이지 이미지 주소 → 이미지 자료. 직접 받기가 막히면 이미지 변환 서비스를 거친다. */
export async function assetFromUrl(url, { label, signal } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new ImageLoadError('주소 형식이 아닙니다.');
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new ImageLoadError('http(s) 주소만 쓸 수 있습니다.');
  const name = label || decodeURIComponent(parsed.pathname.split('/').pop() || parsed.hostname);
  let lastError;
  for (const [via, target] of [
    ['direct', parsed.href],
    ['proxy', proxiedUrl(parsed.href)],
  ]) {
    try {
      const blob = await fetchBlob(target, signal);
      const asset = await assetFromBlob(blob, { name, source: 'homepage', url: parsed.href });
      asset.via = via;
      return asset;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }
  throw lastError instanceof ImageLoadError ? lastError : new ImageLoadError('이미지를 불러오지 못했습니다.');
}

/** 동시에 limit개씩 처리한다. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { ok: true, value: await fn(items[i], i) };
      } catch (error) {
        results[i] = { ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
