// 영상 내보내기: WebCodecs(H.264) + mp4-muxer → MP4. 지원하지 않으면 MediaRecorder 실시간 녹화.
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

const AVC_CODECS = ['avc1.640033', 'avc1.640032', 'avc1.640028', 'avc1.4d0033', 'avc1.4d0028', 'avc1.42003e', 'avc1.42001f'];
const VP9_CODECS = ['vp09.00.41.08', 'vp09.00.40.08', 'vp09.00.31.08'];

export class ExportCancelled extends Error {
  constructor() {
    super('내보내기를 취소했습니다.');
    this.name = 'ExportCancelled';
  }
}

function bitrateFor(W, H, fps) {
  return Math.round(Math.min(16_000_000, Math.max(4_000_000, W * H * fps * 0.16)));
}

/** 이 브라우저에서 쓸 수 있는 인코더 설정을 찾는다. */
export async function pickEncoderConfig(W, H, fps) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const bitrate = bitrateFor(W, H, fps);
  const tries = [
    ...AVC_CODECS.map((codec) => ({ muxCodec: 'avc', config: { codec, avc: { format: 'avc' } } })),
    ...VP9_CODECS.map((codec) => ({ muxCodec: 'vp9', config: { codec } })),
  ];
  for (const t of tries) {
    const config = { ...t.config, width: W, height: H, bitrate, framerate: fps, latencyMode: 'quality' };
    try {
      const res = await VideoEncoder.isConfigSupported(config);
      if (res.supported) return { muxCodec: t.muxCodec, config: res.config || config };
    } catch {
      /* try next */
    }
  }
  return null;
}

function waitForQueue(encoder, max) {
  if (encoder.encodeQueueSize <= max) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (encoder.encodeQueueSize <= max) resolve();
      else setTimeout(check, 4);
    };
    check();
  });
}

/**
 * @param {import('./player.js').MotionPlayer} player
 * @param {{W:number,H:number,duration:number,fps:number,onProgress?:(p:number, info:string)=>void, signal?:AbortSignal}} opts
 * @returns {Promise<{blob:Blob, ext:string, codec:string}>}
 */
export async function exportVideo(player, opts) {
  const picked = await pickEncoderConfig(opts.W, opts.H, opts.fps);
  if (picked) return encodeWithWebCodecs(player, opts, picked);
  return recordRealtime(player, opts);
}

async function encodeWithWebCodecs(player, { W, H, duration, fps, onProgress, signal }, picked) {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: picked.muxCodec, width: W, height: H, frameRate: fps },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });
  let encodeError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encodeError = e;
    },
  });
  encoder.configure(picked.config);

  const total = Math.round(duration * fps);
  const frameUs = 1_000_000 / fps;
  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new ExportCancelled();
      if (encodeError) throw encodeError;
      const bitmap = await player.renderFrame(i / fps);
      const frame = new VideoFrame(bitmap, { timestamp: Math.round(i * frameUs), duration: Math.round(frameUs) });
      bitmap.close();
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      await waitForQueue(encoder, 6);
      if (i % 3 === 0 || i === total - 1) onProgress?.((i + 1) / total, `${i + 1} / ${total} 프레임`);
    }
    await encoder.flush();
    if (encodeError) throw encodeError;
    muxer.finalize();
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  const codec = picked.muxCodec === 'avc' ? 'H.264' : 'VP9';
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), ext: 'mp4', codec };
}

/** WebCodecs가 없는 브라우저: 화면을 실시간으로 녹화한다 (영상 길이만큼 걸림). */
async function recordRealtime(player, { W, H, duration, fps, onProgress, signal }) {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('이 브라우저는 영상 만들기를 지원하지 않습니다. 최신 Chrome·Edge·Safari를 써 주세요.');
  }
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrateFor(W, H, fps) });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((resolve) => (recorder.onstop = resolve));

  const first = await player.renderFrame(0);
  ctx.drawImage(first, 0, 0);
  first.close();
  recorder.start(250);
  const start = performance.now();
  try {
    for (;;) {
      if (signal?.aborted) throw new ExportCancelled();
      const t = (performance.now() - start) / 1000;
      if (t >= duration) break;
      const bitmap = await player.renderFrame(t);
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      onProgress?.(t / duration, `실시간 녹화 ${t.toFixed(1)} / ${duration}초`);
      await new Promise((r) => setTimeout(r, 1000 / fps / 2));
    }
  } finally {
    recorder.stop();
    stream.getTracks().forEach((tr) => tr.stop());
  }
  await stopped;
  const type = (mimeType || 'video/webm').split(';')[0];
  return { blob: new Blob(chunks, { type }), ext: type.includes('mp4') ? 'mp4' : 'webm', codec: mimeType || 'webm' };
}
