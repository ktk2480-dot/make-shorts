import { describe, it, expect } from 'vitest';
import { normalizeNarration, narrationToText, parseNarrationText, speedToFit, slotsFor, placeClips } from '../../src/audio/narration.js';
import { normalizeMusicSpec, composeMusic, defaultSfx } from '../../src/audio/music.js';
import { modelProfile, normalizeModelList, pickDefaultModel } from '../../src/models.js';
import { describeSoundPlan, ANALYSIS_SCHEMA } from '../../src/prompts.js';
import { normalizeAnalysis } from '../../src/extract.js';

describe('나레이션 대본', () => {
  it('정렬·겹침 제거·범위 제한·빈 줄 제거', () => {
    const lines = normalizeNarration(
      [
        { start: 5, end: 8, text: '둘째' },
        { start: 0.4, end: 6, text: '첫째' },
        { start: 7, end: 9, text: '' },
        { start: 14.9, end: 16, text: '너무 늦음' },
      ],
      15
    );
    expect(lines.map((l) => l.text)).toEqual(['첫째', '둘째']);
    expect(lines[1].start).toBeGreaterThanOrEqual(lines[0].end + 0.15 - 1e-9);
    expect(lines.every((l) => l.end <= 15)).toBe(true);
  });
  it('텍스트로 바꾸고 다시 읽으면 같다', () => {
    const lines = [{ start: 0.5, end: 3.5, text: '청량함을 한 병에.' }, { start: 4, end: 7.5, text: '지금 만나 보세요!' }];
    const parsed = parseNarrationText(narrationToText(lines), 15);
    expect(parsed.errors).toEqual([]);
    expect(parsed.lines).toEqual(lines);
  });
  it('여러 형식(초, ~, :)을 받고 틀린 줄은 알린다', () => {
    const { lines, errors } = parseNarrationText('1초~3초 : 안녕하세요\n잘못된 줄\n\n4 - 6 | 반가워요', 15);
    expect(lines.map((l) => l.text)).toEqual(['안녕하세요', '반가워요']);
    expect(errors).toEqual([2]);
  });
  it('음성이 자리보다 길면 빠르게, 짧으면 그대로', () => {
    expect(speedToFit(3, 3.5, 1)).toBeNull();
    expect(speedToFit(4.4, 3.5, 1)).toBeCloseTo(1.3, 1);
    expect(speedToFit(10, 3, 1)).toBe(1.35); // 상한
  });
  it('자리 = 다음 줄 전까지의 여유를 조금 포함', () => {
    const slots = slotsFor([{ start: 0.5, end: 3 }, { start: 3.5, end: 6 }], 15);
    expect(slots[0]).toBeCloseTo(2.85, 2); // 다음 줄 시작 3.5 − 0.15
    expect(slots[1]).toBeCloseTo(6.8 - 3.5, 2); // 끝 6.0 + 여유 0.8
  });
  it('겹치면 뒤 줄을 밀고, 영상 끝을 넘으면 자르고 알린다', () => {
    const { placements, warnings } = placeClips([{ start: 0.5, seconds: 4 }, { start: 3, seconds: 2 }, { start: 13, seconds: 3 }], 15);
    expect(placements[1].start).toBeCloseTo(4.65, 2);
    expect(placements[2].seconds).toBeCloseTo(2, 5);
    expect(placements[2].trimmed).toBe(true);
    expect(warnings).toHaveLength(1);
  });
});

describe('배경음악 설계·구성', () => {
  it('빈 설계는 컨셉에 맞는 기본값', () => {
    const s = normalizeMusicSpec(null, 30, 'premium');
    expect(s.style).toBe('luxury_ambient');
    expect(s.mode).toBe('minor');
    expect(s.ending).toBe('fade');
    expect(s.sections[0].start).toBe(0);
    expect(s.sections.at(-1).end).toBe(30);
  });
  it('구간을 빈틈없이 0..길이로 맞추고 잘못된 값은 고친다', () => {
    const s = normalizeMusicSpec(
      {
        style: 'sporty_edm', bpm: 400, key: 'H', mode: 'weird', progression: [0, 9, 4],
        sections: [{ start: 3, end: 8, energy: 9 }, { start: 8, end: 12, energy: 2 }],
        sfx: [{ time: 4, type: 'whoosh' }, { time: 4.1, type: 'whoosh' }, { time: 99, type: 'pop' }, { time: 5, type: 'laser' }],
        ending: 'hit',
      },
      15
    );
    expect(s.bpm).toBe(150);
    expect(s.key).toBe('C');
    expect(s.mode).toBe('major');
    expect(s.progression).toEqual([1, 5, 6, 4]);
    expect(s.sections).toEqual([{ start: 0, end: 8, energy: 5 }, { start: 8, end: 15, energy: 2 }]);
    expect(s.sfx).toEqual([{ time: 4, type: 'whoosh' }]);
  });
  it('모든 스타일이 길이 안에서 소리를 만든다', () => {
    for (const style of ['luxury_ambient', 'minimal_modern', 'upbeat_pop', 'acoustic_warm', 'sporty_edm', 'sale_hype', 'cute_bouncy', 'tech_synthwave', 'cinematic']) {
      for (const duration of [15, 60]) {
        const spec = normalizeMusicSpec({ style, sections: [{ start: 0, end: duration, energy: 5 }], sfx: defaultSfx(duration) }, duration);
        const { events } = composeMusic(spec, duration);
        expect(events.length).toBeGreaterThan(20);
        expect(events.every((e) => e.t >= 0 && e.t <= duration)).toBe(true);
        expect(events.some((e) => e.type === 'sfx')).toBe(true);
        // 음 높이는 들을 수 있는 범위
        const notes = events.flatMap((e) => (Array.isArray(e.midi) ? e.midi : e.midi != null ? [e.midi] : []));
        expect(Math.min(...notes)).toBeGreaterThanOrEqual(24);
        expect(Math.max(...notes)).toBeLessThanOrEqual(108);
      }
    }
  });
  it('세기가 낮으면 드럼이 없고, 높으면 있다', () => {
    const quiet = composeMusic(normalizeMusicSpec({ style: 'upbeat_pop', sections: [{ start: 0, end: 15, energy: 1 }] }, 15), 15);
    const loud = composeMusic(normalizeMusicSpec({ style: 'upbeat_pop', sections: [{ start: 0, end: 15, energy: 5 }] }, 15), 15);
    expect(quiet.events.some((e) => e.type === 'kick')).toBe(false);
    expect(loud.events.some((e) => e.type === 'kick')).toBe(true);
  });
  it('강한 끝맺음은 마지막에 쿵 효과음', () => {
    const c = composeMusic(normalizeMusicSpec({ style: 'sale_hype', ending: 'hit' }, 15), 15);
    expect(c.endHit).toBeGreaterThan(12);
    expect(c.events.some((e) => e.type === 'sfx' && e.kind === 'impact' && e.t === c.endHit)).toBe(true);
  });
  it('같은 설계면 같은 곡 (결정적)', () => {
    const spec = normalizeMusicSpec({ style: 'cute_bouncy' }, 30);
    expect(JSON.stringify(composeMusic(spec, 30))).toBe(JSON.stringify(composeMusic(spec, 30)));
  });
});

