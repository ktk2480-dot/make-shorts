// Claude에게 보내는 지시문(system prompt)과 요청문 만들기
import { CONCEPTS, SIZES, LANGS, FPS, MUSIC_STYLES, KEY_NAMES, SFX_TYPES, findById } from './config.js';
import { describePalette } from './color.js';

/* ------------------------------------------------------------------ */
/* 1. 분석 (이미지 + 홈페이지 → 상품 분석 + 모션그래픽 제작 브리프)     */
/* ------------------------------------------------------------------ */

export const ANALYSIS_SYSTEM = `You are a senior e-commerce marketing strategist and motion-graphics art director.
You analyze product images and/or a product homepage, then write a production brief for a short promotional motion graphic.

How to work:
- Look carefully at every attached image. Identify the product, brand, materials, colors, packaging text, and what each image is best used for (hero shot, product cut-out, detail close-up, lifestyle scene, logo, texture).
- If a homepage URL is given, fetch it with the web_fetch tool. You may fetch up to 3 pages of the same site when the first page is a listing or the product details are on a linked page. Extract product names, prices or offers, key claims, brand tone, and the absolute URLs of the main product images (jpg/png/webp/avif; not icons, sprites, tracking pixels or tiny thumbnails; prefer the largest variant). Never invent URLs: list only URLs that literally appear in the fetched content, at most 10. If fetching fails or the page has no usable content, set homepage.fetched to false, explain why in homepage.notes, and work from the images.
- Base every claim on what you actually saw. Do not invent prices, discounts, certifications or numbers; use an empty string when unknown.
- Write every text value in Korean (product and brand names may stay in their original language). On-screen copy — headline_options, cta, and the quoted copy inside motion_brief — must be in the on-screen language the user requested.
- headline_options: 3-5 short, punchy promotional headlines (when Korean, at most about 14 characters each).
- palette: #RRGGBB colors. If the user fixed a palette, return exactly that palette. Otherwise derive it from the product and brand colors and make sure text is readable on the background (contrast at least 4.5:1).
- images: one entry per attached image; index is the N of its [이미지 N] label. focus_x and focus_y mark the visually important point (0..1 from left and top) so crops keep it. use_priority is 1 (must feature prominently) to 5 (optional). Return an empty array when no images are attached.
- motion_brief: a complete production brief in Korean that another motion designer can execute without seeing anything else. Include the overall concept and mood, pacing, typography (choose from the available fonts), color usage, then a scene-by-scene storyboard with exact time ranges that cover the whole duration (for example "0.0–3.5초"). For each scene give: which images (by label), the composition for the requested aspect ratio, the exact on-screen copy, the animation and the transition. Plan roughly one scene per 3-5 seconds and finish with a 2.5-4 second end card (brand or product name + call to action). Every usable image should appear at least once; priority-1 images get the biggest moments. Refer to uploaded images as "이미지 1", "이미지 2"… and to homepage images as "홈페이지 이미지 A", "B"… in the order of homepage.image_urls. Note in each scene which narration line plays and which sound effect lands, so the animation beats line up with the sound.
- narration: the voice-over script, read by a bright, clear young female announcer (낭랑하고 밝은 20대 여성 아나운서 톤), in the on-screen language. Cover the video in 2-8 lines that follow the storyboard; each line is one or two short, natural spoken sentences that sell the product. Timing: first start at 0.3 s or later, lines never overlap, gaps of at least 0.3 s, last end at most duration − 0.3 s. Speaking rate is about 6 Korean syllables (or 2.5 English words) per second, so each line's text must fit its own time range. Write numbers, prices, units, symbols and Latin-letter brand names the way they are pronounced, in Hangul (29,900원 → 이만 구천구백 원, 50% → 오십 퍼센트, MINTY → 민티). No emojis, no stage directions, no speaker labels.
- music: the design of a synthesized background track. style: the listed id that best fits the concept and product; bpm inside that style's range; key and mode (major for bright and cheerful, minor for premium, tech or cinematic moods); progression: 4 scale degrees from 1-7 such as [1, 5, 6, 4]; sections: contiguous ranges that cover 0..duration with energy 1-5 following the storyboard (build up, peak at the key reveal, settle under the end card); sfx: 3-12 cues at storyboard moments — whoosh or swipe on transitions, riser just before a big reveal, impact on the hero reveal or end card, pop on badges and price tags, sparkle on premium shine, click on UI-like accents; ending: "hit" for punchy ads, "fade" for calm ones.`;

