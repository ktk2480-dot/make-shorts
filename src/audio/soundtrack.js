// 소리 완성본: 나레이션(음성 합성) + 배경음악·효과음(합성) → 음악 자동 줄이기(더킹) → 하나의 스테레오 AudioBuffer
import { composeMusic } from './music.js';
import { renderMusic, SAMPLE_RATE } from './synth.js';
import { synthesize } from './tts.js';
import { slotsFor, speedToFit, placeClips } from './narration.js';

const DUCK_LEVEL = 0.3; // 나레이션 중 음악 크기 (약 -10dB)
const VOICE_RMS = 0.15; // 목소리 기준 크기 (말하는 부분만 잰 RMS)
const MUSIC_RMS = 0.13; // 음악 기준 크기 (음량 100%일 때)
const MAX_PEAK = 0.95;

/** 소리 크기(RMS)와 최대값. gate 보다 작은 값(쉬는 구간)은 크기 계산에서 뺀다. */
export function levelOf(channels, gate = 0) {
  let sum = 0;
  let n = 0;
  let peak = 0;
  for (const data of channels) {
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
      if (a >= gate) {
        sum += data[i] * data[i];
        n++;
      }
    }
  }
  return { rms: n ? Math.sqrt(sum / n) : 0, peak };
}

/** 기준 크기로 맞추는 배율 (최대값이 MAX_PEAK를 넘지 않게). */
export function gainToTarget({ rms, peak }, target) {
  if (!(rms > 1e-5)) return 1;
  return Math.min(target / rms, peak > 0 ? MAX_PEAK / peak : 1, 12);
}

/** 소리 재료가 같으면 다시 만들지 않도록 비교용 키를 만든다. */
export function soundKey(input) {
  return JSON.stringify({
    d: input.duration,
    m: input.music.enabled ? { s: input.music.spec, v: input.music.volume } : null,
    n: input.narration.enabled ? { l: input.narration.lines, v: input.narration.voice, s: input.narration.speed, g: input.narration.lang } : null,
  });
}

/**
 * 나레이션 줄마다 음성을 만들고, 자리보다 길면 조금 빠르게 다시 만든다.
 * @returns {Promise<{clips: Array<{start:number, samples:Float32Array, sampleRate:number}>, warnings:string[]}>}
 */
async function buildNarration({ lines, voice, speed, lang, duration, onProgress, signal }) {
  const slots = slotsFor(lines, duration);
  const made = [];
  for (let i = 0; i < lines.length; i++) {
    if (signal?.aborted) throw new DOMException('취소', 'AbortError');
    onProgress?.({ phase: 'narration', index: i + 1, total: lines.length });
    let res = await synthesize({ text: lines[i].text, lang, voice, speed });
    const faster = speedToFit(res.samples.length / res.sampleRate, slots[i], speed);
    if (faster) res = await synthesize({ text: lines[i].text, lang, voice, speed: faster });
    made.push({ start: lines[i].start, ...res });
  }
  const { placements, warnings } = placeClips(
    made.map((m) => ({ start: m.start, seconds: m.samples.length / m.sampleRate })),
    duration
  );
  const clips = made
    .map((m, i) => ({ start: placements[i].start, samples: m.samples.subarray(0, Math.floor(placements[i].seconds * m.sampleRate)), sampleRate: m.sampleRate }))
    .filter((c) => c.samples.length > 0);
  return { clips, warnings };
}

/**
 * @param {{duration:number,
 *   music:{enabled:boolean, spec:object, volume:number},
 *   narration:{enabled:boolean, lines:Array, voice:string, speed:number, lang:string},
 *   onProgress?:(p:object)=>void, signal?:AbortSignal}} input
 * @returns {Promise<{buffer: AudioBuffer|null, warnings: string[], narrationFailed: string|null}>}
 */
export async function buildSoundtrack(input) {
  const { duration, music, narration, onProgress, signal } = input;
  const warnings = [];
  let narrationFailed = null;
  let clips = [];

  if (narration.enabled && narration.lines.length) {
    try {
      const res = await buildNarration({ ...narration, duration, onProgress, signal });
      clips = res.clips;
      warnings.push(...res.warnings);
    } catch (err) {
      if (signal?.aborted) throw err;
      narrationFailed = String(err?.message || err);
    }
  }

  let musicBuffer = null;
  if (music.enabled) {
    onProgress?.({ phase: 'music' });
    musicBuffer = await renderMusic(composeMusic(music.spec, duration), duration);
  }
  if (!musicBuffer && !clips.length) return { buffer: null, warnings, narrationFailed };

  onProgress?.({ phase: 'mix' });
  const length = Math.ceil(duration * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(2, length, SAMPLE_RATE);

  // 마무리: 부드러운 압축 → 피크 제한
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -16;
  glue.knee.value = 8;
  glue.ratio.value = 3;
  glue.attack.value = 0.01;
  glue.release.value = 0.25;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -2;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.1;
  glue.connect(limiter).connect(ctx.destination);

  if (musicBuffer) {
    const src = ctx.createBufferSource();
    src.buffer = musicBuffer;
    const duck = ctx.createGain();
    const vol = ctx.createGain();
    const musicLevel = levelOf([musicBuffer.getChannelData(0), musicBuffer.getChannelData(1)]);
    vol.gain.value = Math.max(0, Math.min(1, music.volume)) * gainToTarget(musicLevel, MUSIC_RMS);
    // 나레이션이 나오는 동안 음악을 줄인다
    duck.gain.setValueAtTime(1, 0);
    clips.forEach((c) => {
      const s = c.start;
      const e = c.start + c.samples.length / c.sampleRate;
      duck.gain.setValueAtTime(1, Math.max(0, s - 0.25));
      duck.gain.linearRampToValueAtTime(DUCK_LEVEL, Math.max(0, s - 0.05));
      duck.gain.setValueAtTime(DUCK_LEVEL, e + 0.1);
      duck.gain.linearRampToValueAtTime(1, e + 0.45);
    });
    src.connect(duck).connect(vol).connect(glue);
    src.start(0);
  }

  clips.forEach((c) => {
    const buf = ctx.createBuffer(1, c.samples.length, c.sampleRate);
    buf.copyToChannel(c.samples, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = gainToTarget(levelOf([c.samples], 0.01), VOICE_RMS);
    // 목소리를 또렷하게: 저역 정리 + 약간의 존재감
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 90;
    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 3200;
    presence.gain.value = 2.5;
    presence.Q.value = 0.9;
    src.connect(hp).connect(presence).connect(g).connect(glue);
    src.start(c.start);
  });

  const out = await ctx.startRendering();
  normalize(out, 0.89);
  return { buffer: out, warnings, narrationFailed };
}

/** 최대 음량을 맞춘다 (-1 dBFS 근처). */
export function normalize(buffer, target) {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak < 1e-4) return;
  const k = target / peak;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] *= k;
  }
}
