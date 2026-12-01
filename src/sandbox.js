// 생성된 코드를 실행할 HTML 문서 만들기 (미리보기 iframe용 · 다운로드 HTML용)
import runtimeSource from './runtime/runtime.js?raw';

/** 미리보기 iframe 안에서만 적용되는 보안 정책: 네트워크·외부 리소스 차단. */
export const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:";

const PREVIEW_CSS =
  'html,body{margin:0;height:100%;background:transparent;overflow:hidden}' +
  'canvas{display:block;width:100%;height:100%}';

/** 인라인 <script> 안에 넣어도 태그가 깨지지 않게 한다. */
export function escapeForScript(code) {
  return String(code).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
}

/** 생성 코드를 전역 window.__motion = { render, setup } 으로 감싼다. */
export function wrapProgram(code) {
  return (
    'window.__motion = (function () {\n' +
    escapeForScript(code) +
    '\n;return { render: typeof render === "function" ? render : undefined, setup: typeof setup === "function" ? setup : undefined };\n})();'
  );
}

function countLines(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * 미리보기용 srcdoc.
 * @returns {{ html: string, codeStartLine: number }} codeStartLine = 생성 코드 첫 줄의 문서 줄 번호(1부터)
 */
export function buildPreviewDocument(code) {
  const head =
    '<!doctype html>\n<html><head><meta charset="utf-8">\n' +
    `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">\n` +
    `<style>${PREVIEW_CSS}</style></head>\n<body><canvas id="stage"></canvas>\n` +
    `<script>${escapeForScript(runtimeSource)}</script>\n<script>`;
  const wrapped = wrapProgram(code);
  // wrapProgram 의 첫 줄(window.__motion = ...) 다음 줄부터 생성 코드가 시작된다
  const codeStartLine = countLines(head) + 2;
  return { html: `${head}${wrapped}</script>\n</body></html>`, codeStartLine };
}

/**
 * 다운로드용 독립 실행 HTML. 이미지는 data URL로 넣고, 글꼴은 이 사이트 주소에서 불러온다.
 */
export function buildStandaloneDocument({ code, title, config }) {
  const safeTitle = String(title || 'Make Shorts').replace(/[<>&"]/g, '');
  const css =
    'html,body{margin:0;height:100%;background:#0b1513;display:flex;align-items:center;justify-content:center;font-family:sans-serif}' +
    '.wrap{position:relative;max-width:100vw;max-height:100vh;aspect-ratio:' + config.W + '/' + config.H + ';height:100vh}' +
    'canvas{display:block;width:100%;height:100%;cursor:pointer}' +
    '.bar{position:absolute;left:0;right:0;bottom:0;height:4px;background:rgba(255,255,255,.15)}' +
    '.bar i{display:block;height:100%;width:0;background:#E5002B}' +
    '.hint{position:absolute;top:10px;right:12px;color:#fff;font-size:12px;opacity:.6}';
  const boot =
    'window.__MS_STANDALONE__ = ' +
    escapeForScript(JSON.stringify(config)) +
    ';\n(function(){var bar=null,api=null;window.__MS_STANDALONE__.onTime=function(t,d){bar=bar||document.querySelector(".bar i");if(bar)bar.style.width=(t/d*100)+"%";};' +
    'window.__MS_STANDALONE__.onReady=function(a){api=a;document.getElementById("stage").addEventListener("click",function(){api.isPlaying()?api.pause():api.play();});' +
    'document.addEventListener("keydown",function(e){if(e.code==="Space"){e.preventDefault();api.isPlaying()?api.pause():api.play();}});};})();';
  return (
    '<!doctype html>\n<html lang="ko"><head><meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">\n' +
    `<title>${safeTitle}</title>\n<style>${css}</style></head>\n` +
    '<body><div class="wrap"><canvas id="stage"></canvas><div class="bar"><i></i></div>' +
    '<div class="hint">클릭·스페이스: 재생/정지</div></div>\n' +
    `<script>${boot}</script>\n` +
    `<script>${escapeForScript(runtimeSource)}</script>\n` +
    `<script>${wrapProgram(code)}</script>\n</body></html>`
  );
}