const S = (description) => ({ type: 'string', description });

export const ANALYSIS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'product_name', 'brand_name', 'category', 'summary', 'key_features', 'target_audience',
    'selling_points', 'mood_keywords', 'headline_options', 'cta', 'price_or_offer',
    'palette', 'images', 'homepage', 'motion_brief', 'narration', 'music',
  ],
  properties: {
    product_name: S('상품 이름'),
    brand_name: S('브랜드 이름, 모르면 빈 문자열'),
    category: S('상품 분류'),
    summary: S('상품 요약 2~3문장'),
    key_features: { type: 'array', items: { type: 'string' } },
    target_audience: S('주요 고객'),
    selling_points: { type: 'array', items: { type: 'string' } },
    mood_keywords: { type: 'array', items: { type: 'string' } },
    headline_options: { type: 'array', items: { type: 'string' } },
    cta: S('행동 유도 문구'),
    price_or_offer: S('확인된 가격·혜택, 없으면 빈 문자열'),
    palette: {
      type: 'object',
      additionalProperties: false,
      required: ['primary', 'secondary', 'accent', 'background', 'text'],
      properties: {
        primary: S('#RRGGBB'),
        secondary: S('#RRGGBB'),
        accent: S('#RRGGBB'),
        background: S('#RRGGBB'),
        text: S('#RRGGBB'),
      },
    },
    images: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['index', 'description', 'role', 'focus_x', 'focus_y', 'use_priority'],
        properties: {
          index: { type: 'integer' },
          description: S('이미지 설명'),
          role: { type: 'string', enum: ['hero', 'product', 'detail', 'lifestyle', 'logo', 'texture', 'other'] },
          focus_x: { type: 'number' },
          focus_y: { type: 'number' },
          use_priority: { type: 'integer' },
        },
      },
    },
    homepage: {
      type: 'object',
      additionalProperties: false,
      required: ['fetched', 'notes', 'image_urls'],
      properties: {
        fetched: { type: 'boolean' },
        notes: S('홈페이지에서 확인한 내용 또는 실패 이유'),
        image_urls: { type: 'array', items: { type: 'string' } },
      },
    },
    motion_brief: S('모션그래픽 제작 브리프 (장면별 스토리보드 포함)'),
    narration: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['start', 'end', 'text'],
        properties: { start: { type: 'number' }, end: { type: 'number' }, text: S('나레이션 문장 (발음대로 쓴 한글)') },
      },
    },
    music: {
      type: 'object',
      additionalProperties: false,
      required: ['style', 'bpm', 'key', 'mode', 'progression', 'sections', 'sfx', 'ending'],
      properties: {
        style: { type: 'string', enum: MUSIC_STYLES.map((s) => s.id) },
        bpm: { type: 'integer' },
        key: { type: 'string', enum: KEY_NAMES },
        mode: { type: 'string', enum: ['major', 'minor'] },
        progression: { type: 'array', items: { type: 'integer' } },
        sections: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['start', 'end', 'energy'],
            properties: { start: { type: 'number' }, end: { type: 'number' }, energy: { type: 'integer' } },
          },
        },
        sfx: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['time', 'type'],
            properties: { time: { type: 'number' }, type: { type: 'string', enum: SFX_TYPES.map((s) => s.id) } },
          },
        },
        ending: { type: 'string', enum: ['hit', 'fade'] },
      },
    },
  },
};

const MUSIC_GUIDE = MUSIC_STYLES.map((s) => `- ${s.id} (${s.label}, ${s.bpm[0]}–${s.bpm[1]} bpm)`).join('\n');

export const FONT_GUIDE = `- Pretendard (400/700/900) — 깔끔한 고딕, 제목·본문 모두
- Black Han Sans — 아주 굵고 강한 제목용
- Gowun Batang (700) — 우아한 명조, 프리미엄·감성
- Jua — 둥글고 귀여운 느낌`;

export function describeOptions(options) {
  const size = findById(SIZES, options.size);
  const concept = findById(CONCEPTS, options.concept);
  const lang = findById(LANGS, options.lang);
  const conceptText =
    concept.id === 'custom'
      ? `직접 입력 — ${options.conceptCustom || '(내용 없음)'}`
      : `${concept.label} — ${concept.hint}${options.conceptCustom ? ` / 추가: ${options.conceptCustom}` : ''}`;
  return [
    `- 컨셉: ${conceptText}`,
    `- 색감: ${describePalette(options)}`,
    `- 화면 크기: ${size.w}×${size.h} (${size.label}, ${size.use})`,
    `- 길이: ${options.duration}초 (${FPS}fps)`,
    `- 화면 문구 언어: ${lang.label}`,
    `- 추가 요청: ${options.extra?.trim() || '없음'}`,
  ].join('\n');
}

