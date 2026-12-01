// Anthropic API·홈페이지·이미지 변환 서비스를 흉내 낸다. 실제 외부 접속(음성 모델 포함)은 모두 막는다.
// 작업 스레드(음성 합성)의 요청까지 가로채려고 브라우저 컨텍스트 단위로 등록한다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.resolve(here, '../fixtures');
export const TEST_KEY = 'sk-ant-api03-TEST-not-a-real-key';
export const SAMPLE_CODE = fs.readFileSync(path.join(FIXTURES, 'sample-motion.js'), 'utf8');
export const BUGGY_CODE = SAMPLE_CODE.replace(
  '  // 장면 1',
  '  if (t > 2.5) {\n    const missing = env.images[99];\n    ctx.drawImage(missing.bitmap, 0, 0);\n  }\n  // 장면 1'
);

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-expose-headers': '*',
};

const caps = (over = {}) => ({
  image_input: { supported: true },
  structured_outputs: { supported: true },
  thinking: { supported: true, types: { enabled: { supported: false }, adaptive: { supported: true } } },
  effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: { supported: true }, max: { supported: true } },
  ...over,
});

export const MODELS = [
  { type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-10-20T00:00:00Z', max_input_tokens: 1000000, max_tokens: 128000, capabilities: caps() },
  { type: 'model', id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-10-01T00:00:00Z', max_input_tokens: 1000000, max_tokens: 128000, capabilities: caps() },
  { type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '2026-09-15T00:00:00Z', max_input_tokens: 1000000, max_tokens: 128000, capabilities: caps() },
  {
    type: 'model',
    id: 'claude-haiku-4-5',
    display_name: 'Claude Haiku 4.5',
    created_at: '2025-10-01T00:00:00Z',
    max_input_tokens: 200000,
    max_tokens: 64000,
    capabilities: caps({ effort: { supported: false }, thinking: { supported: true, types: { enabled: { supported: true }, adaptive: { supported: false } } } }),
  },
];

function sse(events) {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

/** Messages API 스트리밍 응답 (thinking → [web_fetch] → text). */
export function messageStream({ text, model = 'claude-sonnet-5-5', withThinking = true, fetchUrl = null, stopReason = 'end_turn' }) {
  const events = [
    {
      type: 'message_start',
      message: {
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1200, output_tokens: 1 },
      },
    },
  ];
  let i = 0;
  if (withThinking) {
    events.push(
      { type: 'content_block_start', index: i, content_block: { type: 'thinking', thinking: '', signature: '' } },
      { type: 'content_block_delta', index: i, delta: { type: 'signature_delta', signature: 'test-signature' } },
      { type: 'content_block_stop', index: i }
    );
    i++;
  }
  if (fetchUrl) {
    events.push(
      { type: 'content_block_start', index: i, content_block: { type: 'server_tool_use', id: 'srvtoolu_test', name: 'web_fetch', input: {} } },
      { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ url: fetchUrl }) } },
      { type: 'content_block_stop', index: i }
    );
    i++;
    events.push(
      {
        type: 'content_block_start',
        index: i,
        content_block: {
          type: 'web_fetch_tool_result',
          tool_use_id: 'srvtoolu_test',
          content: {
            type: 'web_fetch_result',
            url: fetchUrl,
            retrieved_at: '2026-12-01T00:00:00Z',
            content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: '민트 보틀 상품 페이지' }, title: '민트 보틀' },
          },
        },
      },
      { type: 'content_block_stop', index: i }
    );
    i++;
  }
  events.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } });
  for (let p = 0; p < text.length; p += 300) {
    events.push({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: text.slice(p, p + 300) } });
  }
  events.push(
    { type: 'content_block_stop', index: i },
    { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 900 } },
    { type: 'message_stop' }
  );
  return sse(events);
}

