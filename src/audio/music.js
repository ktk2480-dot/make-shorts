// 배경음악 설계 정리와 곡 구성(음표·드럼·효과음 이벤트 목록). Web Audio 없이 계산만 한다.
import { MUSIC_STYLES, KEY_NAMES, SFX_TYPES, CONCEPT_MUSIC } from '../config.js';

const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
const MINOR_STYLES = new Set(['luxury_ambient', 'tech_synthwave', 'cinematic']);
const FADE_STYLES = new Set(['luxury_ambient', 'acoustic_warm', 'minimal_modern']);
const RISER_STYLES = new Set(['sporty_edm', 'sale_hype', 'upbeat_pop', 'tech_synthwave', 'cinematic']);
const SFX_IDS = new Set(SFX_TYPES.map((s) => s.id));

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Claude의 음악 설계를 정리한다(빠진 값은 컨셉에 맞는 기본값).
 * @returns {{style:string,bpm:number,key:string,mode:'major'|'minor',progression:number[],
 *   sections:Array<{start:number,end:number,energy:number}>, sfx:Array<{time:number,type:string}>, ending:'hit'|'fade'}}
 */
export function normalizeMusicSpec(raw, duration, conceptId = 'custom') {
  const d = Math.max(1, Number(duration) || 15);
  const r = raw && typeof raw === 'object' ? raw : {};
  const style =
    MUSIC_STYLES.find((s) => s.id === r.style) ||
    MUSIC_STYLES.find((s) => s.id === CONCEPT_MUSIC[conceptId]) ||
    MUSIC_STYLES.find((s) => s.id === 'upbeat_pop');
  const mid = Math.round((style.bpm[0] + style.bpm[1]) / 2);
  const bpm = Number.isFinite(Number(r.bpm)) ? clamp(Math.round(Number(r.bpm)), 60, 150) : mid;
  const key = KEY_NAMES.includes(r.key) ? r.key : 'C';
  const mode = r.mode === 'minor' || r.mode === 'major' ? r.mode : MINOR_STYLES.has(style.id) ? 'minor' : 'major';
  let progression = (Array.isArray(r.progression) ? r.progression : [])
    .map((n) => Math.round(Number(n)))
    .filter((n) => n >= 1 && n <= 7)
    .slice(0, 8);
  if (progression.length < 2) progression = mode === 'minor' ? [1, 6, 3, 7] : [1, 5, 6, 4];

  // 구간: 시간 순 정렬 → 빈틈 없이 0..d 를 덮게
  const secs = (Array.isArray(r.sections) ? r.sections : [])
    .map((s) => ({ start: Number(s?.start), end: Number(s?.end), energy: clamp(Math.round(Number(s?.energy) || 3), 1, 5) }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .sort((a, b) => a.start - b.start);
  let sections = [];
  if (secs.length) {
    secs.forEach((s, i) => {
      const start = i === 0 ? 0 : clamp(s.start, 0, d);
      const end = i === secs.length - 1 ? d : clamp(secs[i + 1].start, 0, d);
      if (end - start > 0.05) sections.push({ start, end, energy: s.energy });
    });
  }
  if (!sections.length) {
    sections = [
      { start: 0, end: d * 0.25, energy: 2 },
      { start: d * 0.25, end: d * 0.8, energy: 4 },
      { start: d * 0.8, end: d, energy: 3 },
    ];
  }

  const sfx = [];
  (Array.isArray(r.sfx) ? r.sfx : [])
    .map((s) => ({ time: Number(s?.time), type: String(s?.type || '') }))
    .filter((s) => Number.isFinite(s.time) && s.time >= 0 && s.time <= d && SFX_IDS.has(s.type))
    .sort((a, b) => a.time - b.time)
    .forEach((s) => {
      if (!sfx.some((x) => Math.abs(x.time - s.time) < 0.2 && x.type === s.type)) sfx.push(s);
    });

  const ending = r.ending === 'hit' || r.ending === 'fade' ? r.ending : FADE_STYLES.has(style.id) ? 'fade' : 'hit';
  return { style: style.id, bpm, key, mode, progression, sections, sfx: sfx.slice(0, 16), ending };
}

/** 장면 전환 시점에 맞춘 기본 효과음 (Claude 설계가 없을 때). */
export function defaultSfx(duration) {
  const out = [];
  for (let t = 3.5; t < duration - 3; t += 4) out.push({ time: Math.round(t * 10) / 10, type: 'whoosh' });
  out.push({ time: Math.max(0, duration - 3.2), type: 'impact' });
  return out;
}

function energyAt(sections, t) {
  const s = sections.find((x) => t >= x.start && t < x.end) || sections[sections.length - 1];
  return s ? s.energy : 3;
}

function chordFor(spec, degree) {
  const scale = SCALES[spec.mode];
  const rootPc = KEY_NAMES.indexOf(spec.key);
  const base = 48 + rootPc - (rootPc > 6 ? 12 : 0); // 근음을 C3 근처로
  const notes = [0, 2, 4].map((k) => {
    const idx = degree - 1 + k;
    return base + scale[idx % 7] + 12 * Math.floor(idx / 7);
  });
  // 너무 높으면 한 옥타브 내린다 (자연스러운 성부)
  while (Math.max(...notes) > 67) for (let i = 0; i < notes.length; i++) notes[i] -= 12;
  while (Math.min(...notes) < 50) for (let i = 0; i < notes.length; i++) notes[i] += 12;
  const bass = base - 12 + scale[(degree - 1) % 7];
  return { notes, bass: bass > 47 ? bass - 12 : bass };
}

/* ---------- 스타일별 한 마디 구성 ---------- */

const arp = (chord, pattern, octave = 12) => pattern.map((p) => chord[p % 3] + octave * Math.floor(p / 3));

const STYLES = {
  luxury_ambient(ev, c) {
    const { t, bar, beat, chord, bass, E } = c;
    ev.push({ type: 'pad', t, dur: bar + 0.6, midi: chord, vel: 0.55 + 0.06 * E, tone: 'warm' });
    ev.push({ type: 'keys', t, dur: bar * 0.9, midi: chord, vel: 0.28 });
    if (E >= 2) ev.push({ type: 'bass', t, dur: bar, midi: bass, vel: 0.45, tone: 'sub' });
    if (E >= 2) arp(chord, [0, 1, 2, 4], 12).forEach((m, i) => ev.push({ type: 'bell', t: t + i * beat, dur: beat * 2, midi: m + 12, vel: 0.22 + 0.04 * E }));
    if (E >= 3) for (let i = 0; i < 8; i++) ev.push({ type: 'shaker', t: t + (i * beat) / 2, vel: i % 2 ? 0.12 : 0.2 });
    if (E >= 4) [0, 2].forEach((b) => ev.push({ type: 'kick', t: t + b * beat, vel: 0.45 }));
  },
  minimal_modern(ev, c) {
    const { t, beat, chord, bass, E } = c;
    ev.push({ type: 'keys', t, dur: beat * 1.6, midi: chord, vel: 0.4 });
    ev.push({ type: 'keys', t: t + beat * 2.5, dur: beat * 1.4, midi: chord, vel: 0.32 });
    if (E >= 2) [0, 2].forEach((b) => ev.push({ type: 'bass', t: t + b * beat, dur: beat * 1.7, midi: bass, vel: 0.5, tone: 'sub' }));
    if (E >= 2) for (let i = 0; i < 8; i++) ev.push({ type: 'hat', t: t + (i * beat) / 2, vel: i % 2 ? 0.16 : 0.09 });
    if (E >= 3) {
      [0, 2].forEach((b) => ev.push({ type: 'kick', t: t + b * beat, vel: 0.7 }));
      [1, 3].forEach((b) => ev.push({ type: 'snare', t: t + b * beat, vel: 0.35, tone: 'rim' }));
    }
    if (E >= 4) arp(chord, [0, 1, 2, 1, 3, 2, 1, 2], 12).forEach((m, i) => ev.push({ type: 'pluck', t: t + (i * beat) / 2, dur: beat / 2, midi: m, vel: 0.26 }));
    if (E >= 5) ev.push({ type: 'pad', t, dur: c.bar, midi: chord, vel: 0.3, tone: 'warm' });
  },
  upbeat_pop(ev, c) {
    const { t, bar, beat, chord, bass, E } = c;
    ev.push({ type: 'pad', t, dur: bar, midi: chord, vel: 0.35, tone: 'bright' });
    if (E >= 2) {
      const sixteenth = E >= 4;
      const pat = sixteenth ? [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3] : [0, 1, 2, 3, 2, 1, 2, 3];
      const step = sixteenth ? beat / 4 : beat / 2;
      arp(chord, pat, 12).forEach((m, i) => ev.push({ type: 'pluck', t: t + i * step, dur: step, midi: m, vel: 0.28 }));
      for (let i = 0; i < 8; i++) ev.push({ type: 'bass', t: t + (i * beat) / 2, dur: beat / 2.2, midi: bass + (i % 2 ? 12 : 0), vel: 0.5, tone: 'saw' });
      [0.5, 1.5, 2.5, 3.5].forEach((b) => ev.push({ type: 'hat', t: t + b * beat, vel: 0.2, open: E >= 4 }));
    }
    if (E >= 3) {
      for (let b = 0; b < 4; b++) ev.push({ type: 'kick', t: t + b * beat, vel: 0.85 });
      [1, 3].forEach((b) => ev.push({ type: 'clap', t: t + b * beat, vel: 0.5 }));
    }
    if (E >= 5) ev.push({ type: 'bell', t, dur: beat * 2, midi: chord[2] + 24, vel: 0.25 });
  },
  acoustic_warm(ev, c) {
    const { t, bar, beat, chord, bass, E } = c;
    arp(chord, [0, 1, 2, 3, 2, 1, 2, 4], 12).forEach((m, i) =>
      ev.push({ type: 'pluck', t: t + (i * beat) / 2, dur: beat, midi: m - 12, vel: 0.34, tone: 'guitar' })
    );
    if (E >= 2) {
      ev.push({ type: 'pad', t, dur: bar, midi: chord, vel: 0.25, tone: 'warm' });
      [0, 2].forEach((b) => ev.push({ type: 'bass', t: t + b * beat, dur: beat * 1.8, midi: bass, vel: 0.45, tone: 'sub' }));
      for (let i = 0; i < 16; i++) ev.push({ type: 'shaker', t: t + (i * beat) / 4, vel: i % 2 ? 0.08 : 0.15 });
    }
    if (E >= 3) {
      [0, 2].forEach((b) => ev.push({ type: 'kick', t: t + b * beat, vel: 0.55 }));
      [1, 3].forEach((b) => ev.push({ type: 'snare', t: t + b * beat, vel: 0.3, tone: 'brush' }));
    }
    if (E >= 4) ev.push({ type: 'keys', t: t + beat * 1.5, dur: beat * 2, midi: chord, vel: 0.25 });
  },
  sporty_edm(ev, c) {
    const { t, bar, beat, chord, bass, E } = c;
    ev.push({ type: 'pad', t, dur: bar, midi: chord, vel: 0.32, tone: 'supersaw' });
    if (E >= 2) [0.5, 1.5, 2.5, 3.5].forEach((b) => ev.push({ type: 'bass', t: t + b * beat, dur: beat / 2.2, midi: bass, vel: 0.6, tone: 'saw' }));
    if (E >= 3) {
      for (let b = 0; b < 4; b++) {
        ev.push({ type: 'kick', t: t + b * beat, vel: 0.95 });
        ev.push({ type: 'duck', t: t + b * beat, dur: beat });
      }
      [1, 3].forEach((b) => ev.push({ type: 'clap', t: t + b * beat, vel: 0.55 }));
      for (let i = 0; i < 16; i++) ev.push({ type: 'hat', t: t + (i * beat) / 4, vel: i % 4 === 2 ? 0.2 : 0.08 });
    }
    if (E >= 4) [0.5, 1.5, 2.5, 3.5].forEach((b) => ev.push({ type: 'stab', t: t + b * beat, dur: beat / 3, midi: chord.map((m) => m + 12), vel: 0.35 }));
    if (E >= 5) arp(chord, [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 4, 3], 12).forEach((m, i) => ev.push({ type: 'lead', t: t + (i * beat) / 4, dur: beat / 4, midi: m + 12, vel: 0.2 }));
  },
  sale_hype(ev, c) {
    const { t, bar, beat, chord, bass, E } = c;
    ev.push({ type: 'pad', t, dur: bar, midi: chord, vel: 0.3, tone: 'bright' });
    if (E >= 2) [0, 0.75, 1.5, 2.5, 3, 3.5].forEach((b) => ev.push({ type: 'bass', t: t + b * beat, dur: beat / 3, midi: bass, vel: 0.6, tone: 'saw' }));
    if (E >= 3) {
      for (let b = 0; b < 4; b++) {
        ev.push({ type: 'kick', t: t + b * beat, vel: 0.95 });
        ev.push({ type: 'duck', t: t + b * beat, dur: beat });
      }
      [1, 3].forEach((b) => {
        ev.push({ type: 'clap', t: t + b * beat, vel: 0.6 });
        ev.push({ type: 'snare', t: t + b * beat, vel: 0.3 });
      });
      [0.5, 1.5, 2.5, 3.5].forEach((b) => ev.push({ type: 'hat', t: t + b * beat, vel: 0.22, open: true }));
    }
    if (E >= 2) [0, 1.5, 3].forEach((b) => ev.push({ type: 'stab', t: t + b * beat, dur: beat / 3, midi: chord.map((m) => m + 12), vel: 0.38 }));
    if (E >= 4) ev.push({ type: 'bell', t, dur: beat, midi: chord[2] + 24, vel: 0.3 });
  },
  cute_bouncy(ev, c) {
    const { t, bar, beat, chord, bass, E } = c;
    arp(chord, [0, 2, 1, 2, 0, 2, 1, 3], 12).forEach((m, i) => ev.push({ type: 'marimba', t: t + (i * beat) / 2, dur: beat / 2, midi: m + 12, vel: 0.38 }));
    if (E >= 2) {
      for (let b = 0; b < 4; b++) ev.push({ type: 'bass', t: t + b * beat, dur: beat * 0.35, midi: bass + (b % 2 ? 7 : 0), vel: 0.5, tone: 'pluck' });
      for (let i = 0; i < 8; i++) ev.push({ type: 'shaker', t: t + (i * beat) / 2, vel: i % 2 ? 0.1 : 0.16 });
    }
    if (E >= 3) {
      [0, 2].forEach((b) => ev.push({ type: 'kick', t: t + b * beat, vel: 0.7 }));
      [1, 3].forEach((b) => ev.push({ type: 'clap', t: t + b * beat, vel: 0.42 }));
    }
    if (E >= 4) ev.push({ type: 'bell', t, dur: beat * 1.5, midi: chord[2] + 24, vel: 0.26 });
    if (E >= 5) ev.push({ type: 'pad', t, dur: bar, midi: chord, vel: 0.25, tone: 'bright' });
  },
  tech_synthwave(ev, c) {
    const { t, bar, beat, chord, bass, E } = c;
    ev.push({ type: 'pad', t, dur: bar, midi: chord, vel: 0.4, tone: 'dark' });
    if (E >= 2) {
      for (let i = 0; i < 8; i++) ev.push({ type: 'bass', t: t + (i * beat) / 2, dur: beat / 2.4, midi: bass + (i % 2 ? 12 : 0), vel: 0.52, tone: 'saw' });
      for (let i = 0; i < 8; i++) ev.push({ type: 'hat', t: t + (i * beat) / 2, vel: i % 2 ? 0.16 : 0.08 });
    }
    if (E >= 3) {
      for (let b = 0; b < 4; b++) ev.push({ type: 'kick', t: t + b * beat, vel: 0.85 });
      [1, 3].forEach((b) => ev.push({ type: 'snare', t: t + b * beat, vel: 0.5, tone: 'big' }));
    }
    if (E >= 4) arp(chord, [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 3, 4, 5], 12).forEach((m, i) => ev.push({ type: 'lead', t: t + (i * beat) / 4, dur: beat / 4, midi: m + 12, vel: 0.18 }));
  },
  cinematic(ev, c) {
    const { t, bar, beat, chord, bass, E } = c;
    ev.push({ type: 'pad', t, dur: bar + 0.5, midi: chord, vel: 0.5 + 0.05 * E, tone: 'strings' });
    if (E >= 2) {
      arp(chord, [0, 1, 2, 1, 0, 1, 2, 1], 12).forEach((m, i) => ev.push({ type: 'keys', t: t + (i * beat) / 2, dur: beat / 2, midi: [m], vel: 0.26 }));
      ev.push({ type: 'bass', t, dur: bar, midi: bass, vel: 0.5, tone: 'sub' });
    }
    if (E >= 3) [0, 2, 2.5].forEach((b) => ev.push({ type: 'tom', t: t + b * beat, vel: b === 0 ? 0.8 : 0.55 }));
    if (E >= 4 && c.b % 2 === 0) ev.push({ type: 'crash', t, vel: 0.35 });
  },
};

/**
 * 곡 구성: 마디별 이벤트 목록을 만든다.
 * @returns {{events:Array<object>, beat:number, bar:number, endHit:number|null, fade:boolean}}
 */
export function composeMusic(spec, duration, seed = 7) {
  const d = Math.max(1, duration);
  const rand = mulberry32(seed);
  const beat = 60 / spec.bpm;
  const bar = beat * 4;
  const gen = STYLES[spec.style] || STYLES.upbeat_pop;
  const endHit = spec.ending === 'hit' ? Math.max(bar, d - Math.min(1.8, bar * 0.75)) : null;
  const stopAt = endHit ?? d;
  const events = [];

  for (let b = 0; b * bar < stopAt; b++) {
    const t = b * bar;
    const degree = spec.progression[b % spec.progression.length];
    const { notes, bass } = chordFor(spec, degree);
    gen(events, { t, bar, beat, chord: notes, bass, E: energyAt(spec.sections, t + 0.01), b, rand });
  }

  // 구간이 크게 올라가는 곳: 크래시 + (어울리는 스타일이면) 상승음
  for (let i = 1; i < spec.sections.length; i++) {
    const s = spec.sections[i];
    const jump = s.energy - spec.sections[i - 1].energy;
    if (jump >= 2 && s.start < stopAt) {
      events.push({ type: 'crash', t: s.start, vel: 0.4 });
      if (RISER_STYLES.has(spec.style) && !spec.sfx.some((x) => x.type === 'riser' && Math.abs(x.time - s.start) < 1)) {
        events.push({ type: 'sfx', kind: 'riser', t: s.start, vel: 0.55 });
      }
    }
  }

  spec.sfx.forEach((s) => events.push({ type: 'sfx', kind: s.type, t: s.time, vel: 0.85 }));

  // 사람이 친 듯한 아주 작은 흔들림 (드럼·효과음 제외)
  const humanize = new Set(['pluck', 'keys', 'bell', 'marimba', 'lead', 'stab']);
  const out = events
    .filter((e) => e.type === 'sfx' || e.type === 'crash' || e.t < stopAt - 0.01)
    .map((e) => (humanize.has(e.type) ? { ...e, t: Math.max(0, e.t + (rand() - 0.5) * 0.012), vel: e.vel * (0.92 + rand() * 0.16) } : e));

  if (endHit != null) {
    const { notes, bass } = chordFor(spec, 1);
    out.push({ type: 'sfx', kind: 'impact', t: endHit, vel: 1 });
    out.push({ type: 'pad', t: endHit, dur: d - endHit, midi: notes, vel: 0.6, tone: 'warm' });
    out.push({ type: 'bass', t: endHit, dur: d - endHit, midi: bass, vel: 0.55, tone: 'sub' });
  }
  out.sort((a, b) => a.t - b.t);
  return { events: out, beat, bar, endHit, fade: spec.ending === 'fade' };
}
