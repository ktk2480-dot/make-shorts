// 나레이션 음성 합성 창구: 작업 스레드(tts.worker.js)를 띄우고 진행 상황을 알린다.

/** 처음 한 번 내려받는 음성 모델 크기 (바이트) */
export const TTS_MODEL_BYTES = 3700147 + 36416150 + 256534781 + 101424195;

let worker = null;
let readyPromise = null;
let backend = '';
let seq = 0;
const pending = new Map();
const progressListeners = new Set();
let lastProgress = null;

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./tts.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'progress') {
      lastProgress = m;
      progressListeners.forEach((fn) => fn(m));
    } else if (m.type === 'ready') {
      backend = m.backend;
      pending.get('init')?.resolve(m);
      pending.delete('init');
    } else if (m.type === 'audio') {
      pending.get(m.id)?.resolve(m);
      pending.delete(m.id);
    } else if (m.type === 'error') {
      const key = m.id ?? 'init';
      pending.get(key)?.reject(new Error(m.message));
      pending.delete(key);
    }
  };
  worker.onerror = (e) => {
    const err = new Error(e.message || '음성 합성 작업을 시작하지 못했습니다.');
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    worker = null;
    readyPromise = null;
  };
  return worker;
}

export function onTtsProgress(fn) {
  progressListeners.add(fn);
  if (lastProgress) fn(lastProgress);
  return () => progressListeners.delete(fn);
}

export function ttsBackend() {
  return backend;
}

/** 음성 모델을 준비한다 (처음엔 약 400MB 내려받기, 이후엔 브라우저 보관본 사용). */
export function prepareTts() {
  if (!readyPromise) {
    readyPromise = new Promise((resolve, reject) => {
      pending.set('init', { resolve, reject });
      ensureWorker().postMessage({ type: 'init' });
    }).catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

/**
 * 문장 → 음성.
 * @returns {Promise<{samples: Float32Array, sampleRate: number}>}
 */
export async function synthesize({ text, lang = 'ko', voice = 'F1', speed = 1.0, steps = 8 }) {
  await prepareTts();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ type: 'synth', id, text, lang, voice, speed, steps });
  });
}
