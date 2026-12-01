// 미리보기 플레이어: 격리된 iframe(sandbox="allow-scripts", 별도 출처)에서 생성 코드를 실행한다.
// iframe은 부모 페이지(API 키가 있는 곳)에 접근할 수 없고, 네트워크도 막혀 있다.
import { buildPreviewDocument } from './sandbox.js';

export class RenderError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'RenderError';
    this.t = info.t ?? null;
    this.line = info.line ?? null;
    this.lineText = info.lineText ?? '';
    this.kind = info.kind || 'runtime';
  }
}

const READY_TIMEOUT_MS = 30000;
const FRAME_TIMEOUT_MS = 15000;

export class MotionPlayer {
  /**
   * @param {HTMLElement} host iframe을 넣을 요소
   * @param {{onTime?:(t:number)=>void, onState?:(playing:boolean)=>void, onError?:(e:RenderError)=>void}} handlers
   */
  constructor(host, handlers = {}) {
    this.host = host;
    this.handlers = handlers;
    this.iframe = null;
    this.pending = new Map();
    this.seq = 0;
    this.ready = false;
    this.meta = null;
    this._onMessage = this._onMessage.bind(this);
    window.addEventListener('message', this._onMessage);
  }

  /**
   * 코드를 불러와 첫 프레임까지 검증한다. 오류가 있으면 RenderError로 거부된다.
   * @param {{code:string, W:number, H:number, duration:number, fps:number, palette:object,
   *          images:Array<{blob:Blob,hasAlpha:boolean,focus:object,label:string,role:string,description:string}>,
   *          fonts:Array<{family:string,weight:string,buffer:ArrayBuffer}>}} cfg
   */
  load(cfg) {
    this.unload();
    const { html, codeStartLine } = buildPreviewDocument(cfg.code);
    this.codeLines = String(cfg.code).split('\n');
    this.codeStartLine = codeStartLine;
    this.meta = { W: cfg.W, H: cfg.H, duration: cfg.duration, fps: cfg.fps };
    this.initPayload = {
      type: 'init',
      W: cfg.W,
      H: cfg.H,
      duration: cfg.duration,
      fps: cfg.fps,
      palette: cfg.palette,
      images: cfg.images,
      fonts: cfg.fonts,
    };

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('title', '모션그래픽 미리보기');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.className = 'stage-frame';
    iframe.srcdoc = html;
    this.iframe = iframe;
    this.ready = false;

    const promise = new Promise((resolve, reject) => {
      this._settle = { resolve, reject };
    });
    this._readyTimer = setTimeout(() => {
      this._rejectLoad(new RenderError('미리보기 준비가 30초 안에 끝나지 않았습니다.', { kind: 'timeout' }));
    }, READY_TIMEOUT_MS);
    this.host.appendChild(iframe);
    return promise;
  }

  unload() {
    clearTimeout(this._readyTimer);
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new RenderError('미리보기를 닫았습니다.', { kind: 'closed' }));
    }
    this.pending.clear();
    if (this.iframe) this.iframe.remove();
    this.iframe = null;
    this.ready = false;
    this._settle = null;
  }

  destroy() {
    this.unload();
    window.removeEventListener('message', this._onMessage);
  }

  play() {
    this._post({ type: 'play' });
  }
  pause() {
    this._post({ type: 'pause' });
  }
  toggle() {
    this._post({ type: 'toggle' });
  }
  seek(t) {
    this._post({ type: 'seek', t });
  }

  /** t초 프레임을 전체 해상도 ImageBitmap으로 받는다 (호출한 쪽이 close 해야 함). */
  renderFrame(t) {
    return this._request({ type: 'frame', t }, (m) => m.bitmap instanceof ImageBitmap, (m) => m.bitmap);
  }

  /** t초 프레임을 PNG Blob으로 받는다. */
  snapshot(t) {
    return this._request({ type: 'snapshot', t }, (m) => m.blob instanceof Blob, (m) => m.blob);
  }

  _request(msg, validate, pick) {
    if (!this.iframe || !this.ready) return Promise.reject(new RenderError('미리보기가 준비되지 않았습니다.', { kind: 'closed' }));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RenderError('프레임을 그리는 데 너무 오래 걸립니다.', { kind: 'timeout', t: msg.t }));
      }, FRAME_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer, validate, pick, t: msg.t });
      this._post({ ...msg, id });
    });
  }

  _post(msg) {
    if (this.iframe?.contentWindow) this.iframe.contentWindow.postMessage(msg, '*');
  }

  _rejectLoad(err) {
    clearTimeout(this._readyTimer);
    if (this._settle) {
      this._settle.reject(err);
      this._settle = null;
    }
  }

  /** iframe 오류 메시지를 RenderError로 바꾸고, 생성 코드 기준 줄 번호를 찾는다. */
  toRenderError(m) {
    const message = String(m.message || '알 수 없는 오류').slice(0, 600);
    let docLine = typeof m.lineno === 'number' ? m.lineno : null;
    if (!docLine && m.stack) {
      const hit = /(?:srcdoc|<anonymous>|about:[^:]*):(\d+):(\d+)/.exec(String(m.stack));
      if (hit) docLine = Number(hit[1]);
    }
    let line = null;
    let lineText = '';
    if (docLine && this.codeStartLine) {
      const rel = docLine - this.codeStartLine + 1;
      if (rel >= 1 && rel <= this.codeLines.length) {
        line = rel;
        lineText = this.codeLines[rel - 1] || '';
      }
    }
    return new RenderError(message, { t: typeof m.t === 'number' ? m.t : null, line, lineText });
  }

  _onMessage(event) {
    if (!this.iframe || event.source !== this.iframe.contentWindow) return;
    const m = event.data;
    if (!m || typeof m.type !== 'string') return;
    switch (m.type) {
      case 'boot':
        this._post(this.initPayload);
        break;
      case 'ready':
        if (this._settle) {
          clearTimeout(this._readyTimer);
          this.ready = true;
          const info = { avgMs: Number(m.avgMs) || 0 };
          this._settle.resolve(info);
          this._settle = null;
        }
        break;
      case 'error': {
        const err = this.toRenderError(m);
        if (this._settle) this._rejectLoad(err);
        else if (this.ready) this.handlers.onError?.(err);
        break;
      }
      case 'time':
        if (typeof m.t === 'number') this.handlers.onTime?.(m.t);
        break;
      case 'state':
        this.handlers.onState?.(!!m.playing);
        break;
      case 'frame':
      case 'snapshot': {
        const p = this.pending.get(m.id);
        if (!p) {
          m.bitmap?.close?.();
          return;
        }
        this.pending.delete(m.id);
        clearTimeout(p.timer);
        if (p.validate(m)) p.resolve(p.pick(m));
        else p.reject(new RenderError('잘못된 프레임 응답입니다.', { t: p.t }));
        break;
      }
      case 'frame-error': {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        clearTimeout(p.timer);
        p.reject(new RenderError(String(m.message || '프레임 오류').slice(0, 600), { t: p.t }));
        break;
      }
      default:
        break;
    }
  }
}
