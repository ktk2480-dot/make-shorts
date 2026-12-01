import './styles.css';
import {
  FPS, DURATIONS, SIZES, CONCEPTS, PALETTES, LANGS, MAX_IMAGES, DEFAULT_CUSTOM_COLORS, MUSIC_STYLES, KEY_NAMES, SFX_TYPES,
  VOICES, DEFAULT_SOUND, findById,
} from './config.js';
import { resolvePalette } from './color.js';
import { analyze, generateMotion, reviseMotion, fixMotion, listModels, describeError, forgetClient, UserFacingError } from './claude.js';
import { FALLBACK_LIST, pickDefaultModel } from './models.js';
import { normalizeMusicSpec } from './audio/music.js';
import { narrationToText, parseNarrationText, normalizeNarration } from './audio/narration.js';
import { buildSoundtrack, soundKey } from './audio/soundtrack.js';
import { prepareTts, synthesize, onTtsProgress, ttsBackend } from './audio/tts.js';
import { SoundPlayer } from './audio/sound-player.js';
import { audioFile, wavBlob } from './audio/codec.js';
import { assetFromBlob, assetFromUrl, mapLimit, blobToDataUrl } from './images.js';
import { MotionPlayer, RenderError } from './player.js';
import { exportVideo, ExportCancelled } from './exporter.js';
import { buildStandaloneDocument } from './sandbox.js';
import { loadFontBuffers, fontUrls } from './fonts.js';
import { $, h, clear, formatTime, formatBytes, downloadBlob, safeFileName, toast } from './dom.js';

const AUTO_FIX_LIMIT = 2;
const HOMEPAGE_DEFAULT_PICK = 6;
const ROLE_LABEL = { hero: '대표 컷', product: '상품 컷', detail: '디테일', lifestyle: '연출 컷', logo: '로고', texture: '질감', other: '기타' };

const state = {
  apiKey: '',
  keyState: 'empty',
  checkingKey: false,
  models: [],
  model: FALLBACK_LIST[0],
  sound: { ...DEFAULT_SOUND },
  narration: [],
  narrationText: '',
  narrationErrors: [],
  music: null,
  soundtrack: null, // { key, buffer, warnings, narrationFailed }
  soundBusy: false,
  assets: [],
  loadingFiles: 0,
  url: '',
  options: {
    concept: 'premium',
    conceptCustom: '',
    palette: 'auto',
    customColors: { ...DEFAULT_CUSTOM_COLORS },
    size: '9x16',
    duration: 15,
    lang: 'ko',
    extra: '',
  },
  analysis: null,
  analyzedAssets: [],
  analysisSourceKey: '',
  analysisOptionsKey: '',
  brief: '',
  homepage: [],
  hpToken: 0,
  busy: null,
  abort: null,
  history: null,
  code: '',
  genImages: [],
  genSettings: null,
  playing: false,
  seeking: false,
  time: 0,
  lastError: null,
  gen: { started: 0, label: '', phase: '', lines: 0 },
};

const el = {
  keyPill: $('#keyPill'),
  modelBadge: $('#modelBadge'),
  apiKey: $('#apiKey'),
  toggleKey: $('#toggleKey'),
  checkKey: $('#checkKey'),
  keyResult: $('#keyResult'),
  modelSelect: $('#modelSelect'),
  modelNote: $('#modelNote'),
  musicOn: $('#musicOn'),
  musicVolume: $('#musicVolume'),
  narrationOn: $('#narrationOn'),
  voiceSpeed: $('#voiceSpeed'),
  voiceSpeedOut: $('#voiceSpeedOut'),
  voiceBox: $('#voiceBox'),
  voiceList: $('#voiceList'),
  voicePreview: $('#voicePreview'),
  ttsProgress: $('#ttsProgress'),
  ttsBar: $('#ttsBar'),
  ttsText: $('#ttsText'),
  resoundBtn: $('#resoundBtn'),
  muteBtn: $('#muteBtn'),
  soundStatus: $('#soundStatus'),
  dlAudio: $('#dlAudio'),
  dropzone: $('#dropzone'),
  fileInput: $('#fileInput'),
  thumbs: $('#thumbs'),
  urlInput: $('#urlInput'),
  conceptChips: $('#conceptChips'),
  conceptCustom: $('#conceptCustom'),
  paletteList: $('#paletteList'),
  customColors: $('#customColors'),
  sizeList: $('#sizeList'),
  durationList: $('#durationList'),
  langList: $('#langList'),
  extraInput: $('#extraInput'),
  analyzeBtn: $('#analyzeBtn'),
  analyzeCancel: $('#analyzeCancel'),
  analyzeStatus: $('#analyzeStatus'),
  staleNotice: $('#staleNotice'),
  analysisView: $('#analysisView'),
  generateBtn: $('#generateBtn'),
  generateCancel: $('#generateCancel'),
  generateStatus: $('#generateStatus'),
  codeTail: $('#codeTail'),
  renderError: $('#renderError'),
  renderErrorText: $('#renderErrorText'),
  fixBtn: $('#fixBtn'),
  reviseBox: $('#reviseBox'),
  reviseInput: $('#reviseInput'),
  reviseBtn: $('#reviseBtn'),
  regenerateBtn: $('#regenerateBtn'),
  previewPanel: $('#previewPanel'),
  stage: $('#stage'),
  stageEmpty: $('#stageEmpty'),
  stageBusy: $('#stageBusy'),
  stageBusyText: $('#stageBusyText'),
  previewMeta: $('#previewMeta'),
  previewNote: $('#previewNote'),
  playerControls: $('#playerControls'),
  playBtn: $('#playBtn'),
  seek: $('#seek'),
  timeLabel: $('#timeLabel'),
  dlMp4: $('#dlMp4'),
  dlHtml: $('#dlHtml'),
  dlPng: $('#dlPng'),
  exportBox: $('#exportBox'),
  exportBar: $('#exportBar'),
  exportText: $('#exportText'),
  exportCancel: $('#exportCancel'),
};

const sound = new SoundPlayer();

const player = new MotionPlayer(el.stage, {
  onTime(t) {
    // 미리보기가 처음으로 돌아가 반복 재생되면 소리도 그 위치에서 다시 튼다
    if (state.playing && t < state.time - 0.5) sound.play(t);
    state.time = t;
    if (!state.seeking) el.seek.value = String(t);
    renderTime();
  },
  onState(playing) {
    state.playing = playing;
    if (!playing) sound.stop();
    el.playerControls.dataset.playing = String(playing);
    el.playBtn.setAttribute('aria-label', playing ? '일시정지' : '재생');
  },
  onError(err) {
    state.lastError = err;
    showRenderError(err);
    if (!state.busy) setStatus(el.generateStatus, '미리보기 실행 중 오류가 났습니다.', 'error');
  },
});

/* ------------------------------------------------------------------ */
/* 공통                                                                */
/* ------------------------------------------------------------------ */

function setStatus(target, text, kind = 'info') {
  clear(target);
  target.dataset.state = kind;
  if (kind === 'busy') target.append(h('span', { class: 'spinner', 'aria-hidden': 'true' }));
  if (text) target.append(h('span', {}, text));
}

function beginBusy(kind) {
  state.busy = kind;
  state.abort = new AbortController();
  el.analyzeCancel.hidden = kind !== 'analyze';
  el.generateCancel.hidden = kind !== 'generate';
  updateButtons();
  return state.abort;
}

