// 앱 전체 설정 — 모델·크기·길이·컨셉·색감·글꼴

/** 분석과 모션그래픽 생성에 쓰는 Claude 모델 (최신 Sonnet). */
export const MODEL = 'claude-sonnet-5-5';
export const MODEL_LABEL = 'Claude Sonnet 5.5';

/** 거부(refusal) 시 서버가 다른 모델로 자동 재시도하게 하는 베타 기능. */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export const FPS = 30;
export const DURATIONS = [15, 30, 45, 60];
export const MAX_IMAGES = 12;

export const SIZES = [
  { id: '9x16', label: '세로 9:16', w: 1080, h: 1920, use: '쇼츠·릴스·틱톡' },
  { id: '1x1', label: '정사각 1:1', w: 1080, h: 1080, use: '인스타·페이스북 피드' },
  { id: '4x5', label: '세로 4:5', w: 1080, h: 1350, use: '인스타 피드 광고' },
  { id: '16x9', label: '가로 16:9', w: 1920, h: 1080, use: '유튜브·웹 배너' },
];

export const CONCEPTS = [
  { id: 'premium', label: '프리미엄·럭셔리', hint: '절제된 여백, 느리고 우아한 움직임, 고급스러운 명조·얇은 선, 깊은 색' },
  { id: 'minimal', label: '미니멀·모던', hint: '깔끔한 그리드, 큰 여백, 정확한 타이밍, 단색 면과 굵은 고딕' },
  { id: 'trendy', label: '트렌디·MZ', hint: '빠른 컷, 키네틱 타이포, 스티커·배지, 과감한 색 대비, 리듬감' },
  { id: 'natural', label: '감성·내추럴', hint: '부드러운 페이드, 따뜻한 톤, 손글씨 느낌, 자연광 같은 빛 번짐' },
  { id: 'dynamic', label: '다이내믹·스포티', hint: '사선 구도, 속도감 있는 슬라이드, 모션 라인, 강한 대비' },
  { id: 'sale', label: '세일·이벤트', hint: '가격·혜택 강조, 카운트다운, 큼직한 배지, 강렬한 빨강·노랑 포인트' },
  { id: 'cute', label: '귀여움·키즈', hint: '둥근 도형, 통통 튀는 바운스, 파스텔, 둥근 글꼴' },
  { id: 'tech', label: '테크·미래', hint: '다크 배경, 네온 라인, 그리드·스캔 효과, 정밀한 HUD 요소' },
  { id: 'custom', label: '직접 입력', hint: '' },
];

/** 색감 프리셋. colors=null 이면 분석 결과(상품·브랜드 색)를 쓴다. */
export const PALETTES = [
  { id: 'auto', label: '자동 추출', colors: null },
  { id: 'mint', label: '민트 프레시', colors: { primary: '#0E9F8A', secondary: '#7FE3CF', accent: '#FF2D3A', background: '#F2FFFB', text: '#0B2B26' } },
  { id: 'gold', label: '블랙 & 골드', colors: { primary: '#C9A45C', secondary: '#3A3A3A', accent: '#F3E2B3', background: '#0E0E0E', text: '#FFFFFF' } },
  { id: 'pastel', label: '파스텔 드림', colors: { primary: '#F7A8C4', secondary: '#B8D8F8', accent: '#FFD86E', background: '#FFF7FB', text: '#3A2F45' } },
  { id: 'vivid', label: '비비드 팝', colors: { primary: '#FF3D7F', secondary: '#3D5AFE', accent: '#FFE500', background: '#FFFFFF', text: '#111111' } },
  { id: 'mono', label: '모노 미니멀', colors: { primary: '#222222', secondary: '#9A9A9A', accent: '#E5002B', background: '#F5F5F3', text: '#111111' } },
  { id: 'beige', label: '내추럴 베이지', colors: { primary: '#B08968', secondary: '#DDB892', accent: '#7F5539', background: '#F7F1EA', text: '#3B2A1E' } },
  { id: 'neon', label: '네온 나이트', colors: { primary: '#00F0FF', secondary: '#8A2BE2', accent: '#FF2E88', background: '#07071A', text: '#FFFFFF' } },
  { id: 'red', label: '레드 세일', colors: { primary: '#E5002B', secondary: '#FFC400', accent: '#111111', background: '#FFF4F0', text: '#1A0A0A' } },
  { id: 'custom', label: '직접 선택', colors: null },
];

