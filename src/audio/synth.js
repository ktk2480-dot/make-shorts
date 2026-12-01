// 곡 구성 이벤트 → 실제 소리 (OfflineAudioContext에서 합성)
import { mulberry32 } from './music.js';

export const SAMPLE_RATE = 48000;

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

function makeNoise(ctx, seconds, seed) {
  const rand = mulberry32(seed);
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) data[i] = rand() * 2 - 1;
  }
  return buf;
}

/** 지수 감쇠 잔향 (스테레오) */
function makeImpulse(ctx, seconds, decay, seed) {
  const rand = mulberry32(seed);
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const p = i / len;
      data[i] = (rand() * 2 - 1) * Math.pow(1 - p, decay) * (i < 40 ? i / 40 : 1);
    }
  }
  return buf;
}

/** 목표값으로 부드럽게 (0이 될 수 없는 지수 감쇠 대신 setTargetAtTime) */
function adsr(param, t, { a = 0.005, d = 0.1, s = 0.5, r = 0.2, peak = 1, dur = 0.3 }) {
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(peak, t + a);
  param.setTargetAtTime(peak * s, t + a, Math.max(0.001, d / 3));
  const end = Math.max(t + a + 0.001, t + dur);
  param.setTargetAtTime(0, end, Math.max(0.001, r / 4));
  return end + r * 1.5;
}

class Rig {
  constructor(ctx, seed) {
    this.ctx = ctx;
    this.rand = mulberry32(seed);
    this.noise = makeNoise(ctx, 2, seed + 1);
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    // 사이드체인(킥에 맞춰 음악을 잠깐 줄이기)용 버스: 드럼은 거치지 않는다
    this.pump = ctx.createGain();
    this.pump.connect(this.master);
    this.drums = ctx.createGain();
    this.drums.connect(this.master);
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeImpulse(ctx, 2.6, 3.2, seed + 2);
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    this.reverb.connect(wet).connect(this.master);
    this.master.connect(ctx.destination);
  }