function endBusy() {
  state.busy = null;
  state.abort = null;
  el.analyzeCancel.hidden = true;
  el.generateCancel.hidden = true;
  updateButtons();
}

const sourceKey = () => `${state.assets.map((a) => a.id).join(',')}|${state.url.trim()}`;
const optionsKey = () => JSON.stringify(state.options);
const homepageLoading = () => state.homepage.some((x) => x.status === 'loading');
const sourcesStale = () => !!state.analysis && state.analysisSourceKey !== sourceKey();

function updateButtons() {
  const busy = !!state.busy;
  const hasKey = !!state.apiKey;
  el.checkKey.disabled = !hasKey || state.checkingKey;
  el.analyzeBtn.disabled = busy || !hasKey || state.loadingFiles > 0 || (!state.assets.length && !state.url.trim());
  el.generateBtn.disabled = busy || !hasKey || !state.analysis || sourcesStale() || homepageLoading();
  el.reviseBtn.disabled = busy || !hasKey || !state.history;
  el.regenerateBtn.disabled = el.generateBtn.disabled;
  el.fixBtn.disabled = busy || !hasKey || !state.history || !state.lastError;
  const canUse = player.ready && !busy;
  el.dlMp4.disabled = !canUse;
  el.dlHtml.disabled = !canUse;
  el.dlPng.disabled = !canUse;
  el.dlAudio.disabled = busy || !state.soundtrack?.buffer;
  el.muteBtn.disabled = !player.ready || !sound.hasSound;
  el.modelSelect.disabled = busy || !state.models.length;
  el.resoundBtn.disabled = busy || !state.code || !state.analysis;
  el.voicePreview.disabled = state.soundBusy || !state.sound.narration;
  el.playBtn.disabled = !player.ready || state.busy === 'export';
  el.seek.disabled = el.playBtn.disabled;
  el.generateBtn.textContent = state.code ? '새로 만들기' : '모션그래픽 만들기';
  if (state.analysis && !busy) {
    if (sourcesStale()) el.generateBtn.title = '이미지나 주소가 바뀌었습니다. 다시 분석해 주세요.';
    else if (homepageLoading()) el.generateBtn.title = '홈페이지 이미지를 불러오는 중입니다.';
    else el.generateBtn.removeAttribute('title');
  }
}

function updateKeyPill() {
  const map = { empty: 'API 키 필요', entered: 'API 키 입력됨', ok: '연결됨 ✓', bad: 'API 키 확인 필요' };
  el.keyPill.dataset.state = state.keyState;
  el.keyPill.textContent = map[state.keyState];
}

function updateStale() {
  if (!state.analysis) {
    el.staleNotice.hidden = true;
    return;
  }
  if (sourcesStale()) {
    el.staleNotice.hidden = false;
    el.staleNotice.textContent = '분석한 뒤에 이미지나 홈페이지 주소가 바뀌었습니다. 다시 분석해야 생성할 수 있어요.';
  } else if (state.analysisOptionsKey !== optionsKey()) {
    el.staleNotice.hidden = false;
    el.staleNotice.textContent = '분석한 뒤에 옵션이 바뀌었습니다. 생성할 때는 새 옵션이 우선 적용됩니다. 브리프까지 새 옵션에 맞추려면 다시 분석하세요.';
  } else {
    el.staleNotice.hidden = true;
  }
}

function setStageSize(sizeId) {
  el.stage.dataset.size = sizeId;
}

function setStageBusy(on, text = '') {
  el.stageBusy.hidden = !on;
  if (text) el.stageBusyText.textContent = text;
}

function renderTime() {
  const d = state.genSettings?.duration ?? state.options.duration;
  el.timeLabel.textContent = `${formatTime(state.time)} / ${formatTime(d, false)}`;
}

function renderPreviewMeta() {
  const s = state.genSettings;
  if (s) {
    el.previewMeta.textContent = `${s.W}×${s.H} · ${s.duration}초 · ${FPS}fps`;
  } else {
    const size = findById(SIZES, state.options.size);
    el.previewMeta.textContent = `${size.w}×${size.h} · ${state.options.duration}초`;
  }
}

function currentSettings() {
  const size = findById(SIZES, state.options.size);
  return {
    W: size.w,
    H: size.h,
    sizeId: size.id,
    duration: state.options.duration,
    palette: resolvePalette(state.options, state.analysis),
  };
}

function baseName() {
  const s = state.genSettings || currentSettings();
  return `${safeFileName(state.analysis?.product_name)}_${s.sizeId}_${s.duration}s`;
}

/* ------------------------------------------------------------------ */
/* 1. API 키                                                           */
/* ------------------------------------------------------------------ */

let keyTimer = 0;
el.apiKey.addEventListener('input', () => {
  state.apiKey = el.apiKey.value.trim();
  state.keyState = state.apiKey ? 'entered' : 'empty';
  if (!state.apiKey) {
    forgetClient();
    setModelList([]);
  }
  el.keyResult.textContent = '';
  el.keyResult.removeAttribute('data-state');
  updateKeyPill();
  updateButtons();
  // 키를 다 붙여 넣으면 자동으로 모델 목록을 불러온다
  clearTimeout(keyTimer);
  if (state.apiKey.length >= 20) keyTimer = setTimeout(() => loadModels(), 700);
});

function modelLabel(m) {
  return m.id === 'claude-sonnet-5-5' ? `${m.display_name} (기본)` : m.display_name;
}

function setModelList(list) {
  state.models = list;
  clear(el.modelSelect);
  if (!list.length) {
    el.modelSelect.append(h('option', {}, 'API 키를 넣으면 쓸 수 있는 모델 목록을 불러옵니다'));
    state.model = FALLBACK_LIST[0];
  } else {
    const keep = list.find((m) => m.id === state.model?.id);
    state.model = keep || pickDefaultModel(list);
    list.forEach((m) => {
      const opt = h('option', { value: m.id }, `${modelLabel(m)} · ${m.id}`);
      opt.selected = m.id === state.model.id;
      el.modelSelect.append(opt);
    });
  }
  el.modelBadge.textContent = state.model.display_name;
  updateButtons();
}

el.modelSelect.addEventListener('change', () => {
  const m = state.models.find((x) => x.id === el.modelSelect.value);
  if (!m) return;
  state.model = m;
  el.modelBadge.textContent = m.display_name;
  toast(`${m.display_name}로 분석·생성합니다.`);
});

async function loadModels() {
  if (!state.apiKey || state.checkingKey) return;
  const key = state.apiKey;
  state.checkingKey = true;
  updateButtons();
  el.keyResult.removeAttribute('data-state');
  el.keyResult.textContent = '키를 확인하고 모델 목록을 불러오는 중…';
  try {
    const list = await listModels(key);
    if (key !== state.apiKey) return;
    setModelList(list.length ? list : FALLBACK_LIST);
    state.keyState = 'ok';
    el.keyResult.dataset.state = 'ok';
    el.keyResult.textContent = `연결되었습니다 · 모델 ${state.models.length}개 사용 가능`;
  } catch (err) {
    if (key !== state.apiKey) return;
    state.keyState = 'bad';
    el.keyResult.dataset.state = 'bad';
    el.keyResult.textContent = describeError(err);
    setModelList([]);
  } finally {
    state.checkingKey = false;
    updateKeyPill();
    updateButtons();
  }
}

