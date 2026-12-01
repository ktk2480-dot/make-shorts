import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { installMocks, FIXTURES, TEST_KEY, SAMPLE_CODE, BUGGY_CODE } from './mock.js';

const fixture = (name) => path.join(FIXTURES, name);
const SHOTS = path.resolve('test-results/screens');
fs.mkdirSync(SHOTS, { recursive: true });

async function readDownload(download) {
  return fs.readFileSync(await download.path());
}

/** 키 입력 → 모델 목록 자동 불러오기 → 이미지 올리기 */
async function enterKeyAndImages(page, files) {
  await page.fill('#apiKey', TEST_KEY);
  await expect(page.locator('#keyResult')).toContainText('연결되었습니다', { timeout: 10_000 });
  await expect(page.locator('#modelSelect')).toBeEnabled();
  await expect(page.locator('#modelSelect')).toHaveValue('claude-sonnet-5-5');
  await page.setInputFiles('#fileInput', files.map(fixture));
  await expect(page.locator('#thumbs .thumb:not(.loading)')).toHaveCount(files.length);
}

test('전체 흐름: 키·모델 → 이미지·홈페이지 분석 → 생성(영상+소리) → MP4·HTML·PNG·WAV → 수정', async ({ page }) => {
  const calls = await installMocks(page, { codes: [SAMPLE_CODE] });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto('./');
  await expect(page).toHaveTitle(/Make Shorts/);
  await page.screenshot({ path: `${SHOTS}/01-home-desktop.png`, fullPage: true });

  // 1. 키 → 모델 목록 (최신순, 기본 Sonnet 5.5)
  await enterKeyAndImages(page, ['product.png', 'lifestyle.jpg', 'detail.jpg']);
  await expect(page.locator('#keyPill')).toHaveText('연결됨 ✓');
  const options = await page.locator('#modelSelect option').allTextContents();
  expect(options[0]).toContain('Claude Opus 5.5');
  expect(options.find((o) => o.includes('claude-sonnet-5-5'))).toContain('(기본)');
  await expect(page.locator('#modelBadge')).toHaveText('Claude Sonnet 5.5');
  await expect(page.locator('#thumbs .thumb.alpha')).toHaveCount(1); // 투명 PNG 인식

  // 2. 주소 (scheme 없이 입력 → https 붙음)
  await page.fill('#urlInput', 'shop.example.test/products/1');

  // 3. 옵션 (소리는 기본: 음악 켬, 나레이션 켬, 여성 1)
  await page.click('#conceptChips >> text=트렌디·MZ');
  await page.click('#paletteList >> text=민트 프레시');
  await page.click('#durationList >> text=15초');
  await page.click('#voiceList >> text=여성 2');
  await expect(page.locator('#musicOn')).toBeChecked();
  await expect(page.locator('#narrationOn')).toBeChecked();

  // 4. 분석
  await page.click('#analyzeBtn');
  await expect(page.locator('#analysisView h3')).toHaveText('민트 보틀');
  await expect(page.locator('#analyzeStatus')).toContainText('분석 완료');
  await expect(page.locator('#hpBox')).toContainText('홈페이지 이미지 1개를 불러왔습니다');
  await expect(page.locator('#hp-A')).toBeChecked();
  await expect(page.locator('#briefInput')).toHaveValue(/청량함을 한 병에/);
  await expect(page.locator('#narrationInput')).toHaveValue(/0\.5–3\.5 \| 청량함을 한 병에 담았어요\./);
  await expect(page.locator('#musicStyle')).toHaveValue('upbeat_pop');
  await expect(page.locator('#musicBpm')).toHaveValue('116');
  await expect(page.locator('#soundTimeline .cue')).toHaveCount(3);
  await expect(page.locator('#soundTimeline .vo')).toHaveCount(3);

  const analysisCall = calls.find((c) => c.path === '/v1/messages' && typeof c.body.system === 'string');
  expect(analysisCall.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
  expect(analysisCall.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
  expect(analysisCall.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
  expect(analysisCall.body.model).toBe('claude-sonnet-5-5');
  expect(analysisCall.body.fallbacks).toBe('default');
  expect(analysisCall.body.thinking).toEqual({ type: 'adaptive' });
  expect(analysisCall.body.output_config.effort).toBe('medium');
  expect(analysisCall.body.stream).toBe(true);
  expect(analysisCall.body.tools[0].type).toBe('web_fetch_20260209');
  expect(analysisCall.body.output_config.format.type).toBe('json_schema');
  expect(analysisCall.body.output_config.format.schema.required).toContain('narration');
  const analysisContent = analysisCall.body.messages[0].content;
  expect(analysisContent.filter((b) => b.type === 'image')).toHaveLength(3);
  expect(analysisContent.at(-1).text).toContain('https://shop.example.test/products/1');
  expect(analysisContent.at(-1).text).toContain('upbeat_pop');

  // 나레이션 대본을 고치면 형식 오류를 알려 준다
  const narration = page.locator('#narrationInput');
  const original = await narration.inputValue();
  await narration.fill(`${original}\n이 줄은 형식이 틀림`);
  await expect(page.locator('.script-error')).toContainText('4번째 줄');
  await narration.fill(original);
  await expect(page.locator('.script-error')).toHaveText('');

  await page.screenshot({ path: `${SHOTS}/02-analysis.png`, fullPage: true });

  // 5. 생성 — 음성 모델 내려받기는 시험에서 막혀 있으므로 배경음악만 들어간다
  await page.click('#generateBtn');
  await expect(page.locator('#generateStatus')).toContainText('완성했습니다', { timeout: 90_000 });
  const genCall = calls.filter((c) => c.path === '/v1/messages' && Array.isArray(c.body.system))[0];
  const genContent = genCall.body.messages[0].content;
  expect(genContent.filter((b) => b.type === 'image')).toHaveLength(4); // 업로드 3 + 홈페이지 A
  expect(genContent.at(-1).cache_control).toEqual({ type: 'ephemeral' });
  const genText = genContent.at(-1).text;
  expect(genText).toContain('홈페이지 이미지 B는 쓸 수 없어 빠졌습니다');
  expect(genText).toContain('#0E9F8A');
  expect(genText).toContain('[소리 — 영상과 함께 재생됨]');
  expect(genText).toContain('0.5–3.5초 "청량함을 한 병에 담았어요."');
  expect(genText).toContain('4.0초 whoosh');
  expect(genText).toContain('116 bpm');
  expect(genCall.body.output_config.effort).toBe('high');
  expect(genCall.body.max_tokens).toBe(64000);

  await expect(page.locator('#soundStatus')).toContainText('나레이션 음성 모델을 내려받지 못해 배경음악만 넣었습니다');
  expect(calls.blocked.some((u) => u.includes('huggingface.co'))).toBe(true); // 음성 모델 요청은 막혔다
  await expect(page.locator('#muteBtn')).toBeEnabled();
  await expect(page.locator('#dlAudio')).toBeEnabled();

  // 미리보기: 격리된 iframe
  const frame = page.locator('iframe.stage-frame');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  expect(await page.evaluate(() => document.querySelector('iframe.stage-frame').contentDocument)).toBeNull();
  await expect(page.locator('#playerControls')).toHaveAttribute('data-playing', 'true');
  await page.waitForTimeout(1500);
  expect(Number(await page.locator('#seek').inputValue())).toBeGreaterThan(0.3);
  await page.click('#muteBtn');
  await expect(page.locator('#muteBtn')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#playBtn'); // 일시정지
  await expect(page.locator('#playerControls')).toHaveAttribute('data-playing', 'false');
  await page.locator('#seek').fill('13');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/03-generated.png`, fullPage: false });
  await page.locator('#previewPanel').screenshot({ path: `${SHOTS}/04-preview-endcard.png` });

  // MP4 (영상 H.264 + 소리 AAC)
  const [mp4] = await Promise.all([page.waitForEvent('download', { timeout: 240_000 }), page.click('#dlMp4')]);
  expect(mp4.suggestedFilename()).toBe('민트_보틀_9x16_15s.mp4');
  const mp4Bytes = await readDownload(mp4);
  expect(mp4Bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
  expect(mp4Bytes.includes(Buffer.from('avc1'))).toBe(true);
  expect(mp4Bytes.includes(Buffer.from('mp4a'))).toBe(true);
  fs.writeFileSync(`${SHOTS}/output.mp4`, mp4Bytes);

  // HTML (소리 포함)
  const [html] = await Promise.all([page.waitForEvent('download'), page.click('#dlHtml')]);
  const htmlText = (await readDownload(html)).toString('utf8');
  expect(htmlText).toContain('window.__MS_STANDALONE__');
  expect(htmlText).toContain('MINT BOTTLE');
  expect(htmlText).toContain('data:image/png;base64');
  expect(htmlText).toMatch(/data:audio\/(mp4|wav);base64/);
  fs.writeFileSync(`${SHOTS}/output.html`, htmlText);

  // PNG · WAV
  const [png] = await Promise.all([page.waitForEvent('download'), page.click('#dlPng')]);
  expect((await readDownload(png)).subarray(1, 4).toString('latin1')).toBe('PNG');
  const [wav] = await Promise.all([page.waitForEvent('download'), page.click('#dlAudio')]);
  const wavBytes = await readDownload(wav);
  expect(wavBytes.subarray(0, 4).toString('latin1')).toBe('RIFF');
  expect(wavBytes.length).toBeGreaterThan(15 * 48000 * 4); // 15초 스테레오 16비트

  // 수정 요청: 이전 대화(사고 블록 포함)를 그대로 이어 보낸다
  await page.fill('#reviseInput', '엔드카드 버튼을 더 크게');
  await page.click('#reviseBtn');
  await expect(page.locator('#generateStatus')).toContainText('완성했습니다', { timeout: 60_000 });
  const reviseCall = calls.filter((c) => c.path === '/v1/messages' && Array.isArray(c.body.system)).at(-1);
  expect(reviseCall.body.messages).toHaveLength(3);
  expect(reviseCall.body.messages[1].content.some((b) => b.type === 'thinking')).toBe(true);
  expect(reviseCall.body.messages[2].content).toContain('엔드카드 버튼을 더 크게');

  // 소리만 다시 만들기: 소리를 모두 끄면 소리 없음
  const before = calls.length;
  await page.click('label.switch:has(#musicOn)');
  await page.click('label.switch:has(#narrationOn)');
  await expect(page.locator('#soundStatus')).toContainText('소리 설정이 바뀌었습니다');
  await page.click('#resoundBtn');
  await expect(page.locator('#generateStatus')).toContainText('소리를 새로 만들었습니다');
  await expect(page.locator('#soundStatus')).toContainText('소리 없음');
  await expect(page.locator('#dlAudio')).toBeDisabled();
  expect(calls.length).toBe(before); // Claude는 다시 부르지 않는다

  // 키는 어디에도 저장되지 않는다
  const stored = await page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    cookie: document.cookie,
    idb: (await indexedDB.databases()).length,
    inHtml: document.documentElement.outerHTML.includes('TEST-not-a-real-key'),
  }));
  expect(stored).toEqual({ local: 0, session: 0, cookie: '', idb: 0, inHtml: false });
  for (const c of calls) expect(c.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
  expect(pageErrors).toEqual([]);
});

test('드롭다운으로 고른 모델의 기능에 맞춰 요청을 바꾼다 (Haiku 4.5: effort·적응형 사고·fallbacks 없음)', async ({ page }) => {
  const calls = await installMocks(page);
  await page.goto('./');
  await enterKeyAndImages(page, ['detail.jpg']);
  await page.selectOption('#modelSelect', 'claude-haiku-4-5');
  await expect(page.locator('#modelBadge')).toHaveText('Claude Haiku 4.5');
  await page.fill('#urlInput', 'https://shop.example.test/products/1');
  await page.click('#analyzeBtn');
  await expect(page.locator('#analyzeStatus')).toContainText('분석 완료');
  const call = calls.find((c) => c.path === '/v1/messages');
  expect(call.body.model).toBe('claude-haiku-4-5');
  expect(call.body.fallbacks).toBeUndefined();
  expect(call.body.thinking).toBeUndefined();
  expect(call.body.output_config.effort).toBeUndefined();
  expect(call.body.output_config.format.type).toBe('json_schema');
  expect(call.body.tools[0].type).toBe('web_fetch_20250910');
  expect(call.headers['anthropic-beta']).toBeUndefined();
});

test('실행 오류가 나면 Claude에게 자동으로 고쳐 달라고 한다', async ({ page }) => {
  const calls = await installMocks(page, { codes: [BUGGY_CODE, SAMPLE_CODE] });
  await page.goto('./');
  await enterKeyAndImages(page, ['product.png']);
  await page.click('#sizeList >> text=정사각 1:1');
  await page.click('label.switch:has(#narrationOn)'); // 나레이션 끄기
  await page.click('#analyzeBtn');
  await expect(page.locator('#analyzeStatus')).toContainText('분석 완료');
  await page.click('#generateBtn');
  await expect(page.locator('#generateStatus')).toContainText('완성했습니다', { timeout: 60_000 });

  const gens = calls.filter((c) => c.path === '/v1/messages' && Array.isArray(c.body.system));
  expect(gens).toHaveLength(2);
  const fixMsg = gens[1].body.messages.at(-1).content;
  expect(fixMsg).toContain('[실행 오류]');
  expect(fixMsg).toContain("reading 'bitmap'");
  expect(fixMsg).toMatch(/코드 \d+번째 줄: `ctx\.drawImage\(missing\.bitmap, 0, 0\);`/);
  expect(gens[0].body.messages[0].content.at(-1).text).not.toContain('나레이션(여성 목소리)');
  await expect(page.locator('#renderError')).toBeHidden();
  await expect(page.locator('.stage')).toHaveAttribute('data-size', '1x1');
  await expect(page.locator('#soundStatus')).toContainText('배경음악');
});

test('계정이 fallbacks·구조화 출력을 받지 않아도 옵션을 빼고 다시 보내 분석을 마친다', async ({ page }) => {
  const calls = await installMocks(page, { rejectFallbacks: true, rejectFormat: true });
  await page.goto('./');
  await enterKeyAndImages(page, ['lifestyle.jpg']);
  await page.fill('#urlInput', 'https://shop.example.test/products/1');
  await page.click('#analyzeBtn');
  await expect(page.locator('#analyzeStatus')).toContainText('분석 완료');
  await expect(page.locator('#analysisView h3')).toHaveText('민트 보틀');
  const analysisCalls = calls.filter((c) => c.path === '/v1/messages' && typeof c.body.system === 'string');
  const last = analysisCalls.at(-1);
  expect(last.body.fallbacks).toBeUndefined();
  expect(last.body.output_config.format).toBeUndefined();
  expect(last.body.system).toContain('Respond with one JSON object only');
  expect(last.body.tools[0].type).toBe('web_fetch_20260209');
});

test('잘못된 키는 한국어로 안내한다', async ({ page }) => {
  await installMocks(page, { modelsStatus: 401 });
  await page.goto('./');
  await page.fill('#apiKey', TEST_KEY);
  await page.click('#checkKey');
  await expect(page.locator('#keyResult')).toContainText('API 키가 올바르지 않습니다');
  await expect(page.locator('#keyPill')).toHaveText('API 키 확인 필요');
  await expect(page.locator('#modelSelect')).toBeDisabled();
});

test('휴대폰 화면: 가로 스크롤 없이 표시된다', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await installMocks(page);
  await page.goto('./');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/05-home-mobile.png`, fullPage: true });
  await ctx.close();
});
