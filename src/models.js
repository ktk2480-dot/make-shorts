// Claude 모델 목록과 모델별 요청 옵션
import { MODEL, MODEL_LABEL } from './config.js';

/** 서버 쪽 거부 대체(fallbacks: "default")를 받는 모델. 그 밖은 보내지 않는다. */
const FALLBACK_MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1']);

/** web_fetch_20260209(동적 필터링)를 쓰는 모델. 나머지는 기본형 web_fetch_20250910. */
const NEW_WEB_TOOLS = /^claude-(fable|mythos|opus-5|opus-4-[6-9]|sonnet-5|sonnet-4-6)/;

/** 목록을 못 불러올 때 쓰는 기본 목록 (기능 정보 없음 → 기본 옵션). */
export const FALLBACK_LIST = [
  { id: MODEL, display_name: MODEL_LABEL, created_at: '', max_tokens: 128000, capabilities: null },
  { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '', max_tokens: 128000, capabilities: null },
  { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '', max_tokens: 128000, capabilities: null },
  { id: 'claude-fable-5-2', display_name: 'Claude Fable 5.2', created_at: '', max_tokens: 128000, capabilities: null },
];

function supported(node) {
  return !!node && node.supported === true;
}

/**
 * Models API 응답 → 화면에 보여 줄 목록 (최신순). 이미지 입력을 못 받는 모델과 아주 오래된 모델은 뺀다.
 */
export function normalizeModelList(raw) {
  const list = (raw || [])
    .filter((m) => m && typeof m.id === 'string' && m.id.startsWith('claude-'))
    .filter((m) => !/^claude-(2|3|instant)/.test(m.id))
    .filter((m) => !m.capabilities || m.capabilities.image_input === undefined || supported(m.capabilities.image_input))
    .map((m) => ({
      id: m.id,
      display_name: m.display_name || m.id,
      created_at: m.created_at || '',
      max_tokens: Number(m.max_tokens) || 64000,
      capabilities: m.capabilities || null,
    }));
  list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return list;
}

/** 기본 선택: Sonnet 5.5 → 가장 최신 Sonnet → 첫 모델. */
export function pickDefaultModel(list) {
  return (
    list.find((m) => m.id === MODEL) ||
    list.find((m) => /sonnet/.test(m.id)) ||
    list[0] ||
    FALLBACK_LIST[0]
  );
}

const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * 모델 기능에 맞춘 요청 옵션.
 * @returns {{id:string, maxTokens:(n:number)=>number, effort:(want:string)=>string|null, structured:boolean,
 *   adaptiveThinking:boolean, fallbacks:boolean, webFetchType:string}}
 */
export function modelProfile(model) {
  const m = model || FALLBACK_LIST[0];
  const caps = m.capabilities;
  const known = !!caps;
  const effortSupported = known ? supported(caps.effort) : true;
  const levels = known ? EFFORT_ORDER.filter((l) => supported(caps.effort?.[l])) : ['low', 'medium', 'high'];
  return {
    id: m.id,
    maxTokens: (want) => Math.max(1024, Math.min(want, m.max_tokens || want)),
    effort(want) {
      if (!effortSupported || !levels.length) return null;
      if (levels.includes(want)) return want;
      // 원하는 단계가 없으면 그보다 낮은 단계 중 가장 높은 것
      const idx = EFFORT_ORDER.indexOf(want);
      for (let i = idx; i >= 0; i--) if (levels.includes(EFFORT_ORDER[i])) return EFFORT_ORDER[i];
      return levels[0];
    },
    structured: known ? supported(caps.structured_outputs) : true,
    adaptiveThinking: known ? supported(caps.thinking?.types?.adaptive) : true,
    fallbacks: FALLBACK_MODELS.has(m.id),
    webFetchType: NEW_WEB_TOOLS.test(m.id) ? 'web_fetch_20260209' : 'web_fetch_20250910',
  };
}
