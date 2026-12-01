// Claude 응답에서 코드·JSON 꺼내기
import { normalizeNarration } from './audio/narration.js';
import { normalizeMusicSpec } from './audio/music.js';

/** 가장 긴 ```js 코드 블록을 꺼낸다. 닫는 ``` 가 없으면(잘림) 여는 줄 뒤 전체를 쓴다. */
export function extractCode(text) {
  const src = String(text || '');
  const fence = /```[ \t]*([A-Za-z0-9_+-]*)[^\n]*\n([\s\S]*?)```/g;
  let best = '';
  let m;
  while ((m = fence.exec(src))) {
    const lang = m[1].toLowerCase();
    if (lang && !['js', 'javascript', 'mjs', 'ecmascript'].includes(lang)) continue;
    if (m[2].length > best.length) best = m[2];
  }
  if (!best) {
    const open = /```[ \t]*(?:js|javascript)?[^\n]*\n([\s\S]*)$/i.exec(src);
    if (open) best = open[1];
    else if (/function\s+render\s*\(|render\s*=\s*(?:function|\()/.test(src)) best = src;
  }
  return best.trim();
}

/** render 함수가 정의된 것처럼 보이는지 (실행 전 빠른 점검). */
export function looksLikeProgram(code) {
  return /function\s+render\s*\(|(?:const|let|var)\s+render\s*=/.test(code || '');
}

/** 앞뒤 설명이나 ``` 가 붙어 있어도 첫 JSON 객체를 꺼낸다. */
export function parseJsonLoose(text) {
  const src = String(text || '').trim();
  try {
    return JSON.parse(src);
  } catch {
    /* continue */
  }
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(src);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      /* continue */
    }
  }
  const start = src.indexOf('{');
  const end = src.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(src.slice(start, end + 1));
  }
  throw new SyntaxError('응답에서 JSON을 찾지 못했습니다.');
}

/** 분석 결과를 화면·프롬프트에서 안전하게 쓸 수 있게 정리한다. */
export function normalizeAnalysis(raw, imageCount, duration = 15, conceptId = 'custom') {
  const a = raw && typeof raw === 'object' ? raw : {};
  const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const list = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const clamp01 = (v) => Math.min(1, Math.max(0, num(v, 0.5)));
  const images = (Array.isArray(a.images) ? a.images : [])
    .map((im) => ({
      index: Math.round(num(im?.index, 0)),
      description: str(im?.description),
      role: str(im?.role) || 'other',
      focus_x: clamp01(im?.focus_x),
      focus_y: clamp01(im?.focus_y),
      use_priority: Math.min(5, Math.max(1, Math.round(num(im?.use_priority, 3)))),
    }))
    .filter((im) => im.index >= 1 && im.index <= imageCount);
  const hp = a.homepage && typeof a.homepage === 'object' ? a.homepage : {};
  const urls = list(hp.image_urls).filter((u) => /^https?:\/\//i.test(u));
  return {
    product_name: str(a.product_name),
    brand_name: str(a.brand_name),
    category: str(a.category),
    summary: str(a.summary),
    key_features: list(a.key_features),
    target_audience: str(a.target_audience),
    selling_points: list(a.selling_points),
    mood_keywords: list(a.mood_keywords),
    headline_options: list(a.headline_options),
    cta: str(a.cta),
    price_or_offer: str(a.price_or_offer),
    palette: a.palette && typeof a.palette === 'object' ? { ...a.palette } : null,
    images,
    homepage: { fetched: !!hp.fetched, notes: str(hp.notes), image_urls: [...new Set(urls)].slice(0, 10) },
    motion_brief: str(a.motion_brief),
    narration: normalizeNarration(a.narration, duration),
    music: normalizeMusicSpec(a.music, duration, conceptId),
  };
}
