// Claude API 호출 (브라우저에서 Anthropic으로 직접). API 키는 메모리에만 있고 어디에도 저장하지 않는다.
import Anthropic from '@anthropic-ai/sdk';
import { FALLBACK_BETA } from './config.js';
import { modelProfile, normalizeModelList } from './models.js';
import {
  ANALYSIS_SYSTEM,
  ANALYSIS_SCHEMA,
  MOTION_SYSTEM,
  buildAnalysisText,
  buildGenerationText,
  buildRevisionText,
  buildFixText,
} from './prompts.js';
import { extractCode, looksLikeProgram, parseJsonLoose, normalizeAnalysis } from './extract.js';

/** 사용자에게 그대로 보여 줄 수 있는 오류. */
export class UserFacingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserFacingError';
  }
}

let cached = { key: '', client: null };

function clientFor(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) throw new UserFacingError('Claude API 키를 입력해 주세요.');
  if (cached.key !== key) {
    cached = {
      key,
      client: new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 20 * 60 * 1000 }),
    };
  }
  return cached.client;
}

/** 키 입력칸을 비우면 메모리의 클라이언트도 버린다. */
export function forgetClient() {
  cached = { key: '', client: null };
}

/** 오류를 한국어 안내 문장으로 바꾼다. (API 키 값은 어떤 경우에도 넣지 않는다) */
export function describeError(err) {
  if (!err) return '알 수 없는 오류가 났습니다.';
  if (err instanceof UserFacingError) return err.message;
  if (err instanceof Anthropic.APIUserAbortError) return '작업을 취소했습니다.';
  if (err instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않습니다. Claude Console에서 발급한 키(sk-ant-…)인지 확인해 주세요.';
  if (err instanceof Anthropic.PermissionDeniedError) return '이 API 키로는 선택한 모델이나 이 기능을 쓸 권한이 없습니다. 다른 모델을 골라 보세요.';
  if (err instanceof Anthropic.NotFoundError) return '선택한 모델을 찾을 수 없습니다. 다른 모델을 골라 보세요.';
  if (err instanceof Anthropic.RateLimitError) return '요청 한도를 넘었습니다. 1~2분 뒤 다시 시도해 주세요.';
  if (err instanceof Anthropic.PaymentRequiredError) return '결제 정보나 크레딧을 확인해 주세요 (Claude Console → Billing).';
  if (err instanceof Anthropic.BadRequestError) {
    const msg = String(err.message || '');
    if (/credit balance/i.test(msg)) return '크레딧 잔액이 부족합니다. Claude Console → Billing에서 충전해 주세요.';
    return `요청이 거절되었습니다: ${msg}`;
  }
  if (err instanceof Anthropic.InternalServerError) return 'Anthropic 서버가 바쁘거나 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.';
  if (err instanceof Anthropic.APIConnectionError) return '네트워크 연결에 실패했습니다. 인터넷 연결을 확인해 주세요.';
  if (err instanceof Anthropic.APIError) return `API 오류 (${err.status ?? '?'}): ${err.message}`;
  return err.message || String(err);
}

/** 키로 쓸 수 있는 모델 목록 (토큰 비용 없음). 키가 틀리면 AuthenticationError. */
export async function listModels(apiKey) {
  const raw = [];
  for await (const m of clientFor(apiKey).models.list({ limit: 100 })) raw.push(m);
  return normalizeModelList(raw);
}

/** 모델 기능에 맞춘 공통 요청 값. */
function requestBase(model, { maxTokens, effort, system, messages }) {
  const profile = modelProfile(model);
  const params = { model: profile.id, max_tokens: profile.maxTokens(maxTokens), system, messages };
  const level = profile.effort(effort);
  if (level) params.output_config = { effort: level };
  if (profile.adaptiveThinking) params.thinking = { type: 'adaptive' };
  if (profile.fallbacks) {
    params.betas = [FALLBACK_BETA];
    params.fallbacks = 'default';
  }
  return { params, profile };
}

function textOf(message) {
  return message.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

function assertFinished(message) {
  if (message.stop_reason === 'refusal') {
    throw new UserFacingError('Claude가 안전 정책에 따라 이 요청을 처리하지 않았습니다. 이미지나 요청 내용을 바꿔 다시 시도해 주세요.');
  }
}

/** 거부 시 자동 대체(fallbacks)를 뺀 요청. 이 기능을 받지 않는 계정용. */
function withoutFallbacks(params) {
  const { fallbacks: _unused, betas, ...rest } = params;
  const others = (betas || []).filter((b) => b !== FALLBACK_BETA);
  return others.length ? { ...rest, betas: others } : rest;
}

/**
 * 스트리밍 요청. 계정이 fallbacks 베타를 받지 않으면(400) 그 옵션을 빼고 한 번 더 보낸다.
 * @returns {Promise<{message: object, messages: Array}>}
 */
async function streamTurn(apiKey, params, opts = {}) {
  try {
    return await streamTurnOnce(apiKey, params, opts);
  } catch (err) {
    if (err instanceof Anthropic.BadRequestError && params.fallbacks && /fallback/i.test(String(err.message))) {
      return streamTurnOnce(apiKey, withoutFallbacks(params), opts);
    }
    throw err;
  }
}

/** 스트리밍 요청 한 번. pause_turn(서버 도구 반복 한도)이면 이어서 다시 보낸다. */
async function streamTurnOnce(apiKey, params, { signal, onEvent } = {}) {
  const client = clientFor(apiKey);
  let messages = params.messages;
  for (let round = 0; round < 5; round++) {
    const stream = client.beta.messages.stream({ ...params, messages }, { signal });
    if (onEvent) {
      stream.on('streamEvent', (event) => onEvent(event));
      stream.on('text', (delta, snapshot) => onEvent({ type: 'text', delta, snapshot }));
    }
    const message = await stream.finalMessage();
    if (message.stop_reason === 'pause_turn') {
      messages = [...messages, { role: 'assistant', content: message.content }];
      continue;
    }
    return { message, messages };
  }
  throw new UserFacingError('홈페이지 분석이 너무 오래 걸려 멈췄습니다. 다시 시도해 주세요.');
}

function imageBlocks(assets, labelOf) {
  const blocks = [];
  assets.forEach((a, i) => {
    blocks.push({ type: 'text', text: labelOf(a, i) });
    blocks.push({ type: 'image', source: { type: 'base64', media_type: a.ai.media_type, data: a.ai.data } });
  });
  return blocks;
}

/**
 * 이미지·홈페이지 분석 → 상품 분석 + 제작 브리프 + 나레이션 대본 + 배경음악 설계.
 * @param {{apiKey:string, model:object, assets:Array, url:string, options:object, signal?:AbortSignal, onStatus?:(s:string)=>void}} args
 */
export async function analyze({ apiKey, model, assets, url, options, signal, onStatus }) {
  const content = [
    ...imageBlocks(assets, (a, i) => `[이미지 ${i + 1}] 파일명: ${a.name}${a.hasAlpha ? ' (투명 배경)' : ''}`),
    { type: 'text', text: buildAnalysisText({ url, imageCount: assets.length, options }) },
  ];
  const { params: base, profile } = requestBase(model, {
    maxTokens: 32000,
    effort: 'medium',
    system: ANALYSIS_SYSTEM,
    messages: [{ role: 'user', content }],
  });
  if (url) base.tools = [{ type: profile.webFetchType, name: 'web_fetch', max_uses: 4, max_content_tokens: 40000 }];

  const jsonOnly = () => ({
    ...base,
    system: `${ANALYSIS_SYSTEM}\n\nRespond with one JSON object only (no prose, no code fence) that matches this JSON schema:\n${JSON.stringify(ANALYSIS_SCHEMA)}`,
  });
  const withFormat = () => ({
    ...base,
    output_config: { ...(base.output_config || {}), format: { type: 'json_schema', schema: ANALYSIS_SCHEMA } },
  });

  const onEvent = (ev) => {
    if (ev.type !== 'content_block_start') return;
    const t = ev.content_block?.type;
    if (t === 'server_tool_use') onStatus?.('홈페이지를 읽는 중…');
    else if (t === 'thinking') onStatus?.('상품을 분석하는 중…');
    else if (t === 'text') onStatus?.('분석 결과·브리프·나레이션·음악 설계를 정리하는 중…');
  };

  onStatus?.(url ? '홈페이지와 이미지를 분석하는 중…' : '이미지를 분석하는 중…');
  let result;
  if (!profile.structured) {
    result = await streamTurn(apiKey, jsonOnly(), { signal, onEvent });
  } else {
    try {
      result = await streamTurn(apiKey, withFormat(), { signal, onEvent });
    } catch (err) {
      // 구조화 출력과 도구 조합을 받지 않는 경우: 같은 요청을 JSON 지시문으로 다시 보낸다
      if (err instanceof Anthropic.BadRequestError && /output_config|format|schema|structured/i.test(String(err.message))) {
        result = await streamTurn(apiKey, jsonOnly(), { signal, onEvent });
      } else {
        throw err;
      }
    }
  }
  const { message } = result;
  assertFinished(message);
  if (message.stop_reason === 'max_tokens') throw new UserFacingError('분석 결과가 너무 길어 잘렸습니다. 이미지 수를 줄여 다시 시도해 주세요.');
  let raw;
  try {
    raw = parseJsonLoose(textOf(message));
  } catch {
    throw new UserFacingError('분석 결과를 읽지 못했습니다. 다시 시도해 주세요.');
  }
  return normalizeAnalysis(raw, assets.length, options.duration, options.concept);
}

function motionParams(model, messages) {
  return requestBase(model, {
    maxTokens: 64000,
    effort: 'high',
    system: [{ type: 'text', text: MOTION_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages,
  }).params;
}

function progressHandler(onProgress) {
  return (ev) => {
    if (ev.type === 'content_block_start' && ev.content_block?.type === 'thinking') onProgress?.({ phase: 'thinking' });
    if (ev.type === 'text') onProgress?.({ phase: 'writing', text: ev.snapshot });
  };
}

async function runMotionTurn(apiKey, model, messages, { signal, onProgress }) {
  onProgress?.({ phase: 'waiting' });
  const { message } = await streamTurn(apiKey, motionParams(model, messages), { signal, onEvent: progressHandler(onProgress) });
  assertFinished(message);
  const text = textOf(message);
  const code = extractCode(text);
  if (message.stop_reason === 'max_tokens') {
    throw new UserFacingError('코드가 너무 길어 중간에 잘렸습니다. 길이를 줄이거나 다시 생성해 주세요.');
  }
  if (!looksLikeProgram(code)) throw new UserFacingError('Claude 응답에서 render 함수를 찾지 못했습니다. 다시 생성해 주세요.');
  const history = [...messages, { role: 'assistant', content: message.content }];
  return { code, history, usage: message.usage };
}

/**
 * 모션그래픽 코드 생성.
 * @param {{apiKey:string, model:object, images:Array, options:object, palette:object, analysis:object, brief:string,
 *          missingHomepageLabels:string[], soundPlan:object, signal?:AbortSignal, onProgress?:(p:object)=>void}} args
 */
export async function generateMotion({ apiKey, model, images, options, palette, analysis, brief, missingHomepageLabels, soundPlan, signal, onProgress }) {
  const text = buildGenerationText({ options, palette, images, missingHomepageLabels, analysis, brief, soundPlan });
  const content = [
    ...imageBlocks(images, (a, i) => `env.images[${i}] — [${a.label}]`),
    // 이미지·지시문까지 캐시해 두면 수정 요청 때 다시 보내는 비용이 줄어든다
    { type: 'text', text, cache_control: { type: 'ephemeral' } },
  ];
  return runMotionTurn(apiKey, model, [{ role: 'user', content }], { signal, onProgress });
}

/** 사용자의 수정 요청 반영. */
export function reviseMotion({ apiKey, model, history, instruction, options, palette, signal, onProgress }) {
  const messages = [...history, { role: 'user', content: buildRevisionText({ instruction, options, palette }) }];
  return runMotionTurn(apiKey, model, messages, { signal, onProgress });
}

/** 미리보기 실행 오류를 Claude가 고치게 한다. */
export function fixMotion({ apiKey, model, history, error, signal, onProgress }) {
  const messages = [
    ...history,
    { role: 'user', content: buildFixText({ message: error.message, t: error.t, line: error.line, lineText: error.lineText }) },
  ];
  return runMotionTurn(apiKey, model, messages, { signal, onProgress });
}