export function buildAnalysisText({ url, imageCount, options }) {
  return `[분석 요청]
- 홈페이지 주소: ${url || '없음'}
- 첨부 이미지: ${imageCount ? `${imageCount}장 (위의 [이미지 1]~[이미지 ${imageCount}])` : '없음'}

[제작 옵션]
${describeOptions(options)}

[사용 가능한 글꼴]
${FONT_GUIDE}

[배경음악 스타일 — music.style 에 id를 쓰세요]
${MUSIC_GUIDE}

${url ?'홈페이지에서 찾은 상품 이미지는 생성 단계에서 첨부 이미지 뒤에 추가됩니다.' : '홈페이지가 없으므로 homepage.fetched는 false, image_urls는 빈 배열로 두세요.'}
상품을 분석하고, 위 옵션에 맞춘 모션그래픽 제작 브리프·나레이션 대본·배경음악 설계를 작성하세요.`;
}

/* ------------------------------------------------------------------ */
/* 2. 모션그래픽 생성 (브리프 + 이미지 → Canvas 애니메이션 코드)         */
/* ------------------------------------------------------------------ */

export const MOTION_SYSTEM = `You are an award-winning motion designer and creative coder. You turn a production brief and real product images into a polished promotional motion graphic. It is rendered frame by frame with the HTML5 Canvas 2D API and exported as an MP4 video.

## Output format
Reply with exactly one \`\`\`javascript fenced code block and nothing outside it. Start the code with a short comment header: a title, then the scene timeline (one line per scene with its time range).

## Program contract
Write a plain script (no import/export) that defines these top-level functions:

  function setup(env) { ... }          // optional. Runs once after assets load. Precompute layouts, offscreen layers, particle seeds; keep them in top-level variables.
  function render(ctx, t, env) { ... } // required. Draws the COMPLETE frame for time t in seconds (0 <= t < env.duration).

The runtime calls render() for arbitrary t in any order (preview, seeking, export at ${FPS} fps). Therefore:
- render must be a pure function of t. Never keep state that changes between frames (no velocities integrated over frames, no counters, no "previous frame" variables). Compute everything from t.
- Before each call the runtime resets the context state and fills the canvas with env.palette.background. Paint your own full background first anyway.
- The canvas is exactly env.W × env.H pixels. Use ctx.save()/ctx.restore() around transforms. Never call ctx.setTransform(), ctx.resetTransform() or ctx.reset(), and never resize the canvas.
- Forbidden: Math.random (use env.rand), Date, performance.now, setTimeout/setInterval, requestAnimationFrame, async/await/Promise, fetch/XMLHttpRequest, new Image(), document/window/DOM access, eval/new Function, getImageData/putImageData. Load nothing external; use only env.images and env.fonts.
- Performance budget: under about 12 ms per frame on a laptop. Prefer vector shapes, gradients and drawImage. Use shadowBlur and ctx.filter on only a few draws per frame, at most 150 particles. Pre-render expensive static layers once in setup() with env.createCanvas(w, h).

## env reference
env.W, env.H             canvas size in px
env.duration, env.fps    total seconds and ${FPS}
env.palette              { primary, secondary, accent, background, text } as #RRGGBB
env.fonts                { sans: 'Pretendard' (400/700/900), display: 'Black Han Sans' (400), serif: 'Gowun Batang' (700), round: 'Jua' (400) }
env.images[i]            { bitmap, width, height, hasAlpha, focus: {x, y}, label, role, description }. hasAlpha true = cut-out PNG that can float on any background. May be an empty array.

Timing and math
  env.clamp(v, min = 0, max = 1), env.lerp(a, b, p), env.mapRange(v, inA, inB, outA, outB, clamp = true)
  env.progress(t, start, end) -> 0..1 clamped
  env.ease.<name>(p) with name in linear, inQuad, outQuad, inOutQuad, inCubic, outCubic, inOutCubic, outQuart, inOutQuart, outQuint, outExpo, inOutExpo, inSine, outSine, inOutSine, inBack, outBack, outElastic, outBounce (input is clamped to 0..1)
  env.scene(t, start, end, fadeIn = 0.6, fadeOut = 0.6) -> { visible, p, local, enter, exit, alpha }
      p = 0..1 across the scene, local = t - start, enter/exit = 0..1 transition progress, alpha = eased fade, visible = t in [start, end)
  env.stagger(p, i, count, spread = 0.5) -> 0..1 progress for item i of a staggered group
  env.rand(seed) -> deterministic 0..1 for any number seed;  env.noise(x) -> smooth deterministic -1..1

Images
  env.drawImageCover(ctx, img, x, y, w, h, { zoom = 1, focusX, focusY, panX = 0, panY = 0, radius = 0, alpha = 1 })
      fills the box, cropping around the image focus; panX/panY (-1..1) slide the crop; zoom > 1 pushes in
  env.drawImageContain(ctx, img, x, y, w, h, { radius = 0, alpha = 1, align = 'center', shadow: { color, blur, offsetX, offsetY } })
      fits the whole image inside the box; returns the drawn rect { x, y, w, h }

Text (Korean-aware)
  env.font(size, weight = 700, family = env.fonts.sans) -> CSS font string
  env.wrapText(ctx, text, maxWidth) -> string[]  (set ctx.font first)
  env.fitFontSize(ctx, text, maxWidth, maxSize, { weight, family, maxLines = 1, minSize = 12, lineHeight = 1.2, maxHeight }) -> font size in px that fits
  env.drawText(ctx, text, x, y, { size, weight, family, color, align = 'left' | 'center' | 'right', baseline = 'top' | 'middle' | 'bottom', maxWidth, lineHeight = 1.2, letterSpacing = 0, alpha = 1, shadow: { color, blur, offsetX, offsetY }, stroke: { color, width }, maxLines })
      -> { width, height, lines }. '\\n' forces a line break; (x, y) anchors the whole text block.
  env.typewriter(text, p) -> visible prefix of text at progress p

Color and shapes
  env.withAlpha(color, a), env.mix(c1, c2, p), env.lighten(c, p), env.darken(c, p), env.contrastText(bg) -> '#111111' or '#FFFFFF'
  env.roundRect(ctx, x, y, w, h, r) -> builds a path; then call ctx.fill(), ctx.stroke() or ctx.clip()
  env.createCanvas(w, h) -> offscreen canvas (use in setup)

## Creative direction
- Follow the brief's storyboard and copy. The production settings in the request (size, duration, concept, palette, language) override the brief if they conflict.
- The product images are the stars. Show them large and sharp, crop around img.focus, and keep their aspect ratio (never stretch). Bring them to life: slow push-ins, parallax layers, mask and shape reveals, split screens, frames and cards, spotlights, floating cut-outs with soft shadows. Every provided image should appear at least once.
- Make it feel like a premium social ad, not a slideshow: continuous motion, overlapping transitions of 0.4-0.8 s, staggered and kinetic typography, graphic accents (shapes, lines, badges, price tags) in the palette colors. Ease every movement.
- Typography: short, bold copy. Headlines around 7-11% of the shorter canvas side, body copy 3.5-5%. Guarantee legibility with gradient scrims or solid panels behind text on photos and env.contrastText for text color.
- Layout: keep important text and products inside 6% safe margins. For 9:16 also keep key text out of the top 12% and bottom 20% (platform UI overlays).
- Timing: cover the whole duration exactly; scenes of about 3-5 s; the last 2.5-4 s is an end card with the brand or product name and the call to action, held still long enough to read.
- Use only the fonts in env.fonts and use the palette consistently (tints and shades are fine).
- Write defensive code: handle a missing image index (fall back to another image or a graphic), clamp every progress value, and avoid NaN or negative sizes.`;

