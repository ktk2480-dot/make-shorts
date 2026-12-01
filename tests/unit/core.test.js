import { describe, it, expect } from 'vitest';
import { extractCode, looksLikeProgram, parseJsonLoose, normalizeAnalysis } from '../../src/extract.js';
import { resolvePalette, contrastRatio, contrastText, describePalette } from '../../src/color.js';
import { escapeForScript, wrapProgram, buildPreviewDocument, buildStandaloneDocument, PREVIEW_CSP } from '../../src/sandbox.js';
import { buildGenerationText, buildAnalysisText, buildFixText, buildRevisionText, describeOptions, ANALYSIS_SCHEMA } from '../../src/prompts.js';

const baseOptions = {
  concept: 'trendy',
  conceptCustom: '여름 바캉스',
  palette: 'auto',
  customColors: { primary: '#112233', secondary: '#445566', accent: '#ff0000', background: '#ffffff' },
  size: '1x1',
  duration: 45,
  lang: 'ko',
  extra: '가격 29,900원 강조',
};

describe('extractCode', () => {
  it('가장 긴 js 코드 블록을 고른다', () => {
    const text = 'intro\n```js\nconst a=1;\n```\n설명\n```javascript\nfunction render(ctx,t,env){ ctx.fillRect(0,0,1,1); }\n```';
    expect(extractCode(text)).toBe('function render(ctx,t,env){ ctx.fillRect(0,0,1,1); }');
  });
  it('다른 언어 블록은 건너뛴다', () => {
    const text = '```json\n{"a":1, "padding": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}\n```\n```js\nfunction render(){}\n```';
    expect(extractCode(text)).toBe('function render(){}');
  });
  it('닫는 ``` 가 없으면(잘림) 여는 줄 뒤 전체를 쓴다', () => {
    expect(extractCode('```javascript\nfunction render(){\n  // ...')).toBe('function render(){\n  // ...');
  });
  it('코드 블록 없이 코드만 와도 꺼낸다', () => {
    expect(extractCode('function render(ctx, t, env) {}')).toBe('function render(ctx, t, env) {}');
  });
  it('render 정의 여부를 본다', () => {
    expect(looksLikeProgram('function render(ctx,t,env){}')).toBe(true);
    expect(looksLikeProgram('const render = (ctx) => {}')).toBe(true);
    expect(looksLikeProgram('function draw(){}')).toBe(false);
  });
});