el.toggleKey.addEventListener('click', () => {
  const show = el.apiKey.type === 'password';
  el.apiKey.type = show ? 'text' : 'password';
  el.toggleKey.textContent = show ? '숨기기' : '보기';
  el.toggleKey.setAttribute('aria-pressed', String(show));
});

el.checkKey.addEventListener('click', () => {
  clearTimeout(keyTimer);
  loadModels();
});

/* ------------------------------------------------------------------ */
/* 2. 이미지 · 주소                                                     */
/* ------------------------------------------------------------------ */

function isImageFile(f) {
  return (f.type && f.type.startsWith('image/')) || /\.(jpe?g|png|webp|gif|avif|bmp|svg|heic|heif)$/i.test(f.name || '');
}

async function addFiles(fileList) {
  const files = [...fileList].filter(isImageFile);
  if (!files.length) {
    toast('이미지 파일만 올릴 수 있어요.', 'error');
    return;
  }
  const room = MAX_IMAGES - state.assets.length - state.loadingFiles;
  if (room <= 0) {
    toast(`이미지는 최대 ${MAX_IMAGES}장까지 올릴 수 있어요.`, 'error');
    return;
  }
  const take = files.slice(0, room);
  if (files.length > room) toast(`최대 ${MAX_IMAGES}장까지라 ${files.length - room}장은 빼고 올렸어요.`);
  state.loadingFiles += take.length;
  renderThumbs();
  updateButtons();
  const results = await mapLimit(take, 3, (f) => assetFromBlob(f, { name: f.name || '붙여넣은 이미지', source: 'upload' }));
  results.forEach((r, i) => {
    if (r.ok) state.assets.push(r.value);
    else toast(`${take[i].name || '이미지'}: ${r.error?.message || '불러오지 못했습니다.'}`, 'error', 6000);
  });
  state.loadingFiles -= take.length;
  onSourcesChanged();
}

function renderThumbs() {
  clear(el.thumbs);
  state.assets.forEach((a, i) => {
    el.thumbs.append(
      h(
        'li',
        { class: `thumb${a.hasAlpha ? ' alpha' : ''}` },
        h('img', { src: a.thumbUrl, alt: a.name, loading: 'lazy' }),
        h('span', { class: 'tag' }, String(i + 1)),
        a.hasAlpha ? h('span', { class: 'tag2' }, '누끼') : null,
        h('button', {
          type: 'button',
          class: 'remove',
          'aria-label': `${a.name} 빼기`,
          title: '빼기',
          onclick: () => {
            state.assets = state.assets.filter((x) => x.id !== a.id);
            onSourcesChanged();
          },
        }, '×')
      )
    );
  });
  for (let i = 0; i < state.loadingFiles; i++) {
    el.thumbs.append(h('li', { class: 'thumb loading', 'aria-label': '불러오는 중' }, h('span', { class: 'tag' }, '…')));
  }
}

function onSourcesChanged() {
  renderThumbs();
  updateStale();
  updateButtons();
}

el.dropzone.addEventListener('click', () => el.fileInput.click());
el.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    el.fileInput.click();
  }
});
el.fileInput.addEventListener('change', () => {
  if (el.fileInput.files?.length) addFiles(el.fileInput.files);
  el.fileInput.value = '';
});
['dragenter', 'dragover'].forEach((type) =>
  el.dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    el.dropzone.classList.add('drag');
  })
);
['dragleave', 'drop'].forEach((type) => el.dropzone.addEventListener(type, () => el.dropzone.classList.remove('drag')));
el.dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
});
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])].filter(isImageFile);
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});
el.urlInput.addEventListener('input', () => {
  state.url = el.urlInput.value;
  updateStale();
  updateButtons();
});

function normalizeUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new UserFacingError('홈페이지 주소 형식이 올바르지 않습니다.');
  }
  if (!url.hostname.includes('.')) throw new UserFacingError('홈페이지 주소 형식이 올바르지 않습니다.');
  return url.href;
}

/* ------------------------------------------------------------------ */
/* 3. 옵션                                                              */
/* ------------------------------------------------------------------ */

