// 색 계산과 색감(palette) 결정
import { PALETTES, DEFAULT_CUSTOM_COLORS, findById } from './config.js';

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function parseHex(value) {
  const m = HEX_RE.exec(String(value || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function toHex({ r, g, b }) {
  const c = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

export function normalizeHex(value, fallback) {
  const rgb = parseHex(value);
  return rgb ? toHex(rgb) : fallback;
}

function channel(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function luminance(hex) {
  const rgb = parseHex(hex) || { r: 0, g: 0, b: 0 };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** 배경색 위에서 더 잘 읽히는 글자색(거의 검정 또는 흰색). */
export function contrastText(bg) {
  return contrastRatio(bg, '#111111') >= contrastRatio(bg, '#FFFFFF') ? '#111111' : '#FFFFFF';
}

const MINT = findById(PALETTES, 'mint').colors;

/**
 * 옵션과 분석 결과로 실제 사용할 색감을 정한다.
 * @returns {{primary:string, secondary:string, accent:string, background:string, text:string}}
 */
export function resolvePalette(options, analysis) {
  const preset = findById(PALETTES, options.palette);
  let base;
  if (preset.id === 'custom') {
    const c = { ...DEFAULT_CUSTOM_COLORS, ...(options.customColors || {}) };
    base = { ...c, text: '' };
  } else if (preset.colors) {
    base = { ...preset.colors };
  } else {
    base = { ...MINT, ...((analysis && analysis.palette) || {}) };
  }
  const palette = {
    primary: normalizeHex(base.primary, MINT.primary),
    secondary: normalizeHex(base.secondary, MINT.secondary),
    accent: normalizeHex(base.accent, MINT.accent),
    background: normalizeHex(base.background, MINT.background),
    text: normalizeHex(base.text, ''),
  };
  if (!palette.text || contrastRatio(palette.text, palette.background) < 4.5) {
    palette.text = contrastText(palette.background);
  }
  return palette;
}

/** 색감 설명 문장 (프롬프트용). */
export function describePalette(options) {
  const preset = findById(PALETTES, options.palette);
  if (preset.id === 'auto') return '자동 — 상품·브랜드 색에서 추출';
  const colors = preset.id === 'custom' ? { ...DEFAULT_CUSTOM_COLORS, ...options.customColors } : preset.colors;
  const list = Object.entries(colors)
    .map(([k, v]) => `${k} ${normalizeHex(v, v)}`)
    .join(', ');
  return `${preset.label} (고정) — ${list}`;
}
