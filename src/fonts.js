// 모션그래픽용 글꼴 파일을 한 번만 받아 두고, 미리보기 iframe에 데이터로 넘긴다.
import { FONT_FILES } from './config.js';

let cache = null;

export function fontUrl(file) {
  return new URL(`fonts/${file}`, document.baseURI).href;
}

/** @returns {Promise<Array<{family:string, weight:string, buffer:ArrayBuffer}>>} */
export function loadFontBuffers() {
  if (!cache) {
    cache = Promise.all(
      FONT_FILES.map(async (f) => {
        try {
          const res = await fetch(fontUrl(f.file));
          if (!res.ok) throw new Error(String(res.status));
          return { family: f.family, weight: f.weight, buffer: await res.arrayBuffer() };
        } catch {
          return null; // 글꼴 하나가 없어도 시스템 글꼴로 대신한다
        }
      })
    ).then((list) => list.filter(Boolean));
  }
  return cache;
}

/** 다운로드 HTML용: 이 사이트의 글꼴 주소. */
export function fontUrls() {
  return FONT_FILES.map((f) => ({ family: f.family, weight: f.weight, url: fontUrl(f.file) }));
}