export const DEFAULT_CUSTOM_COLORS = { primary: '#0E9F8A', secondary: '#CFF5EB', accent: '#E5002B', background: '#FFFFFF' };

export const LANGS = [
  { id: 'ko', label: '한국어' },
  { id: 'en', label: 'English' },
];

/** 모션그래픽에서 쓰는 글꼴 (public/fonts, 모두 SIL OFL). */
export const FONT_FILES = [
  { family: 'Pretendard', weight: '400', file: 'Pretendard-Regular.woff2' },
  { family: 'Pretendard', weight: '700', file: 'Pretendard-Bold.woff2' },
  { family: 'Pretendard', weight: '900', file: 'Pretendard-Black.woff2' },
  { family: 'Black Han Sans', weight: '400', file: 'BlackHanSans-Regular.woff2' },
  { family: 'Gowun Batang', weight: '700', file: 'GowunBatang-Bold.woff2' },
  { family: 'Jua', weight: '400', file: 'Jua-Regular.woff2' },
];

/** 배경음악 스타일 (브라우저에서 합성). bpm = 권장 빠르기 범위. */
export const MUSIC_STYLES = [
  { id: 'luxury_ambient', label: '럭셔리 앰비언트', bpm: [70, 88] },
  { id: 'minimal_modern', label: '미니멀 모던', bpm: [90, 110] },
  { id: 'upbeat_pop', label: '경쾌한 팝', bpm: [108, 124] },
  { id: 'acoustic_warm', label: '따뜻한 어쿠스틱', bpm: [86, 104] },
  { id: 'sporty_edm', label: '스포티 EDM', bpm: [122, 132] },
  { id: 'sale_hype', label: '세일 하이프', bpm: [118, 128] },
  { id: 'cute_bouncy', label: '귀여운 바운스', bpm: [102, 120] },
  { id: 'tech_synthwave', label: '테크 신스웨이브', bpm: [94, 112] },
  { id: 'cinematic', label: '시네마틱', bpm: [78, 96] },
];

/** 컨셉별 기본 음악 스타일 (분석 결과가 없을 때). */
export const CONCEPT_MUSIC = {
  premium: 'luxury_ambient',
  minimal: 'minimal_modern',
  trendy: 'upbeat_pop',
  natural: 'acoustic_warm',
  dynamic: 'sporty_edm',
  sale: 'sale_hype',
  cute: 'cute_bouncy',
  tech: 'tech_synthwave',
  custom: 'upbeat_pop',
};

export const KEY_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export const SFX_TYPES = [
  { id: 'whoosh', label: '휙(전환)' },
  { id: 'swipe', label: '스와이프' },
  { id: 'riser', label: '상승음' },
  { id: 'impact', label: '쿵(강조)' },
  { id: 'pop', label: '뽁(배지)' },
  { id: 'sparkle', label: '반짝' },
  { id: 'click', label: '클릭' },
];

/** 나레이션 목소리 (Supertonic 3 여성 음성 스타일 F1~F5). */
export const VOICES = [
  { id: 'F1', label: '여성 1' },
  { id: 'F2', label: '여성 2' },
  { id: 'F3', label: '여성 3' },
  { id: 'F4', label: '여성 4' },
  { id: 'F5', label: '여성 5' },
];

export const DEFAULT_SOUND = { music: true, musicVolume: 0.7, narration: true, voice: 'F1', speed: 1.0 };

export function findById(list, id) {
  return list.find((item) => item.id === id) || list[0];
}