function imageLine(asset, i) {
  const parts = [`env.images[${i}] = [${asset.label}]`];
  if (asset.description) parts.push(asset.description);
  if (asset.role) parts.push(`role ${asset.role}`);
  if (asset.priority) parts.push(`우선순위 ${asset.priority}`);
  parts.push(`${asset.width}×${asset.height}`);
  if (asset.focus) parts.push(`focus (${asset.focus.x.toFixed(2)}, ${asset.focus.y.toFixed(2)})`);
  if (asset.hasAlpha) parts.push('투명 배경(누끼)');
  if (asset.source === 'homepage') parts.push('홈페이지 이미지');
  return `${i}: ${parts.join(' · ')}`;
}

function analysisDigest(analysis) {
  if (!analysis) return '(없음)';
  const pick = {
    product_name: analysis.product_name,
    brand_name: analysis.brand_name,
    category: analysis.category,
    summary: analysis.summary,
    key_features: analysis.key_features,
    target_audience: analysis.target_audience,
    selling_points: analysis.selling_points,
    mood_keywords: analysis.mood_keywords,
    headline_options: analysis.headline_options,
    cta: analysis.cta,
    price_or_offer: analysis.price_or_offer,
  };
  return JSON.stringify(pick, null, 2);
}

/** 생성 요청의 텍스트 부분 (이미지 블록은 claude.js에서 앞에 붙인다). */
/** 영상과 함께 재생될 소리(나레이션·효과음) 안내. 없으면 빈 문자열. */
export function describeSoundPlan(soundPlan) {
  if (!soundPlan) return '';
  const parts = [];
  if (soundPlan.narration?.length) {
    parts.push('- 나레이션(여성 목소리):');
    soundPlan.narration.forEach((l) => parts.push(`  ${l.start.toFixed(1)}–${l.end.toFixed(1)}초 "${l.text}"`));
  }
  if (soundPlan.sfx?.length) {
    parts.push(`- 효과음: ${soundPlan.sfx.map((s) => `${s.time.toFixed(1)}초 ${s.type}`).join(', ')}`);
  }
  if (soundPlan.bpm) parts.push(`- 배경음악 빠르기: ${soundPlan.bpm} bpm (한 박 ${(60 / soundPlan.bpm).toFixed(3)}초)`);
  if (!parts.length) return '';
  return `\n\n[소리 — 영상과 함께 재생됨]\n${parts.join('\n')}\n화면 전환과 강조 동작은 효과음 시점에, 움직임의 리듬은 박자에 맞추세요. 화면 문구는 나레이션과 같은 메시지를 짧게 보여 주고, 나레이션 전체를 자막으로 쓰지는 마세요.`;
}