describe('parseJsonLoose / normalizeAnalysis', () => {
  it('앞뒤 설명과 펜스가 있어도 JSON을 꺼낸다', () => {
    expect(parseJsonLoose('결과입니다\n```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose('prefix {"b": [1,2]} suffix')).toEqual({ b: [1, 2] });
  });
  it('잘못된 값을 정리하고 이미지 번호 범위를 지킨다', () => {
    const a = normalizeAnalysis(
      {
        product_name: '민트 보틀',
        key_features: ['a', 3, null, 'b'],
        images: [
          { index: 1, description: 'x', role: 'hero', focus_x: 2, focus_y: -1, use_priority: 9 },
          { index: 7, description: 'out of range' },
        ],
        homepage: { fetched: true, notes: 'ok', image_urls: ['https://a.test/1.jpg', 'javascript:alert(1)', 'https://a.test/1.jpg'] },
      },
      2
    );
    expect(a.product_name).toBe('민트 보틀');
    expect(a.key_features).toEqual(['a', '3', 'b']);
    expect(a.images).toHaveLength(1);
    expect(a.images[0]).toMatchObject({ focus_x: 1, focus_y: 0, use_priority: 5 });
    expect(a.homepage.image_urls).toEqual(['https://a.test/1.jpg']);
    expect(a.motion_brief).toBe('');
  });
});

describe('색감', () => {
  it('배경 대비가 부족하면 글자색을 바꾼다', () => {
    const p = resolvePalette({ palette: 'auto' }, { palette: { primary: '#123456', secondary: '#abcdef', accent: '#ff0000', background: '#ffffff', text: '#eeeeee' } });
    expect(p.text).toBe('#111111');
    expect(contrastRatio(p.text, p.background)).toBeGreaterThan(4.5);
  });
  it('직접 선택 색을 쓴다', () => {
    const p = resolvePalette(baseOptions.palette === 'custom' ? baseOptions : { ...baseOptions, palette: 'custom' }, null);
    expect(p.primary).toBe('#112233');
    expect(p.background).toBe('#FFFFFF');
  });
  it('분석 색이 없으면 기본(민트) 색', () => {
    expect(resolvePalette({ palette: 'auto' }, null).primary).toBe('#0E9F8A');
  });
  it('어두운 배경엔 흰 글자', () => {
    expect(contrastText('#07071A')).toBe('#FFFFFF');
  });
  it('프리셋 설명에 색 값이 들어간다', () => {
    expect(describePalette({ palette: 'neon' })).toContain('#00F0FF');
    expect(describePalette({ palette: 'auto' })).toContain('자동');
  });
});

describe('sandbox 문서', () => {
  it('</script> 와 <!-- 를 깨지지 않게 바꾼다', () => {
    const out = escapeForScript('const s = "</script><script>alert(1)</script>"; // <!-- x');
    expect(out).not.toMatch(/<\/script/i);
    expect(out).not.toContain('<!--');
  });
  it('생성 코드 첫 줄의 문서 줄 번호를 정확히 계산한다', () => {
    const code = 'const marker = 1;\nfunction render(ctx, t, env) {}';
    const { html, codeStartLine } = buildPreviewDocument(code);
    const lines = html.split('\n');
    expect(lines[codeStartLine - 1]).toBe('const marker = 1;');
    expect(html).toContain(PREVIEW_CSP);
    expect(html).toContain("default-src 'none'");
  });
  it('render/setup 을 window.__motion 으로 내보낸다', () => {
    const wrapped = wrapProgram('function render(){}');
    const fn = new Function('window', wrapped);
    const win = {};
    fn(win);
    expect(typeof win.__motion.render).toBe('function');
    expect(win.__motion.setup).toBeUndefined();
  });
  it('다운로드 HTML에는 설정과 코드가 들어가고 제목의 태그 문자는 빠진다', () => {
    const html = buildStandaloneDocument({ code: 'function render(){}', title: '<b>상품</b>', config: { W: 1080, H: 1080, duration: 15, fps: 30, palette: {}, images: [], fonts: [] } });
    expect(html).toContain('window.__MS_STANDALONE__');
    expect(html).toContain('<title>b상품/b</title>');
    expect(html).toContain('function render(){}');
  });
});

describe('프롬프트', () => {
  it('옵션이 모두 들어간다', () => {
    const text = describeOptions(baseOptions);
    expect(text).toContain('트렌디');
    expect(text).toContain('여름 바캉스');
    expect(text).toContain('1080×1080');
    expect(text).toContain('45초');
    expect(text).toContain('가격 29,900원 강조');
  });
  it('분석 요청에 주소·이미지 수가 들어간다', () => {
    const text = buildAnalysisText({ url: 'https://shop.test/p/1', imageCount: 3, options: baseOptions });
    expect(text).toContain('https://shop.test/p/1');
    expect(text).toContain('[이미지 3]');
  });
  it('생성 요청에 env.images 목록·빠진 이미지·브리프가 들어간다', () => {
    const text = buildGenerationText({
      options: baseOptions,
      palette: { primary: '#000000' },
      images: [{ label: '이미지 1', description: '병', role: 'hero', priority: 1, width: 100, height: 200, focus: { x: 0.5, y: 0.4 }, hasAlpha: true, source: 'upload' }],
      missingHomepageLabels: ['홈페이지 이미지 B'],
      analysis: { product_name: '민트 보틀' },
      brief: '0.0–3.0초 인트로',
    });
    expect(text).toContain('env.images[0] = [이미지 1]');
    expect(text).toContain('투명 배경');
    expect(text).toContain('홈페이지 이미지 B');
    expect(text).toContain('0.0–3.0초 인트로');
    expect(text).toContain('민트 보틀');
  });
  it('오류 수정 요청에 줄과 시점이 들어간다', () => {
    const text = buildFixText({ message: 'TypeError: x', t: 3.256, line: 12, lineText: '  foo.bar()' });
    expect(text).toContain('t = 3.26초');
    expect(text).toContain('12번째 줄');
    expect(text).toContain('foo.bar()');
  });
  it('수정 요청에 현재 설정과 색이 들어간다', () => {
    const text = buildRevisionText({ instruction: '더 빠르게', options: baseOptions, palette: { primary: '#123456' } });
    expect(text).toContain('더 빠르게');
    expect(text).toContain('#123456');
  });
  it('분석 스키마는 모든 속성을 required 로 둔다(구조화 출력 조건)', () => {
    const check = (schema) => {
      if (schema.type === 'object') {
        expect(schema.additionalProperties).toBe(false);
        expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort());
        Object.values(schema.properties).forEach(check);
      }
      if (schema.type === 'array') check(schema.items);
    };
    check(ANALYSIS_SCHEMA);
  });
});