function radioGroup(container, items, getSelected, onSelect, renderItem) {
  clear(container);
  const refresh = () => {
    container.querySelectorAll('[role="radio"]').forEach((b) => {
      const on = b.dataset.id === String(getSelected());
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };
  items.forEach((item) => {
    const btn = renderItem(item);
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.dataset.id = String(item.id);
    btn.addEventListener('click', () => {
      onSelect(item.id);
      refresh();
      onOptionsChanged();
    });
    container.append(btn);
  });
  container.addEventListener('keydown', (e) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const btns = [...container.querySelectorAll('[role="radio"]')];
    const i = btns.findIndex((b) => b.dataset.id === String(getSelected()));
    const next = btns[(i + keys[e.key] + btns.length) % btns.length];
    next.click();
    next.focus();
  });
  refresh();
  return refresh;
}

function paletteSwatch(p) {
  if (p.id === 'auto') {
    const colors = state.analysis?.palette;
    if (colors) {
      const pal = resolvePalette({ palette: 'auto' }, state.analysis);
      return h('span', { class: 'swatches' }, ['primary', 'secondary', 'accent', 'background', 'text'].map((k) => h('i', { style: { background: pal[k] } })));
    }
    return h('span', { class: 'swatches auto' });
  }
  if (p.id === 'custom') {
    const c = state.options.customColors;
    return h('span', { class: 'swatches' }, ['primary', 'secondary', 'accent', 'background'].map((k) => h('i', { style: { background: c[k] } })));
  }
  return h('span', { class: 'swatches' }, ['primary', 'secondary', 'accent', 'background', 'text'].map((k) => h('i', { style: { background: p.colors[k] } })));
}

function buildPaletteGroup() {
  radioGroup(
    el.paletteList,
    PALETTES,
    () => state.options.palette,
    (id) => {
      state.options.palette = id;
      el.customColors.hidden = id !== 'custom';
    },
    (p) => h('button', { class: 'pal', 'aria-label': `색감 ${p.label}` }, paletteSwatch(p), h('span', {}, p.label))
  );
  el.customColors.hidden = state.options.palette !== 'custom';
}

function buildOptions() {
  radioGroup(el.conceptChips, CONCEPTS, () => state.options.concept, (id) => (state.options.concept = id), (c) => h('button', { class: 'chip', title: c.hint || '' }, c.label));
  buildPaletteGroup();
  radioGroup(
    el.sizeList,
    SIZES,
    () => state.options.size,
    (id) => (state.options.size = id),
    (s) => {
      const k = 40 / Math.max(s.w, s.h);
      return h(
        'button',
        { class: 'size' },
        h('span', { class: 'shape', 'aria-hidden': 'true' }, h('i', { style: { width: `${Math.round(s.w * k)}px`, height: `${Math.round(s.h * k)}px` } })),
        h('b', {}, s.label),
        h('span', {}, `${s.w}×${s.h}`),
        h('span', {}, s.use)
      );
    }
  );
  radioGroup(el.durationList, DURATIONS.map((d) => ({ id: d })), () => state.options.duration, (id) => (state.options.duration = Number(id)), (d) => h('button', { class: 'seg' }, `${d.id}초`));
  radioGroup(el.langList, LANGS, () => state.options.lang, (id) => (state.options.lang = id), (l) => h('button', { class: 'seg' }, l.label));

  el.conceptCustom.addEventListener('input', () => {
    state.options.conceptCustom = el.conceptCustom.value;
    onOptionsChanged();
  });
  el.extraInput.addEventListener('input', () => {
    state.options.extra = el.extraInput.value;
    onOptionsChanged();
  });
  el.customColors.querySelectorAll('input[type="color"]').forEach((input) => {
    input.value = state.options.customColors[input.dataset.color];
    input.addEventListener('input', () => {
      state.options.customColors[input.dataset.color] = input.value;
      buildPaletteGroup();
      onOptionsChanged();
    });
  });
}

/* ---------- 소리 설정 ---------- */

function ttsLang() {
  return state.options.lang === 'en' ? 'en' : 'ko';
}

function renderTtsProgress(p) {
  el.ttsProgress.hidden = false;
  if (p.phase === 'download') {
    const pct = p.total ? p.loaded / p.total : 0;
    el.ttsBar.style.width = `${Math.round(pct * 100)}%`;
    el.ttsText.textContent =
      pct >= 1 ? '음성 모델 받기 완료 · 여는 중…' : `음성 모델 받는 중 ${formatBytes(p.loaded)} / ${formatBytes(p.total)} (처음 한 번만)`;
    if (state.gen.started) {
      state.gen.sound = `음성 모델 받는 중 ${Math.round(pct * 100)}%`;
      renderGenStatus();
    }
  } else if (p.phase === 'prepare') {
    el.ttsBar.style.width = '100%';
    el.ttsText.textContent = '음성 모델을 여는 중…';
  }
}

function markTtsReady() {
  el.ttsProgress.hidden = false;
  el.ttsBar.style.width = '100%';
  const how = ttsBackend() === 'webgpu' ? '그래픽 가속(WebGPU)' : 'CPU(WASM)';
  el.ttsText.textContent = `음성 모델 준비 완료 · ${how}로 만듭니다`;
}

async function previewVoice() {
  if (state.soundBusy || !state.sound.narration) return;
  state.soundBusy = true;
  updateButtons();
  const text = ttsLang() === 'en' ? 'Hello! Let me show you something special today.' : '안녕하세요! 오늘 소개해 드릴 상품, 정말 특별해요.';
  try {
    const { samples, sampleRate } = await synthesize({ text, lang: ttsLang(), voice: state.sound.voice, speed: state.sound.speed });
    markTtsReady();
    const ctx = new AudioContext();
    const buf = ctx.createBuffer(1, samples.length, sampleRate);
    buf.copyToChannel(samples, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => ctx.close();
    src.start();
  } catch (err) {
    el.ttsText.textContent = '음성 모델을 쓸 수 없습니다.';
    toast(`목소리를 만들지 못했습니다: ${err?.message || err}`, 'error', 8000);
  } finally {
    state.soundBusy = false;
    updateButtons();
  }
}

function onSoundChanged() {
  if (state.code && state.soundtrack) {
    el.soundStatus.dataset.state = 'warn';
    el.soundStatus.textContent = '소리 설정이 바뀌었습니다. ‘소리만 다시 만들기’를 누르면 반영됩니다.';
  }
  updateButtons();
}

function buildSoundOptions() {
  el.musicOn.checked = state.sound.music;
  el.narrationOn.checked = state.sound.narration;
  el.musicVolume.value = String(Math.round(state.sound.musicVolume * 100));
  el.voiceSpeed.value = String(state.sound.speed);
  el.musicOn.addEventListener('change', () => {
    state.sound.music = el.musicOn.checked;
    onSoundChanged();
  });
  el.musicVolume.addEventListener('input', () => {
    state.sound.musicVolume = Number(el.musicVolume.value) / 100;
    onSoundChanged();
  });
  el.narrationOn.addEventListener('change', () => {
    state.sound.narration = el.narrationOn.checked;
    el.voiceBox.classList.toggle('off', !state.sound.narration);
    onSoundChanged();
  });
  el.voiceSpeed.addEventListener('input', () => {
    state.sound.speed = Number(el.voiceSpeed.value);
    el.voiceSpeedOut.textContent = `${state.sound.speed.toFixed(2)}×`;
    onSoundChanged();
  });
  radioGroup(el.voiceList, VOICES, () => state.sound.voice, (id) => {
    state.sound.voice = id;
    onSoundChanged();
  }, (v) => h('button', { class: 'seg' }, v.label));
  el.voicePreview.addEventListener('click', previewVoice);
  onTtsProgress(renderTtsProgress);
}

function onOptionsChanged() {
  updateStale();
  if (!player.ready) {
    setStageSize(state.options.size);
    renderTime();
  }
  renderPreviewMeta();
}

/* ------------------------------------------------------------------ */
/* 4. 분석                                                              */
/* ------------------------------------------------------------------ */

const letterOf = (i) => String.fromCharCode(65 + i);

async function runAnalysis() {
  if (state.busy) return;
  let url = '';
  try {
    url = normalizeUrl(state.url);
  } catch (err) {
    setStatus(el.analyzeStatus, err.message, 'error');
    return;
  }
  if (!state.apiKey) {
    setStatus(el.analyzeStatus, 'Claude API 키를 먼저 입력해 주세요.', 'error');
    el.apiKey.focus();
    return;
  }
  if (!state.assets.length && !url) {
    setStatus(el.analyzeStatus, '이미지를 올리거나 홈페이지 주소를 넣어 주세요.', 'error');
    return;
  }
  const ctrl = beginBusy('analyze');
  const keyAtStart = sourceKey();
  const assets = [...state.assets];
  const optionsAtStart = optionsKey();
  setStatus(el.analyzeStatus, '분석을 시작합니다…', 'busy');
  try {
    const analysis = await analyze({
      apiKey: state.apiKey,
      model: state.model,
      assets,
      url,
      options: structuredClone(state.options),
      signal: ctrl.signal,
      onStatus: (s) => setStatus(el.analyzeStatus, s, 'busy'),
    });
    state.analysis = analysis;
    state.analyzedAssets = assets;
    state.analysisSourceKey = keyAtStart;
    state.analysisOptionsKey = optionsAtStart;
    state.brief = analysis.motion_brief;
    state.narration = analysis.narration;
    state.narrationText = narrationToText(analysis.narration);
    state.narrationErrors = [];
    state.music = analysis.music;
    state.hpToken += 1;
    state.homepage = analysis.homepage.image_urls.map((u, i) => ({ letter: letterOf(i), url: u, status: 'loading', asset: null, selected: false }));
    if (state.keyState !== 'ok') {
      state.keyState = 'ok';
      updateKeyPill();
    }
    setStatus(el.analyzeStatus, '분석 완료! 내용을 확인하고, 필요하면 아래 브리프를 고친 뒤 생성하세요.', 'ok');
    renderAnalysis();
    renderTimeline();
    buildPaletteGroup();
    updateStale();
    // 나레이션을 쓸 거라면 음성 모델을 미리 받아 둔다 (생성 시간 단축)
    if (state.sound.narration && state.narration.length) prepareTts().then(markTtsReady, () => {});
    if (state.homepage.length) loadHomepageImages();
  } catch (err) {
    setStatus(el.analyzeStatus, describeError(err), 'error');
  } finally {
    endBusy();
  }
}

function listBox(title, items) {
  return h('div', { class: 'an-box' }, h('h4', {}, title), items.length ? h('ul', {}, items.map((t) => h('li', {}, t))) : h('p', {}, '—'));
}

function textBox(title, text) {
  return h('div', { class: 'an-box' }, h('h4', {}, title), h('p', {}, text || '—'));
}

function renderAnalysis() {
  const a = state.analysis;
  const view = clear(el.analysisView);
  view.hidden = !a;
  if (!a) return;

  view.append(
    h(
      'div',
      { class: 'an-title' },
      h('h3', {}, a.product_name || '상품'),
      a.brand_name ? h('span', { class: 'badge' }, a.brand_name) : null,
      a.category ? h('span', { class: 'badge' }, a.category) : null,
      a.price_or_offer ? h('span', { class: 'badge' }, a.price_or_offer) : null
    ),
    a.summary ? h('p', {}, a.summary) : null
  );

  const pal = resolvePalette({ palette: 'auto' }, a);
  const grid = h(
    'div',
    { class: 'an-grid' },
    listBox('핵심 특징', a.key_features),
    listBox('셀링 포인트', a.selling_points),
    textBox('주요 고객', a.target_audience),
    h('div', { class: 'an-box' }, h('h4', {}, '분위기'), a.mood_keywords.length ? h('div', { class: 'tags' }, a.mood_keywords.map((k) => h('span', {}, k))) : h('p', {}, '—')),
    listBox('헤드라인 후보', a.headline_options),
    textBox('행동 유도 문구(CTA)', a.cta),
    h(
      'div',
      { class: 'an-box' },
      h('h4', {}, '추천 색감'),
      h('div', { class: 'an-palette' }, ['primary', 'secondary', 'accent', 'background', 'text'].map((k) => h('i', { title: `${k} ${pal[k]}`, style: { background: pal[k] } }))),
      h('p', { class: 'small' }, '색감에서 ‘자동 추출’을 고르면 이 색을 씁니다.')
    )
  );
  view.append(grid);

  if (state.analyzedAssets.length) {
    view.append(
      h(
        'div',
        { class: 'an-box' },
        h('h4', {}, '이미지 활용 계획'),
        h(
          'ul',
          { class: 'an-images' },
          state.analyzedAssets.map((asset, i) => {
            const info = a.images.find((im) => im.index === i + 1);
            const head = `이미지 ${i + 1} · ${ROLE_LABEL[info?.role] || '기타'}${info ? ` · 우선순위 ${info.use_priority}` : ''}`;
            return h('li', {}, h('img', { src: asset.thumbUrl, alt: '' }), h('div', {}, h('b', {}, head), h('br'), info?.description || asset.name));
          })
        )
      )
    );
  }

  if (state.analysisSourceKey.split('|')[1]) {
    view.append(h('div', { class: 'an-box', id: 'hpBox' }));
    renderHomepage();
  }

  view.append(renderNarrationEditor(), renderMusicEditor());

  const counter = h('small', {}, `${state.brief.length}자`);
  const textarea = h('textarea', { class: 'input', id: 'briefInput', rows: '12', 'aria-label': '모션그래픽 생성 프롬프트(브리프)' });
  textarea.value = state.brief;
  textarea.addEventListener('input', () => {
    state.brief = textarea.value;
    counter.textContent = `${state.brief.length}자`;
  });
  view.append(
    h(
      'div',
      { class: 'brief' },
      h('div', { class: 'brief-head' }, h('h4', {}, '모션그래픽 생성 프롬프트 (브리프)'), counter),
      h('p', { class: 'note' }, 'Claude가 쓴 장면별 제작 지시입니다. 문구나 순서를 직접 고쳐도 됩니다.'),
      textarea
    )
  );
}

function analysisDuration() {
  return state.options.duration;
}

function renderNarrationEditor() {
  const errors = h('p', { class: 'script-error', role: 'alert' });
  const textarea = h('textarea', { class: 'input', id: 'narrationInput', rows: '6', 'aria-label': '나레이션 대본', spellcheck: 'false' });
  textarea.value = state.narrationText;
  const showErrors = () => {
    errors.textContent = state.narrationErrors.length ? `${state.narrationErrors.join(', ')}번째 줄 형식을 확인해 주세요 (예: 1.0–3.5 | 문장).` : '';
  };
  textarea.addEventListener('input', () => {
    state.narrationText = textarea.value;
    const parsed = parseNarrationText(textarea.value, analysisDuration());
    state.narration = parsed.lines;
    state.narrationErrors = parsed.errors;
    showErrors();
    renderTimeline();
    onSoundChanged();
  });
  showErrors();
  return h(
    'div',
    { class: 'an-box script' },
    h('h4', {}, '나레이션 대본 (여성 목소리)'),
    h('p', { class: 'note', style: { marginTop: '0' } }, '줄마다 “시작–끝 | 문장”(초). 숫자·영어는 읽는 대로 한글로 쓰면 더 자연스럽습니다.'),
    textarea,
    errors
  );
}

function renderMusicEditor() {
  const m = state.music || normalizeMusicSpec(null, analysisDuration(), state.options.concept);
  state.music = m;
  const update = (patch) => {
    state.music = { ...state.music, ...patch };
    renderTimeline();
    onSoundChanged();
  };
  const select = (id, options, value, onChange) => {
    const s = h('select', { class: 'input', id });
    options.forEach(([v, label]) => {
      const o = h('option', { value: v }, label);
      o.selected = String(v) === String(value);
      s.append(o);
    });
    s.addEventListener('change', () => onChange(s.value));
    return s;
  };
  const bpm = h('input', { class: 'input', id: 'musicBpm', type: 'number', min: '60', max: '150', step: '1' });
  bpm.value = String(m.bpm);
  bpm.addEventListener('change', () => {
    const v = Math.min(150, Math.max(60, Math.round(Number(bpm.value) || m.bpm)));
    bpm.value = String(v);
    update({ bpm: v });
  });
  const sfxNames = Object.fromEntries(SFX_TYPES.map((s) => [s.id, s.label]));
  return h(
    'div',
    { class: 'an-box' },
    h('h4', {}, '배경음악 · 효과음 설계'),
    h(
      'div',
      { class: 'music-grid' },
      h('label', {}, '스타일', select('musicStyle', MUSIC_STYLES.map((s) => [s.id, s.label]), m.style, (v) => update({ style: v }))),
      h('label', {}, '빠르기(BPM)', bpm),
      h('label', {}, '조성', select('musicKey', KEY_NAMES.map((k) => [k, k]), m.key, (v) => update({ key: v }))),
      h('label', {}, '분위기', select('musicMode', [['major', '밝게(장조)'], ['minor', '깊게(단조)']], m.mode, (v) => update({ mode: v })))
    ),
    h('div', { class: 'timeline', id: 'soundTimeline', 'aria-hidden': 'true' }),
    h('p', { class: 'note small' }, `효과음 ${m.sfx.length}개: ${m.sfx.map((s) => `${s.time.toFixed(1)}초 ${sfxNames[s.type] || s.type}`).join(' · ') || '없음'} · 끝맺음: ${m.ending === 'hit' ? '강하게' : '서서히'}`)
  );
}

/** 구간 세기(초록 막대 높이) · 효과음(빨간 표시) · 나레이션(진한 막대) 한눈에 보기 */
function renderTimeline() {
  const box = document.getElementById('soundTimeline');
  if (!box || !state.music) return;
  clear(box);
  const d = analysisDuration();
  const pct = (t) => `${Math.max(0, Math.min(100, (t / d) * 100))}%`;
  state.music.sections.forEach((s) =>
    box.append(h('span', { class: 'sec', style: { left: pct(s.start), width: pct(s.end - s.start), height: `${20 + s.energy * 16}%` }, title: `세기 ${s.energy}` }))
  );
  state.narration.forEach((l) => box.append(h('span', { class: 'vo', style: { left: pct(l.start), width: pct(l.end - l.start) } })));
  state.music.sfx.forEach((s) => box.append(h('span', { class: 'cue', style: { left: pct(s.time) } }, '▼')));
}

function renderHomepage() {
  const box = document.getElementById('hpBox');
  if (!box || !state.analysis) return;
  clear(box);
  const hp = state.analysis.homepage;
  box.append(h('h4', {}, hp.fetched ? '홈페이지에서 찾은 내용' : '홈페이지를 읽지 못했습니다'), h('p', {}, hp.notes || '—'));
  if (!state.homepage.length) return;

  const ok = state.homepage.filter((x) => x.status === 'ok').length;
  const fail = state.homepage.filter((x) => x.status === 'fail').length;
  const loading = homepageLoading();
  box.append(
    h(
      'p',
      { class: 'small', style: { marginTop: '8px' } },
      loading
        ? `홈페이지 이미지 ${state.homepage.length}개를 불러오는 중… (${ok + fail}/${state.homepage.length})`
        : `홈페이지 이미지 ${ok}개를 불러왔습니다${fail ? `, ${fail}개는 사이트가 막아 쓸 수 없습니다` : ''}. 체크한 이미지가 영상에 들어갑니다.`
    )
  );
  const grid = h('ul', { class: 'hp-grid' });
  state.homepage.forEach((item) => {
    if (item.status === 'fail') return;
    const id = `hp-${item.letter}`;
    const input = h('input', { type: 'checkbox', id, disabled: item.status !== 'ok' });
    input.checked = item.selected;
    input.addEventListener('change', () => {
      if (input.checked && totalSelected() >= MAX_IMAGES) {
        input.checked = false;
        toast(`이미지는 모두 합쳐 ${MAX_IMAGES}장까지 쓸 수 있어요.`, 'error');
        return;
      }
      item.selected = input.checked;
    });
    grid.append(
      h(
        'li',
        { class: 'hp-item' },
        h(
          'label',
          { for: id, title: item.url },
          input,
          h(
            'div',
            { class: `thumb${item.status === 'loading' ? ' loading' : ''}${item.asset?.hasAlpha ? ' alpha' : ''}` },
            item.asset ? h('img', { src: item.asset.thumbUrl, alt: `홈페이지 이미지 ${item.letter}` }) : null,
            h('span', { class: 'tag' }, item.letter)
          )
        )
      )
    );
  });
  box.append(grid);
}

function totalSelected() {
  return state.analyzedAssets.length + state.homepage.filter((x) => x.selected).length;
}

async function loadHomepageImages() {
  const token = state.hpToken;
  renderHomepage();
  updateButtons();
  await mapLimit(state.homepage, 4, async (item) => {
    try {
      const asset = await assetFromUrl(item.url, { label: `홈페이지 이미지 ${item.letter}` });
      if (token !== state.hpToken) return;
      item.asset = asset;
      item.status = 'ok';
      const picked = state.homepage.filter((x) => x.selected).length;
      item.selected = picked < HOMEPAGE_DEFAULT_PICK && totalSelected() < MAX_IMAGES;
    } catch {
      if (token !== state.hpToken) return;
      item.status = 'fail';
    }
    renderHomepage();
  });
  if (token !== state.hpToken) return;
  renderHomepage();
  updateButtons();
}

/* ------------------------------------------------------------------ */
/* 5. 생성 · 수정 · 자동 수정                                            */
/* ------------------------------------------------------------------ */

function buildImageList() {
  const infos = state.analysis?.images || [];
  const uploads = state.analyzedAssets.map((a, i) => {
    const info = infos.find((im) => im.index === i + 1);
    return {
      ...a,
      label: `이미지 ${i + 1}`,
      description: info?.description || a.name,
      role: info?.role || '',
      priority: info?.use_priority || 3,
      focus: { x: info?.focus_x ?? 0.5, y: info?.focus_y ?? 0.5 },
    };
  });
  const fromHomepage = state.homepage
    .filter((x) => x.status === 'ok' && x.selected)
    .map((x) => ({
      ...x.asset,
      label: `홈페이지 이미지 ${x.letter}`,
      description: '홈페이지에서 가져온 상품 이미지',
      role: 'product',
      priority: 2,
      focus: { x: 0.5, y: 0.5 },
    }));
  return [...uploads, ...fromHomepage].slice(0, MAX_IMAGES);
}

function renderGenStatus() {
  const g = state.gen;
  if (!g.started) return;
  const sec = Math.round((performance.now() - g.started) / 1000);
  const phaseText = {
    waiting: 'Claude에게 요청을 보냈습니다',
    thinking: '장면을 구상하는 중',
    writing: `코드를 쓰는 중 · ${g.lines}줄`,
    preview: '미리보기를 준비하는 중',
    sound: '소리를 마무리하는 중',
  }[g.phase] || '준비 중';
  const soundText = g.sound ? ` · 소리: ${g.sound}` : '';
  setStatus(el.generateStatus, `${g.label} — ${phaseText}… ${sec}초${soundText}`, 'busy');
  setStageBusy(true, `${g.label}\n${phaseText}…${g.sound ? `\n소리: ${g.sound}` : ''}`);
}

/* ---------- 소리 완성본 ---------- */

function soundInput(duration) {
  return {
    duration,
    music: {
      enabled: state.sound.music,
      spec: normalizeMusicSpec(state.music, duration, state.options.concept),
      volume: state.sound.musicVolume,
    },
    narration: {
      enabled: state.sound.narration,
      lines: normalizeNarration(state.narration, duration),
      voice: state.sound.voice,
      speed: state.sound.speed,
      lang: ttsLang(),
    },
  };
}

function soundPhaseText(p) {
  if (p.phase === 'narration') return `나레이션 ${p.index}/${p.total}`;
  if (p.phase === 'music') return '배경음악 합성';
  if (p.phase === 'mix') return '소리 합치는 중';
  return '준비 중';
}

/** 재료가 바뀌었을 때만 새로 만든다. 실패해도 영상은 계속 쓸 수 있게 null을 돌려준다. */
async function ensureSoundtrack(duration, signal) {
  const input = soundInput(duration);
  const key = soundKey(input);
  if (state.soundtrack?.key === key) return state.soundtrack;
  const wantsNarration = input.narration.enabled && input.narration.lines.length > 0;
  if (!input.music.enabled && !wantsNarration) {
    state.soundtrack = { key, buffer: null, warnings: [], narrationFailed: null };
    return state.soundtrack;
  }
  state.gen.sound = wantsNarration ? '나레이션 준비 중' : '배경음악 준비 중';
  renderGenStatus();
  try {
    const res = await buildSoundtrack({
      ...input,
      signal,
      onProgress: (p) => {
        state.gen.sound = soundPhaseText(p);
        renderGenStatus();
      },
    });
    if (wantsNarration && !res.narrationFailed) markTtsReady();
    state.soundtrack = { key, ...res };
  } catch (err) {
    if (signal?.aborted) throw err;
    state.soundtrack = { key: '', buffer: null, warnings: [`소리를 만들지 못했습니다: ${err?.message || err}`], narrationFailed: null };
  }
  return state.soundtrack;
}

function applySoundtrack(st) {
  sound.setBuffer(st?.buffer || null);
  const notes = [];
  if (st?.narrationFailed) {
    const network = /fetch|network|HTTP|받지 못했습니다/i.test(st.narrationFailed);
    notes.push(
      network
        ? '나레이션 음성 모델을 내려받지 못해 배경음악만 넣었습니다. 인터넷 연결을 확인하고 ‘소리만 다시 만들기’를 눌러 주세요.'
        : `나레이션을 만들지 못해 배경음악만 넣었습니다 (${st.narrationFailed}).`
    );
  }
  if (st?.warnings?.length) notes.push(...st.warnings);
  if (notes.length) {
    el.soundStatus.dataset.state = 'warn';
    el.soundStatus.textContent = notes.join(' ');
    toast(notes[0], 'error', 8000);
  } else {
    el.soundStatus.removeAttribute('data-state');
    const parts = [];
    if (st?.buffer && state.sound.narration && state.narration.length) parts.push(`나레이션(${findById(VOICES, state.sound.voice).label})`);
    if (st?.buffer && state.sound.music) parts.push(`배경음악(${findById(MUSIC_STYLES, state.music?.style).label})`);
    el.soundStatus.textContent = st?.buffer ? `소리: ${parts.join(' + ')}` : '소리 없음 (소리 설정에서 켤 수 있습니다)';
  }
  updateButtons();
}

async function runResound() {
  if (state.busy || !state.code) return;
  const ctrl = beginBusy('generate');
  const duration = state.genSettings?.duration ?? state.options.duration;
  stopPlayback();
  state.gen = { started: performance.now(), label: '소리를 다시 만드는 중', phase: 'sound', lines: 0, sound: '' };
  renderGenStatus();
  const ticker = setInterval(renderGenStatus, 1000);
  try {
    applySoundtrack(await ensureSoundtrack(duration, ctrl.signal));
    setStatus(el.generateStatus, '소리를 새로 만들었습니다. 미리보기로 들어 보세요.', 'ok');
    state.time = 0;
    startPlayback();
  } catch (err) {
    setStatus(el.generateStatus, err?.name === 'AbortError' ? '작업을 취소했습니다.' : describeError(err), 'error');
  } finally {
    clearInterval(ticker);
    state.gen.started = 0;
    setStageBusy(false);
    endBusy();
  }
}

function onGenProgress(p) {
  state.gen.phase = p.phase;
  if (p.phase === 'writing') {
    const lines = p.text.split('\n');
    state.gen.lines = lines.length;
    el.codeTail.hidden = false;
    el.codeTail.textContent = lines.slice(-14).join('\n');
  }
  renderGenStatus();
}

function hideRenderError() {
  el.renderError.hidden = true;
}

function showRenderError(err) {
  const parts = [`실행 오류: ${err.message}`];
  if (typeof err.t === 'number') parts.push(`(${err.t.toFixed(2)}초 지점)`);
  if (err.line) parts.push(`· 코드 ${err.line}번째 줄`);
  el.renderErrorText.textContent = parts.join(' ');
  el.renderError.hidden = false;
  updateButtons();
}

const toPlayerImage = (a) => ({ blob: a.blob, hasAlpha: a.hasAlpha, focus: a.focus, label: a.label, role: a.role, description: a.description });

async function loadPreview(settings) {
  const fonts = await loadFontBuffers();
  setStageSize(settings.sizeId);
  el.stageEmpty.hidden = true;
  state.time = 0;
  return player.load({
    code: state.code,
    W: settings.W,
    H: settings.H,
    duration: settings.duration,
    fps: FPS,
    palette: settings.palette,
    images: state.genImages.map(toPlayerImage),
    fonts,
  });
}

async function previewWithAutoFix(settings, signal) {
  for (let attempt = 0; ; attempt++) {
    state.gen.phase = 'preview';
    renderGenStatus();
    try {
      const info = await loadPreview(settings);
      state.genSettings = settings;
      state.lastError = null;
      el.seek.max = String(settings.duration);
      el.seek.value = '0';
      renderTime();
      renderPreviewMeta();
      el.previewNote.textContent =
        info.avgMs > 45
          ? '이 기기에서는 미리보기가 조금 끊길 수 있지만, MP4는 프레임마다 그려서 매끄럽게 만들어집니다.'
          : 'MP4(영상 H.264 + 소리 AAC)는 이 브라우저 안에서 바로 만들어집니다. 서버로 보내지 않습니다.';
      return;
    } catch (err) {
      if (!(err instanceof RenderError) || err.kind === 'closed' || attempt >= AUTO_FIX_LIMIT || signal.aborted) throw err;
      state.lastError = err;
      state.gen.label = `실행 오류를 고치는 중 (${attempt + 1}/${AUTO_FIX_LIMIT})`;
      state.gen.lines = 0;
      const result = await fixMotion({ apiKey: state.apiKey, model: state.model, history: state.history, error: err, signal, onProgress: onGenProgress });
      state.history = result.history;
      state.code = result.code;
    }
  }
}

async function runGenerate(kind, payload = {}) {
  if (state.busy) return;
  if (!state.apiKey) {
    setStatus(el.generateStatus, 'Claude API 키를 먼저 입력해 주세요.', 'error');
    el.apiKey.focus();
    return;
  }
  if (kind === 'revise' && !payload.instruction?.trim()) {
    toast('수정할 내용을 적어 주세요.', 'error');
    el.reviseInput.focus();
    return;
  }
  if (kind === 'generate' && state.narrationErrors.length) {
    toast('나레이션 대본에 형식이 틀린 줄이 있어 그 줄은 빼고 만듭니다.', 'error', 6000);
  }
  const ctrl = beginBusy('generate');
  hideRenderError();
  stopPlayback();
  const settings = currentSettings();
  const images = kind === 'generate' ? buildImageList() : state.genImages;
  state.gen = {
    started: performance.now(),
    label: { generate: '모션그래픽 만드는 중', revise: '수정 요청을 반영하는 중', fix: '오류를 고치는 중' }[kind],
    phase: 'waiting',
    lines: 0,
    sound: '',
  };
  renderGenStatus();
  const ticker = setInterval(renderGenStatus, 1000);
  // 소리는 Claude가 코드를 쓰는 동안 같이 만든다
  const soundJob = ensureSoundtrack(settings.duration, ctrl.signal);
  soundJob.catch(() => {});
  try {
    const common = { apiKey: state.apiKey, model: state.model, signal: ctrl.signal, onProgress: onGenProgress };
    let result;
    if (kind === 'generate') {
      const missing = state.homepage.filter((x) => !(x.status === 'ok' && x.selected)).map((x) => `홈페이지 이미지 ${x.letter}`);
      const plan = soundInput(settings.duration);
      result = await generateMotion({
        ...common,
        images,
        options: structuredClone(state.options),
        palette: settings.palette,
        analysis: state.analysis,
        brief: state.brief,
        missingHomepageLabels: missing,
        soundPlan: {
          narration: plan.narration.enabled ? plan.narration.lines : [],
          sfx: plan.music.enabled ? plan.music.spec.sfx : [],
          bpm: plan.music.enabled ? plan.music.spec.bpm : null,
        },
      });
    } else if (kind === 'revise') {
      result = await reviseMotion({ ...common, history: state.history, instruction: payload.instruction, options: structuredClone(state.options), palette: settings.palette });
    } else {
      result = await fixMotion({ ...common, history: state.history, error: payload.error });
    }
    state.history = result.history;
    state.code = result.code;
    state.genImages = images;
    await previewWithAutoFix(settings, ctrl.signal);
    state.gen.phase = 'sound';
    renderGenStatus();
    applySoundtrack(await soundJob);
    if (kind === 'revise') el.reviseInput.value = '';
    const sec = Math.round((performance.now() - state.gen.started) / 1000);
    setStatus(el.generateStatus, `완성했습니다 (${sec}초). 미리보기를 확인하고 MP4로 내려받으세요.`, 'ok');
    el.reviseBox.hidden = false;
    startPlayback();
    if (window.matchMedia('(max-width: 1080px)').matches) el.previewPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    if (err instanceof RenderError) {
      state.lastError = err;
      showRenderError(err);
      setStatus(el.generateStatus, '자동 수정 뒤에도 실행 오류가 남았습니다. 아래 버튼으로 다시 고치거나 새로 만들어 보세요.', 'error');
    } else if (err?.name === 'AbortError') {
      setStatus(el.generateStatus, '작업을 취소했습니다.', 'error');
    } else {
      setStatus(el.generateStatus, describeError(err), 'error');
    }
    if (state.history) el.reviseBox.hidden = false;
  } finally {
    clearInterval(ticker);
    state.gen.started = 0;
    el.codeTail.hidden = true;
    setStageBusy(false);
    el.stageEmpty.hidden = player.ready || !!player.iframe;
    endBusy();
  }
}

/* ------------------------------------------------------------------ */
/* 미리보기 · 다운로드                                                   */
/* ------------------------------------------------------------------ */

function startPlayback() {
  const d = state.genSettings?.duration ?? 0;
  const from = state.time >= d - 0.05 ? 0 : state.time;
  player.play();
  sound.play(from);
}

function stopPlayback() {
  player.pause();
  sound.stop();
}

el.playBtn.addEventListener('click', () => (state.playing ? stopPlayback() : startPlayback()));
el.seek.addEventListener('input', () => {
  state.seeking = true;
  state.time = Number(el.seek.value);
  player.seek(state.time);
  if (state.playing) sound.play(state.time);
  renderTime();
});
el.muteBtn.addEventListener('click', () => {
  const muted = el.muteBtn.getAttribute('aria-pressed') !== 'true';
  sound.setMuted(muted);
  el.muteBtn.setAttribute('aria-pressed', String(muted));
  el.muteBtn.setAttribute('aria-label', muted ? '소리 켜기' : '소리 끄기');
});
el.seek.addEventListener('change', () => {
  state.seeking = false;
});

function setExport(p, text) {
  el.exportBar.style.width = `${Math.round(p * 100)}%`;
  el.exportText.textContent = `${Math.round(p * 100)}% · ${text}`;
}

async function runExportMp4() {
  if (state.busy || !player.ready || !state.genSettings) return;
  const ctrl = beginBusy('export');
  const s = state.genSettings;
  stopPlayback();
  el.exportBox.hidden = false;
  setExport(0, '준비 중…');
  setStageBusy(true, '영상 파일을 만드는 중…');
  try {
    const { blob, ext, codec, audio } = await exportVideo(player, {
      W: s.W,
      H: s.H,
      duration: s.duration,
      fps: FPS,
      audio: state.soundtrack?.buffer || null,
      signal: ctrl.signal,
      onProgress: (p, info) => {
        setExport(p, info);
        el.stageBusyText.textContent = `영상 파일을 만드는 중… ${Math.round(p * 100)}%`;
      },
    });
    downloadBlob(blob, `${baseName()}.${ext}`);
    toast(`${ext.toUpperCase()} 저장 완료 · ${codec}${audio ? ` + ${audio}` : ' (소리 없음)'} · ${formatBytes(blob.size)}`);
  } catch (err) {
    if (err instanceof ExportCancelled) toast('영상 만들기를 취소했습니다.');
    else if (err instanceof RenderError) {
      state.lastError = err;
      showRenderError(err);
      toast('영상을 만드는 중 실행 오류가 났습니다.', 'error');
    } else toast(`영상 만들기 실패: ${err?.message || err}`, 'error', 7000);
  } finally {
    el.exportBox.hidden = true;
    setStageBusy(false);
    endBusy();
    if (player.ready) player.seek(state.time);
  }
}

async function runExportHtml() {
  if (state.busy || !state.code || !state.genSettings) return;
  const s = state.genSettings;
  try {
    const images = await Promise.all(
      state.genImages.map(async (a) => ({ ...toPlayerImage(a), blob: undefined, src: await blobToDataUrl(a.blob) }))
    );
    let audio = null;
    if (state.soundtrack?.buffer) {
      const file = await audioFile(state.soundtrack.buffer);
      audio = { src: await blobToDataUrl(file.blob) };
    }
    const html = buildStandaloneDocument({
      code: state.code,
      title: `${state.analysis?.product_name || 'Make Shorts'} 모션그래픽`,
      config: { W: s.W, H: s.H, duration: s.duration, fps: FPS, palette: s.palette, images, fonts: fontUrls(), loop: true, audio },
    });
    downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `${baseName()}.html`);
    toast('HTML 파일을 저장했습니다. 브라우저로 열면 재생됩니다.');
  } catch (err) {
    toast(`HTML 저장 실패: ${err?.message || err}`, 'error');
  }
}

function runExportAudio() {
  const buffer = state.soundtrack?.buffer;
  if (state.busy || !buffer) return;
  downloadBlob(wavBlob(buffer), `${baseName()}_sound.wav`);
}

async function runExportPng() {
  if (state.busy || !player.ready) return;
  try {
    const blob = await player.snapshot(state.time);
    downloadBlob(blob, `${baseName()}_${state.time.toFixed(1)}s.png`);
  } catch (err) {
    toast(`PNG 저장 실패: ${err?.message || err}`, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* 연결                                                                 */
/* ------------------------------------------------------------------ */

el.analyzeBtn.addEventListener('click', runAnalysis);
el.analyzeCancel.addEventListener('click', () => state.abort?.abort());
el.generateBtn.addEventListener('click', () => runGenerate('generate'));
el.regenerateBtn.addEventListener('click', () => runGenerate('generate'));
el.generateCancel.addEventListener('click', () => state.abort?.abort());
el.reviseBtn.addEventListener('click', () => runGenerate('revise', { instruction: el.reviseInput.value }));
el.fixBtn.addEventListener('click', () => state.lastError && runGenerate('fix', { error: state.lastError }));
el.dlMp4.addEventListener('click', runExportMp4);
el.dlHtml.addEventListener('click', runExportHtml);
el.dlPng.addEventListener('click', runExportPng);
el.dlAudio.addEventListener('click', runExportAudio);
el.resoundBtn.addEventListener('click', runResound);
el.exportCancel.addEventListener('click', () => state.abort?.abort());

window.addEventListener('beforeunload', (e) => {
  if (state.busy || state.code) {
    e.preventDefault();
    e.returnValue = '';
  }
});

el.modelBadge.textContent = state.model.display_name;
buildOptions();
buildSoundOptions();
updateKeyPill();
setStageSize(state.options.size);
renderPreviewMeta();
renderTime();
updateButtons();
loadFontBuffers(); // 글꼴을 미리 받아 둔다
