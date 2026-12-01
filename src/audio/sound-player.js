// 미리보기 소리 재생: 영상 미리보기와 같은 위치에서 소리를 틀고 멈춘다.

export class SoundPlayer {
  constructor() {
    this.ctx = null;
    this.gain = null;
    this.buffer = null;
    this.source = null;
    this.muted = false;
    this.startedAt = 0;
    this.offset = 0;
  }

  setBuffer(buffer) {
    this.stop();
    this.buffer = buffer || null;
  }

  get hasSound() {
    return !!this.buffer;
  }

  ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.muted ? 0 : 1;
      this.gain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** offset 초부터 재생 */
  play(offset) {
    if (!this.buffer) return;
    const ctx = this.ensure();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    this.stop();
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gain);
    const at = Math.max(0, Math.min(offset || 0, this.buffer.duration - 0.01));
    src.start(0, at);
    this.source = src;
    this.startedAt = ctx.currentTime;
    this.offset = at;
  }

  stop() {
    if (this.source) {
      try {
        this.source.stop();
      } catch {
        /* already stopped */
      }
      this.source.disconnect();
      this.source = null;
    }
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.gain) this.gain.gain.value = this.muted ? 0 : 1;
  }
}
