// 오디오 인코딩: AudioBuffer → AAC(또는 Opus) 조각 / M4A 파일 / WAV 파일
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

const CANDIDATES = [
  { codec: 'mp4a.40.2', mux: 'aac', bitrate: 192000 },
  { codec: 'opus', mux: 'opus', bitrate: 160000 },
];

/** 이 브라우저에서 쓸 수 있는 오디오 인코더 설정 (없으면 null). */
export async function pickAudioEncoder(sampleRate, numberOfChannels) {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  for (const c of CANDIDATES) {
    const config = { codec: c.codec, sampleRate, numberOfChannels, bitrate: c.bitrate };
    try {
      const res = await AudioEncoder.isConfigSupported(config);
      if (res.supported) return { mux: c.mux, config: res.config || config };
    } catch {
      /* next */
    }
  }
  return null;
}

/**
 * AudioBuffer 전체를 인코딩해 조각마다 onChunk(chunk, meta) 를 부른다.
 */
export async function encodeAudioBuffer(buffer, picked, onChunk) {
  let failure = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => onChunk(chunk, meta),
    error: (e) => {
      failure = e;
    },
  });
  encoder.configure(picked.config);
  const channels = buffer.numberOfChannels;
  const sr = buffer.sampleRate;
  const frames = 4800; // 0.1초
  const data = Array.from({ length: channels }, (_, ch) => buffer.getChannelData(ch));
  for (let pos = 0; pos < buffer.length; pos += frames) {
    if (failure) throw failure;
    const n = Math.min(frames, buffer.length - pos);
    const planar = new Float32Array(n * channels);
    for (let ch = 0; ch < channels; ch++) planar.set(data[ch].subarray(pos, pos + n), ch * n);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: channels, timestamp: Math.round((pos / sr) * 1e6), data: planar });
    encoder.encode(ad);
    ad.close();
    if (encoder.encodeQueueSize > 20) await new Promise((r) => setTimeout(r, 1));
  }
  await encoder.flush();
  encoder.close();
  if (failure) throw failure;
}

/** 소리만 담은 M4A(또는 Opus MP4) 파일. 인코더가 없으면 WAV. */
export async function audioFile(buffer) {
  const picked = await pickAudioEncoder(buffer.sampleRate, buffer.numberOfChannels);
  if (!picked) return { blob: wavBlob(buffer), ext: 'wav', mime: 'audio/wav' };
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    audio: { codec: picked.mux, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });
  await encodeAudioBuffer(buffer, picked, (chunk, meta) => muxer.addAudioChunk(chunk, meta));
  muxer.finalize();
  return { blob: new Blob([target.buffer], { type: 'audio/mp4' }), ext: 'm4a', mime: 'audio/mp4' };
}

/** 16비트 PCM WAV */
export function wavBlob(buffer) {
  const channels = buffer.numberOfChannels;
  const len = buffer.length;
  const bytes = 44 + len * channels * 2;
  const view = new DataView(new ArrayBuffer(bytes));
  const str = (o, s) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  str(36, 'data');
  view.setUint32(40, len * channels * 2, true);
  const data = Array.from({ length: channels }, (_, ch) => buffer.getChannelData(ch));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const s = Math.max(-1, Math.min(1, data[ch][i]));
      view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}