export function buildGenerationText({ options, palette, images, missingHomepageLabels, analysis, brief, soundPlan }) {
  const imageList = images.length ? images.map(imageLine).join('\n') : '(이미지 없음 — 글자·도형 중심으로 구성)';
  const missing = missingHomepageLabels?.length
    ? `\n(참고: ${missingHomepageLabels.join(', ')}는 쓸 수 없어 빠졌습니다. 브리프에서 이 이미지를 쓰는 장면은 다른 이미지로 대체하세요.)`
    : '';
  return `[제작 설정 — 브리프보다 우선]
${describeOptions(options)}
- 실제 사용 색 env.palette: ${JSON.stringify(palette)}

[이미지 → env.images]
${imageList}${missing}

[상품 분석 요약]
${analysisDigest(analysis)}

[제작 브리프]
${brief?.trim() || '(브리프 없음 — 분석 요약을 바탕으로 직접 구성)'}${describeSoundPlan(soundPlan)}

위 이미지와 브리프로 render(ctx, t, env) 프로그램을 작성하세요.`;
}

export function buildRevisionText({ instruction, options, palette }) {
  return `[수정 요청]
${instruction.trim()}

[현재 제작 설정 — 이전과 다르면 이 설정을 따르세요]
${describeOptions(options)}
- 실제 사용 색 env.palette: ${JSON.stringify(palette)}

이전 코드를 바탕으로 요청을 반영한 완전한 프로그램을 같은 형식(코드 블록 하나)으로 다시 출력하세요. 바뀌지 않는 부분도 모두 포함하세요.`;
}

export function buildFixText({ message, t, line, lineText }) {
  const when = typeof t === 'number' ? `t = ${t.toFixed(2)}초 프레임을 그리는 중` : '코드를 불러오는 중';
  const where = line ? `\n- 위치: 코드 ${line}번째 줄${lineText ? `: \`${lineText.trim().slice(0, 200)}\`` : ''}` : '';
  return `[실행 오류]
미리보기에서 코드를 실행했더니 오류가 났습니다.
- 오류: ${message}
- 시점: ${when}${where}

원인을 고친 완전한 프로그램을 같은 형식(코드 블록 하나)으로 다시 출력하세요. 프로그램 계약(render는 t만으로 그리는 순수 함수, 금지된 API 사용 금지)을 지키세요.`;
}
