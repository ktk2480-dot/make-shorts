/*
 * 나레이션 음성 합성 작업 스레드 — Supertone "Supertonic 3" (브라우저 안에서 실행, API 키 불필요)
 *
 * 추론 과정은 Supertonic 공식 웹 예제(web/helper.js)를 옮긴 것이다.
 *   Copyright (c) 2025 Supertone Inc. — MIT License (sample code)
 *   https://github.com/supertone-oss-archive/supertonic
 * 모델 가중치: BigScience OpenRAIL-M (Copyright (c) 2026 Supertone Inc.)
 *   https://huggingface.co/supertone-oss-archive/supertonic-3
 *   사용 제한(사칭·딥페이크 금지, AI 생성물임을 숨기지 않기 등)을 지켜야 한다.
 */
import * as ort from 'onnxruntime-web/webgpu';
// onnxruntime-web 1.31의 WebGPU 묶음은 asyncify 빌드의 wasm을 쓴다 (.mjs는 묶음 안에 들어 있다)
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;

const REPO = 'https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/aafc6e32416a594460b32413efc49d7fe4ce6d46';
const CACHE_NAME = 'make-shorts-supertonic3-aafc6e3';
const MODEL_FILES = [
  { key: 'dp', path: 'onnx/duration_predictor.onnx', size: 3700147 },
  { key: 'te', path: 'onnx/text_encoder.onnx', size: 36416150 },
  { key: 've', path: 'onnx/vector_estimator.onnx', size: 256534781 },
  { key: 'voc', path: 'onnx/vocoder.onnx', size: 101424195 },
];
const JSON_FILES = { cfg: 'onnx/tts.json', indexer: 'onnx/unicode_indexer.json' };
export const TOTAL_BYTES = MODEL_FILES.reduce((s, f) => s + f.size, 0);

let engine = null; // { cfg, indexer, sessions, backend }
let loading = null;
const styles = new Map();

function post(msg, transfer) {
  self.postMessage(msg, transfer || []);
}

/* ---------------- 내려받기 (캐시 저장소에 보관) ---------------- */

async function openCache() {
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null; // 사생활 보호 모드 등
  }
}

async function fetchBuffer(path, onBytes) {
  const url = `${REPO}/${path}`;
  const cache = await openCache();
  if (cache) {
    const hit = await cache.match(url);
    if (hit) {
      const buf = await hit.arrayBuffer();
      onBytes(buf.byteLength);
      return buf;
    }
  }
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok || !res.body) throw new Error(`음성 모델 파일을 받지 못했습니다 (${path}, HTTP ${res.status})`);
  const counted = res.body.pipeThrough(
    new TransformStream({
      transform(chunk, ctrl) {
        onBytes(chunk.byteLength);
        ctrl.enqueue(chunk);
      },
    })
  );
  if (cache) {
    try {
      await cache.put(url, new Response(counted, { headers: { 'content-type': 'application/octet-stream' } }));
      const stored = await cache.match(url);
      if (stored) return stored.arrayBuffer();
    } catch {
      /* 저장 공간 부족: 아래에서 다시 받는다 */
    }
    const again = await fetch(url, { mode: 'cors', credentials: 'omit' });
    return again.arrayBuffer();
  }
  return new Response(counted).arrayBuffer();
}

async function fetchJson(path) {
  const buf = await fetchBuffer(path, () => {});
  return JSON.parse(new TextDecoder().decode(buf));
}

async function createSession(buffer, backend) {
  return ort.InferenceSession.create(new Uint8Array(buffer), { executionProviders: [backend], graphOptimizationLevel: 'all' });
}