export function analysisResult({ imageCount, withHomepage }) {
  return {
    product_name: '민트 보틀',
    brand_name: 'MINTY',
    category: '생활용품 · 텀블러',
    summary: '가볍고 시원한 민트색 보틀입니다. 휴대가 쉽고 디자인이 깔끔합니다.',
    key_features: ['가벼운 무게', '보냉 12시간', '친환경 소재'],
    target_audience: '출퇴근·운동을 하는 20~30대',
    selling_points: ['한 손에 쏙', '선명한 민트 컬러'],
    mood_keywords: ['청량', '산뜻', '미니멀'],
    headline_options: ['청량함을 한 병에', '오늘의 민트 한 모금'],
    cta: '지금 구매하기',
    price_or_offer: '',
    palette: { primary: '#0E9F8A', secondary: '#BFF3E5', accent: '#E5002B', background: '#F3FDFA', text: '#0B2B26' },
    images: Array.from({ length: imageCount }, (_, k) => ({
      index: k + 1,
      description: ['투명 배경 보틀 상품 컷', '햇살 아래 연출 컷', '원형 패턴 디테일'][k] || '이미지',
      role: ['product', 'lifestyle', 'detail'][k] || 'other',
      focus_x: 0.5,
      focus_y: 0.45,
      use_priority: k + 1,
    })),
    homepage: withHomepage
      ? {
          fetched: true,
          notes: '상품명·특징·대표 이미지 2개를 찾았습니다.',
          image_urls: ['https://shop.example.test/img/main.jpg', 'https://shop.example.test/img/missing.jpg'],
        }
      : { fetched: false, notes: '', image_urls: [] },
    motion_brief: '0.0–4.0초: 이미지 1을 크게 띄우고 “청량함을 한 병에”\n4.0–8.0초: 이미지 2·3 그리드와 특징 3개\n8.0–11.5초: 디테일 푸시인\n11.5–15.0초: 엔드카드 “지금 구매하기”',
    narration: [
      { start: 0.5, end: 3.5, text: '청량함을 한 병에 담았어요.' },
      { start: 4.5, end: 8.0, text: '가볍고 시원한 민티 민트 보틀.' },
      { start: 11.5, end: 14.5, text: '지금 바로 만나 보세요!' },
    ],
    music: {
      style: 'upbeat_pop',
      bpm: 116,
      key: 'D',
      mode: 'major',
      progression: [1, 5, 6, 4],
      sections: [
        { start: 0, end: 4, energy: 2 },
        { start: 4, end: 11, energy: 4 },
        { start: 11, end: 15, energy: 3 },
      ],
      sfx: [
        { time: 4, type: 'whoosh' },
        { time: 8, type: 'pop' },
        { time: 11.2, type: 'impact' },
      ],
      ending: 'hit',
    },
  };
}

/**
 * @param {import('@playwright/test').Page} page
 */
export async function installMocks(page, { codes = [SAMPLE_CODE], modelsStatus = 200, rejectFallbacks = false, rejectFormat = false } = {}) {
  const ctx = page.context();
  const calls = [];
  const blocked = [];
  let generation = 0;

  // 1) 시험 대상 사이트 말고는 외부 접속을 모두 막는다 (가장 먼저 등록 = 가장 나중에 검사)
  const allowed = new URL(process.env.LIVE_URL || 'http://localhost:4791/').origin;
  await ctx.route(
    (url) => url.origin !== allowed,
    (route) => {
      blocked.push(route.request().url());
      return route.abort('blockedbyclient');
    }
  );

  // 2) 이미지 변환 서비스: 실패로 흉내
  await ctx.route('https://images.weserv.nl/**', (route) => route.fulfill({ status: 404, headers: CORS, body: 'not found' }));

  // 3) 홈페이지 이미지: main.jpg 만 성공
  await ctx.route('https://shop.example.test/**', (route) => {
    if (route.request().url().endsWith('/img/main.jpg')) {
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'image/jpeg' }, body: fs.readFileSync(path.join(FIXTURES, 'homepage.jpg')) });
    }
    return route.fulfill({ status: 404, body: 'missing' });
  });

  // 4) Anthropic API
  await ctx.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    // headers()는 보안 헤더(authorization 등)를 빼므로 allHeaders()를 쓴다
    calls.push({ method: req.method(), path: url.pathname, search: url.search, headers: await req.allHeaders(), body });
    const json = (status, data) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(data) });

    if (url.pathname.startsWith('/v1/models')) {
      if (modelsStatus !== 200) return json(modelsStatus, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      if (url.pathname === '/v1/models') {
        return json(200, { data: MODELS, has_more: false, first_id: MODELS[0].id, last_id: MODELS.at(-1).id });
      }
      const one = MODELS.find((m) => url.pathname.endsWith(m.id));
      return one ? json(200, one) : json(404, { type: 'error', error: { type: 'not_found_error', message: 'model' } });
    }
    if (url.pathname === '/v1/messages') {
      if (rejectFallbacks && body.fallbacks) return json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'fallbacks: this feature is not enabled for your organization' } });
      if (rejectFormat && body.output_config?.format && body.tools) {
        return json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'output_config.format: not supported together with these tools' } });
      }
      const isAnalysis = typeof body.system === 'string';
      let text;
      let fetchUrl = null;
      if (isAnalysis) {
        const imageCount = body.messages[0].content.filter((b) => b.type === 'image').length;
        const withHomepage = !!body.tools;
        fetchUrl = withHomepage ? 'https://shop.example.test/products/1' : null;
        text = JSON.stringify(analysisResult({ imageCount, withHomepage }));
      } else {
        const code = codes[Math.min(generation, codes.length - 1)];
        generation++;
        text = `\`\`\`javascript\n${code}\n\`\`\``;
      }
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'text/event-stream' }, body: messageStream({ text, fetchUrl, model: body.model }) });
    }
    return json(404, {});
  });

  calls.blocked = blocked;
  return calls;
}