  /** 소리 → (팬) → 출력 + 잔향 보내기 */
  out(node, { bus = this.pump, pan = 0, send = 0.2 } = {}) {
    let n = node;
    if (pan) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      n.connect(p);
      n = p;
    }
    n.connect(bus);
    if (send > 0) {
      const s = this.ctx.createGain();
      s.gain.value = send;
      n.connect(s).connect(this.reverb);
    }
  }

  noiseSource(t, dur) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const offset = this.rand() * 1.5;
    src.start(t, offset, Math.min(dur, 2 - offset));
    return src;
  }

  osc(type, freq, t, stop, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (detune) o.detune.setValueAtTime(detune, t);
    o.start(t);
    o.stop(stop);
    return o;
  }

  /* ---------- 악기 ---------- */

  pad({ t, dur, midi, vel, tone = 'warm' }) {
    const cfg = {
      warm: { types: ['sawtooth', 'triangle'], cutoff: 1100, a: 0.8, level: 0.05, send: 0.45 },
      bright: { types: ['sawtooth', 'sawtooth'], cutoff: 2600, a: 0.25, level: 0.04, send: 0.3 },
      supersaw: { types: ['sawtooth', 'sawtooth', 'sawtooth'], cutoff: 3200, a: 0.08, level: 0.03, send: 0.3 },
      dark: { types: ['sawtooth', 'square'], cutoff: 900, a: 0.5, level: 0.045, send: 0.45 },
      strings: { types: ['sawtooth', 'sawtooth'], cutoff: 1600, a: 0.9, level: 0.05, send: 0.55 },
    }[tone] || { types: ['sawtooth'], cutoff: 1500, a: 0.4, level: 0.05, send: 0.4 };
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cfg.cutoff;
    lp.Q.value = 0.6;
    const g = this.ctx.createGain();
    const end = adsr(g.gain, t, { a: cfg.a, d: 0.4, s: 0.85, r: 0.9, peak: vel * cfg.level, dur });
    midi.forEach((m, i) => {
      cfg.types.forEach((type, k) => {
        const det = (k - (cfg.types.length - 1) / 2) * 9 + (i - 1) * 2;
        this.osc(type, mtof(m), t, end, det).connect(lp);
      });
    });
    lp.connect(g);
    this.out(g, { send: cfg.send, pan: 0 });
  }

  keys({ t, dur, midi, vel }) {
    const notes = Array.isArray(midi) ? midi : [midi];
    notes.forEach((m, i) => {
      const f = mtof(m);
      const g = this.ctx.createGain();
      const end = adsr(g.gain, t + i * 0.008, { a: 0.004, d: 0.9, s: 0.25, r: 0.35, peak: vel * 0.13, dur });
      this.osc('sine', f, t, end).connect(g);
      const g2 = this.ctx.createGain();
      g2.gain.value = 0.22;
      this.osc('sine', f * 2, t, end).connect(g2).connect(g);
      const g3 = this.ctx.createGain();
      g3.gain.value = 0.12;
      this.osc('triangle', f * 3, t, end).connect(g3).connect(g);
      this.out(g, { send: 0.3, pan: (i - 1) * 0.15 });
    });
  }

  pluck({ t, dur, midi, vel, tone }) {
    const f = mtof(midi);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    const top = tone === 'guitar' ? 2400 : 5200;
    lp.frequency.setValueAtTime(top, t);
    lp.frequency.exponentialRampToValueAtTime(tone === 'guitar' ? 500 : 700, t + 0.18);
    lp.Q.value = tone === 'guitar' ? 0.8 : 2;
    const g = this.ctx.createGain();
    const decay = tone === 'guitar' ? 0.6 : 0.28;
    const end = adsr(g.gain, t, { a: 0.002, d: decay, s: 0.0001, r: 0.1, peak: vel * 0.12, dur: Math.max(dur, decay) });
    this.osc(tone === 'guitar' ? 'triangle' : 'sawtooth', f, t, end).connect(lp);
    if (tone === 'guitar') this.osc('sawtooth', f, t, end, 4).connect(lp);
    lp.connect(g);
    this.out(g, { send: 0.22, pan: (this.rand() - 0.5) * 0.5 });
  }

  bell({ t, dur, midi, vel }) {
    const f = mtof(midi);
    const g = this.ctx.createGain();
    const end = adsr(g.gain, t, { a: 0.002, d: 1.4, s: 0.0001, r: 0.3, peak: vel * 0.08, dur: Math.max(dur, 1.2) });
    const car = this.osc('sine', f, t, end);
    const mod = this.osc('sine', f * 3.5, t, end);
    const idx = this.ctx.createGain();
    idx.gain.setValueAtTime(f * 2.2, t);
    idx.gain.setTargetAtTime(f * 0.2, t, 0.25);
    mod.connect(idx).connect(car.frequency);
    car.connect(g);
    this.out(g, { send: 0.55, pan: (this.rand() - 0.5) * 0.8 });
  }

  marimba({ t, midi, vel }) {
    const f = mtof(midi);
    const g = this.ctx.createGain();
    const end = adsr(g.gain, t, { a: 0.002, d: 0.45, s: 0.0001, r: 0.05, peak: vel * 0.16, dur: 0.45 });
    this.osc('sine', f, t, end).connect(g);
    const g2 = this.ctx.createGain();
    g2.gain.setValueAtTime(0.25, t);
    g2.gain.setTargetAtTime(0, t, 0.03);
    this.osc('sine', f * 4, t, end).connect(g2).connect(g);
    this.out(g, { send: 0.2, pan: (this.rand() - 0.5) * 0.6 });
  }

  lead({ t, dur, midi, vel }) {
    const f = mtof(midi);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2800;
    const g = this.ctx.createGain();
    const end = adsr(g.gain, t, { a: 0.004, d: 0.12, s: 0.4, r: 0.08, peak: vel * 0.1, dur });
    this.osc('sawtooth', f, t, end, -6).connect(lp);
    this.osc('sawtooth', f, t, end, 6).connect(lp);
    lp.connect(g);
    this.out(g, { send: 0.3, pan: (this.rand() - 0.5) * 0.4 });
  }

  stab({ t, dur, midi, vel }) {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4500, t);
    lp.frequency.exponentialRampToValueAtTime(1200, t + 0.15);
    const g = this.ctx.createGain();
    const end = adsr(g.gain, t, { a: 0.003, d: 0.12, s: 0.3, r: 0.1, peak: vel * 0.06, dur });
    midi.forEach((m) => {
      this.osc('sawtooth', mtof(m), t, end, -8).connect(lp);
      this.osc('sawtooth', mtof(m), t, end, 8).connect(lp);
    });
    lp.connect(g);
    this.out(g, { send: 0.3 });
  }

  bass({ t, dur, midi, vel, tone = 'sub' }) {
    const f = mtof(midi);
    const g = this.ctx.createGain();
    const short = tone === 'pluck';
    const end = adsr(g.gain, t, { a: 0.006, d: short ? 0.18 : 0.3, s: short ? 0.0001 : 0.8, r: 0.08, peak: vel * 0.3, dur });
    this.osc('sine', f, t, end).connect(g);
    if (tone === 'saw' || tone === 'pluck') {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(tone === 'pluck' ? 900 : 650, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + 0.2);
      const sg = this.ctx.createGain();
      sg.gain.value = 0.55;
      this.osc('sawtooth', f, t, end).connect(lp).connect(sg).connect(g);
    }
    this.out(g, { send: 0.03 });
  }

  /* ---------- 드럼 ---------- */

  kick({ t, vel }) {
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.9, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.03, 0.09);
    o.start(t);
    o.stop(t + 0.6);
    o.connect(g);
    const click = this.noiseSource(t, 0.02);
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3000;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(vel * 0.15, t);
    cg.gain.setTargetAtTime(0, t, 0.004);
    click.connect(hp).connect(cg).connect(g);
    this.out(g, { bus: this.drums, send: 0.02 });
  }

  snare({ t, vel, tone }) {
    const g = this.ctx.createGain();
    const bp = this.ctx.createBiquadFilter();
    bp.type = tone === 'brush' ? 'lowpass' : 'bandpass';
    bp.frequency.value = tone === 'rim' ? 3500 : tone === 'brush' ? 3000 : 1900;
    bp.Q.value = tone === 'rim' ? 3 : 0.8;
    const decay = tone === 'rim' ? 0.03 : tone === 'brush' ? 0.12 : tone === 'big' ? 0.3 : 0.16;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.45, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.005, decay / 3);
    this.noiseSource(t, decay * 3 + 0.05).connect(bp).connect(g);
    if (tone !== 'brush') {
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(vel * 0.25, t);
      tg.gain.setTargetAtTime(0, t, 0.03);
      this.osc('triangle', tone === 'rim' ? 420 : 190, t, t + 0.2).connect(tg).connect(g);
    }
    this.out(g, { bus: this.drums, send: tone === 'big' ? 0.5 : 0.15 });
  }

  clap({ t, vel }) {
    const g = this.ctx.createGain();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 1;
    g.gain.setValueAtTime(0, t);
    [0, 0.011, 0.022].forEach((o) => {
      g.gain.setValueAtTime(vel * 0.5, t + o);
      g.gain.setTargetAtTime(0.05, t + o + 0.001, 0.004);
    });
    g.gain.setValueAtTime(vel * 0.45, t + 0.03);
    g.gain.setTargetAtTime(0, t + 0.031, 0.05);
    this.noiseSource(t, 0.4).connect(bp).connect(g);
    this.out(g, { bus: this.drums, send: 0.3 });
  }

  hat({ t, vel, open }) {
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7500;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.35, t + 0.001);
    g.gain.setTargetAtTime(0, t + 0.002, open ? 0.08 : 0.014);
    this.noiseSource(t, open ? 0.5 : 0.1).connect(hp).connect(g);
    this.out(g, { bus: this.drums, send: 0.05, pan: 0.25 });
  }

  shaker({ t, vel }) {
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 6500;
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.3, t + 0.012);
    g.gain.setTargetAtTime(0, t + 0.014, 0.02);
    this.noiseSource(t, 0.12).connect(bp).connect(g);
    this.out(g, { bus: this.drums, send: 0.08, pan: -0.3 });
  }

  tom({ t, vel }) {
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(95, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.5);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.8, t + 0.004);
    g.gain.setTargetAtTime(0, t + 0.01, 0.22);
    o.start(t);
    o.stop(t + 1.4);
    o.connect(g);
    this.out(g, { bus: this.drums, send: 0.45 });
  }

  crash({ t, vel }) {
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 4500;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.3, t + 0.003);
    g.gain.setTargetAtTime(0, t + 0.01, 0.5);
    this.noiseSource(t, 2).connect(hp).connect(g);
    this.out(g, { bus: this.drums, send: 0.4, pan: -0.2 });
  }

  /** 킥에 맞춰 음악 버스를 잠깐 줄였다 되살림 */
  duck({ t, dur }) {
    const p = this.pump.gain;
    p.setValueAtTime(1, t);
    p.linearRampToValueAtTime(0.45, t + 0.01);
    p.setTargetAtTime(1, t + 0.02, Math.min(0.12, dur / 4));
  }

  /* ---------- 효과음 ---------- */

  sfx({ t, kind, vel }) {
    const ctx = this.ctx;
    if (kind === 'whoosh' || kind === 'swipe') {
      const len = kind === 'whoosh' ? 0.75 : 0.3;
      const start = Math.max(0, t - len * 0.6);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.3;
      bp.frequency.setValueAtTime(kind === 'whoosh' ? 350 : 1800, start);
      bp.frequency.exponentialRampToValueAtTime(kind === 'whoosh' ? 5200 : 7500, start + len);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(vel * (kind === 'whoosh' ? 0.6 : 0.4), start + len * 0.6);
      g.gain.linearRampToValueAtTime(0, start + len);
      const pan = ctx.createStereoPanner();
      pan.pan.setValueAtTime(-0.7, start);
      pan.pan.linearRampToValueAtTime(0.7, start + len);
      this.noiseSource(start, len + 0.05).connect(bp).connect(g).connect(pan);
      this.out(pan, { bus: this.master, send: 0.3 });
    } else if (kind === 'riser') {
      const len = 1.8;
      const start = Math.max(0, t - len);
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.Q.value = 2;
      hp.frequency.setValueAtTime(300, start);
      hp.frequency.exponentialRampToValueAtTime(6500, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(vel * 0.35, t - 0.02);
      g.gain.linearRampToValueAtTime(0, t);
      this.noiseSource(start, len + 0.05).connect(hp).connect(g);
      const o = this.osc('sawtooth', 220, start, t);
      o.frequency.exponentialRampToValueAtTime(880, t);
      const og = ctx.createGain();
      og.gain.value = 0.08;
      o.connect(og).connect(g);
      this.out(g, { bus: this.master, send: 0.35 });
    } else if (kind === 'impact') {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(70, t);
      o.frequency.exponentialRampToValueAtTime(30, t + 0.9);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vel * 0.95, t + 0.004);
      g.gain.setTargetAtTime(0, t + 0.02, 0.35);
      o.start(t);
      o.stop(t + 2.2);
      o.connect(g);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(vel * 0.4, t);
      ng.gain.setTargetAtTime(0, t, 0.12);
      this.noiseSource(t, 0.8).connect(lp).connect(ng).connect(g);
      this.out(g, { bus: this.master, send: 0.6 });
    } else if (kind === 'pop') {
      const o = this.osc('sine', 520, t, t + 0.2);
      o.frequency.exponentialRampToValueAtTime(1500, t + 0.05);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vel * 0.35, t + 0.004);
      g.gain.setTargetAtTime(0, t + 0.02, 0.03);
      o.connect(g);
      this.out(g, { bus: this.master, send: 0.15 });
    } else if (kind === 'sparkle') {
      [88, 91, 95, 98, 100].forEach((m, i) => this.bell({ t: t + i * 0.055, dur: 0.8, midi: m, vel: vel * 0.7 }));
    } else if (kind === 'click') {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2500;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vel * 0.5, t);
      g.gain.setTargetAtTime(0, t, 0.006);
      this.noiseSource(t, 0.05).connect(hp).connect(g);
      this.out(g, { bus: this.master, send: 0.05 });
    }
  }
}

/**
 * 곡 구성 → 스테레오 AudioBuffer.
 * @param {{events:Array, fade:boolean}} composition
 */
export async function renderMusic(composition, duration, { sampleRate = SAMPLE_RATE, seed = 11 } = {}) {
  const length = Math.ceil(duration * sampleRate);
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  const rig = new Rig(ctx, seed);
  for (const ev of composition.events) {
    if (ev.t >= duration) continue;
    const fn = rig[ev.type];
    if (typeof fn === 'function') fn.call(rig, ev);
  }
  if (composition.fade) {
    rig.master.gain.setValueAtTime(0.8, Math.max(0, duration - 2.5));
    rig.master.gain.linearRampToValueAtTime(0, duration);
  } else {
    rig.master.gain.setValueAtTime(0.8, Math.max(0, duration - 0.25));
    rig.master.gain.linearRampToValueAtTime(0, duration);
  }
  return ctx.startRendering();
}