async function init() {
  if (engine) return engine;
  if (loading) return loading;
  loading = (async () => {
    try {
      if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    } catch {
      /* ignore */
    }
    let loaded = 0;
    const report = (n) => {
      loaded += n;
      post({ type: 'progress', phase: 'download', loaded: Math.min(loaded, TOTAL_BYTES), total: TOTAL_BYTES });
    };
    const cfg = await fetchJson(JSON_FILES.cfg);
    const indexer = await fetchJson(JSON_FILES.indexer);
    const buffers = {};
    for (const f of MODEL_FILES) buffers[f.key] = await fetchBuffer(f.path, report);

    post({ type: 'progress', phase: 'prepare', loaded: TOTAL_BYTES, total: TOTAL_BYTES });
    const hasGpu = !!(self.navigator && navigator.gpu && (await navigator.gpu.requestAdapter().catch(() => null)));
    const order = hasGpu ? ['webgpu', 'wasm'] : ['wasm'];
    let lastErr;
    for (const backend of order) {
      try {
        const sessions = {};
        for (const f of MODEL_FILES) sessions[f.key] = await createSession(buffers[f.key], backend);
        engine = { cfg, indexer, sessions, backend };
        return engine;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('음성 모델을 실행할 수 없습니다.');
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

async function loadStyle(voice) {
  if (styles.has(voice)) return styles.get(voice);
  if (!/^[FM][1-5]$/.test(voice)) throw new Error('알 수 없는 목소리입니다.');
  const json = await fetchJson(`voice_styles/${voice}.json`);
  const make = (node) =>
    new ort.Tensor('float32', Float32Array.from(node.data.flat(Infinity)), [1, node.dims[1], node.dims[2]]);
  const style = { ttl: make(json.style_ttl), dp: make(json.style_dp) };
  styles.set(voice, style);
  return style;
}

/* ---------------- 텍스트 처리 (공식 예제와 같은 규칙) ---------------- */

const LANGS = new Set(['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi', 'na']);

export function preprocessText(input, lang) {
  let text = String(input).normalize('NFKD');
  text = text.replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, '');
  const replacements = { '–': '-', '‑': '-', '—': '-', _: ' ', '“': '"', '”': '"', '‘': "'", '’': "'", '´': "'", '`': "'", '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ' };
  for (const [k, v] of Object.entries(replacements)) text = text.replaceAll(k, v);
  text = text.replace(/[♥☆♡©\\]/g, '');
  for (const [k, v] of Object.entries({ '@': ' at ', 'e.g.,': 'for example, ', 'i.e.,': 'that is, ' })) text = text.replaceAll(k, v);
  text = text.replace(/ ,/g, ',').replace(/ \./g, '.').replace(/ !/g, '!').replace(/ \?/g, '?').replace(/ ;/g, ';').replace(/ :/g, ':').replace(/ '/g, "'");
  while (text.includes('""')) text = text.replace('""', '"');
  while (text.includes("''")) text = text.replace("''", "'");
  text = text.replace(/\s+/g, ' ').trim();
  if (!/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(text)) text += '.';
  if (!LANGS.has(lang)) throw new Error(`지원하지 않는 언어입니다: ${lang}`);
  return `<${lang}>${text}</${lang}>`;
}

function chunkText(text, maxLen) {
  const chunks = [];
  for (const para of text.trim().split(/\n\s*\n+/).filter((p) => p.trim())) {
    const sentences = para.trim().split(/(?<=[.!?])\s+/);
    let cur = '';
    for (const s of sentences) {
      if (cur.length + s.length + 1 <= maxLen) cur += (cur ? ' ' : '') + s;
      else {
        if (cur) chunks.push(cur.trim());
        cur = s;
      }
    }
    if (cur) chunks.push(cur.trim());
  }
  return chunks.length ? chunks : [text];
}

function gaussian() {
  const u1 = Math.max(0.0001, Math.random());
  const u2 = Math.random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

async function inferChunk(text, lang, style, totalStep, speed) {
  const { cfg, indexer, sessions } = engine;
  const processed = preprocessText(text, lang);
  const len = processed.length;
  const ids = new BigInt64Array(len);
  for (let j = 0; j < len; j++) {
    const cp = processed.codePointAt(j);
    ids[j] = BigInt(cp < indexer.length ? indexer[cp] : -1);
  }
  const textIds = new ort.Tensor('int64', ids, [1, len]);
  const textMask = new ort.Tensor('float32', new Float32Array(len).fill(1), [1, 1, len]);

  const dpOut = await sessions.dp.run({ text_ids: textIds, style_dp: style.dp, text_mask: textMask });
  const duration = dpOut.duration.data[0] / speed;

  const teOut = await sessions.te.run({ text_ids: textIds, style_ttl: style.ttl, text_mask: textMask });
  const textEmb = teOut.text_emb;

  const sr = cfg.ae.sample_rate;
  const chunkSize = cfg.ae.base_chunk_size * cfg.ttl.chunk_compress_factor;
  const wavLen = Math.floor(duration * sr);
  const latentLen = Math.max(1, Math.floor((wavLen + chunkSize - 1) / chunkSize));
  const latentDim = cfg.ttl.latent_dim * cfg.ttl.chunk_compress_factor;
  let xt = new Float32Array(latentDim * latentLen);
  for (let i = 0; i < xt.length; i++) xt[i] = gaussian();
  const latentMask = new ort.Tensor('float32', new Float32Array(latentLen).fill(1), [1, 1, latentLen]);
  const totalStepT = new ort.Tensor('float32', new Float32Array([totalStep]), [1]);

  for (let step = 0; step < totalStep; step++) {
    const out = await sessions.ve.run({
      noisy_latent: new ort.Tensor('float32', xt, [1, latentDim, latentLen]),
      text_emb: textEmb,
      style_ttl: style.ttl,
      latent_mask: latentMask,
      text_mask: textMask,
      current_step: new ort.Tensor('float32', new Float32Array([step]), [1]),
      total_step: totalStepT,
    });
    xt = Float32Array.from(out.denoised_latent.data);
  }
  const voc = await sessions.voc.run({ latent: new ort.Tensor('float32', xt, [1, latentDim, latentLen]) });
  const wav = Float32Array.from(voc.wav_tts.data);
  return { wav: wav.subarray(0, Math.min(wav.length, wavLen)), duration };
}

async function synthesize({ text, lang, voice, speed = 1.0, steps = 8 }) {
  await init();
  const style = await loadStyle(voice);
  const sr = engine.cfg.ae.sample_rate;
  const parts = chunkText(text, lang === 'ko' || lang === 'ja' ? 120 : 300);
  const gap = Math.floor(0.3 * sr);
  const pieces = [];
  for (const part of parts) pieces.push((await inferChunk(part, lang, style, steps, speed)).wav);
  const total = pieces.reduce((s, p) => s + p.length, 0) + gap * (pieces.length - 1);
  const samples = new Float32Array(total);
  let pos = 0;
  pieces.forEach((p, i) => {
    samples.set(p, pos);
    pos += p.length + (i < pieces.length - 1 ? gap : 0);
  });
  return { samples, sampleRate: sr };
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  try {
    if (msg.type === 'init') {
      const e = await init();
      post({ type: 'ready', backend: e.backend });
    } else if (msg.type === 'synth') {
      const { samples, sampleRate } = await synthesize(msg);
      post({ type: 'audio', id: msg.id, samples, sampleRate }, [samples.buffer]);
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, message: String(err?.message || err) });
  }
};