describe('모델 선택', () => {
  const caps = (over = {}) => ({
    image_input: { supported: true },
    structured_outputs: { supported: true },
    thinking: { supported: true, types: { adaptive: { supported: true } } },
    effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: { supported: false }, max: { supported: false } },
    ...over,
  });
  it('최신순 정렬, 오래된·이미지 불가 모델 제외, 기본은 Sonnet 5.5', () => {
    const list = normalizeModelList([
      { id: 'claude-3-haiku-20240307', created_at: '2024-03-07', capabilities: caps() },
      { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-10-01', capabilities: caps() },
      { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-09-01', capabilities: caps() },
      { id: 'claude-text-only', created_at: '2026-11-01', capabilities: caps({ image_input: { supported: false } }) },
    ]);
    expect(list.map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);
    expect(pickDefaultModel(list).id).toBe('claude-sonnet-5-5');
    expect(pickDefaultModel([list[0]]).id).toBe('claude-opus-5-5');
  });
  it('기능에 맞춰 effort·구조화 출력·fallbacks·web_fetch 종류를 고른다', () => {
    const sonnet = modelProfile({ id: 'claude-sonnet-5-5', max_tokens: 128000, capabilities: caps() });
    expect(sonnet.effort('xhigh')).toBe('high'); // 없는 단계는 낮춰서
    expect(sonnet.structured).toBe(true);
    expect(sonnet.fallbacks).toBe(true);
    expect(sonnet.webFetchType).toBe('web_fetch_20260209');
    const haiku45 = modelProfile({
      id: 'claude-haiku-4-5',
      max_tokens: 64000,
      capabilities: caps({ effort: { supported: false }, thinking: { supported: true, types: { adaptive: { supported: false } } } }),
    });
    expect(haiku45.effort('high')).toBeNull();
    expect(haiku45.adaptiveThinking).toBe(false);
    expect(haiku45.fallbacks).toBe(false);
    expect(haiku45.webFetchType).toBe('web_fetch_20250910');
    expect(haiku45.maxTokens(64000)).toBe(64000);
    expect(modelProfile({ id: 'claude-x', max_tokens: 32000, capabilities: null }).maxTokens(64000)).toBe(32000);
  });
});

describe('소리 관련 프롬프트·분석 정리', () => {
  it('생성 요청에 나레이션 시점·효과음·박자가 들어간다', () => {
    const text = describeSoundPlan({ narration: [{ start: 0.5, end: 3, text: '안녕하세요' }], sfx: [{ time: 4, type: 'whoosh' }], bpm: 120 });
    expect(text).toContain('0.5–3.0초 "안녕하세요"');
    expect(text).toContain('4.0초 whoosh');
    expect(text).toContain('0.500초');
    expect(describeSoundPlan({ narration: [], sfx: [], bpm: null })).toBe('');
  });
  it('분석 스키마에 나레이션·음악이 필수로 있다', () => {
    expect(ANALYSIS_SCHEMA.required).toContain('narration');
    expect(ANALYSIS_SCHEMA.required).toContain('music');
    expect(ANALYSIS_SCHEMA.properties.music.properties.style.enum).toContain('luxury_ambient');
  });
  it('분석 결과의 나레이션·음악을 길이에 맞춰 정리한다', () => {
    const a = normalizeAnalysis({ narration: [{ start: 1, end: 40, text: '길다' }], music: { style: 'nope' } }, 0, 15, 'cute');
    expect(a.narration).toEqual([{ start: 1, end: 15, text: '길다' }]);
    expect(a.music.style).toBe('cute_bouncy');
  });
});
