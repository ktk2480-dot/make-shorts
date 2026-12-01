// 나레이션 대본: 정리 · 텍스트 편집 형식 변환 · 읽는 시간 맞추기 (순수 함수)

const MIN_GAP = 0.15;
const MAX_SPEEDUP = 1.35;

const round1 = (v) => Math.round(v * 10) / 10;

/**
 * Claude가 준 대본을 정리한다: 시간 순 정렬, 0..duration 안으로, 겹침 제거, 빈 줄 제거.
 * @returns {Array<{start:number, end:number, text:string}>}
 */
export function normalizeNarration(lines, duration) {
  const d = Math.max(1, Number(duration) || 15);
  const out = [];
  (Array.isArray(lines) ? lines : [])
    .map((l) => ({
      start: Number(l?.start),
      end: Number(l?.end),
      text: String(l?.text ?? '').replace(/\s+/g, ' ').trim(),
    }))
    .filter((l) => l.text && Number.isFinite(l.start))
    .sort((a, b) => a.start - b.start)
    .forEach((l) => {
      let start = Math.max(0, l.start);
      let end = Number.isFinite(l.end) ? l.end : start + 3;
      const prev = out[out.length - 1];
      if (prev && start < prev.end + MIN_GAP) start = prev.end + MIN_GAP;
      if (start > d - 0.5) return; // 영상 끝에 너무 가까워 읽을 시간이 없다
      end = Math.min(d, Math.max(end, start + 0.5));
      out.push({ start: round1(start), end: round1(end), text: l.text.slice(0, 300) });
    });
  return out;
}

/** 편집용 텍스트: 줄마다 "시작–끝 | 문장" */
export function narrationToText(lines) {
  return (lines || []).map((l) => `${l.start.toFixed(1)}–${l.end.toFixed(1)} | ${l.text}`).join('\n');
}

const LINE_RE = /^\s*(\d+(?:\.\d+)?)\s*(?:초)?\s*[-–~]\s*(\d+(?:\.\d+)?)\s*(?:초)?\s*[|:]\s*(.+?)\s*$/;

/**
 * 편집 텍스트 → 대본. 형식이 틀린 줄은 errors에 줄 번호로 알린다.
 * @returns {{lines: Array<{start:number,end:number,text:string}>, errors: number[]}}
 */
export function parseNarrationText(text, duration) {
  const raw = [];
  const errors = [];
  String(text || '')
    .split(/\r?\n/)
    .forEach((line, i) => {
      if (!line.trim()) return;
      const m = LINE_RE.exec(line);
      if (!m) {
        errors.push(i + 1);
        return;
      }
      raw.push({ start: Number(m[1]), end: Number(m[2]), text: m[3] });
    });
  return { lines: normalizeNarration(raw, duration), errors };
}

/**
 * 합성한 음성이 자리(slot)보다 길면 다시 합성할 속도. 맞으면 null.
 * slot = 이 줄의 끝 시각까지 + 다음 줄 전까지 남는 여유.
 */
export function speedToFit(audioSeconds, slotSeconds, baseSpeed) {
  if (!(audioSeconds > 0) || !(slotSeconds > 0)) return null;
  if (audioSeconds <= slotSeconds * 1.04) return null;
  const want = baseSpeed * (audioSeconds / slotSeconds) * 1.03;
  return Math.min(MAX_SPEEDUP, Math.round(want * 100) / 100);
}

/** 각 줄이 다음 줄 시작 전까지 쓸 수 있는 시간. */
export function slotsFor(lines, duration) {
  return lines.map((l, i) => {
    const limit = i + 1 < lines.length ? lines[i + 1].start - MIN_GAP : duration - 0.1;
    return Math.max(0.4, Math.max(l.end, Math.min(limit, l.end + 0.8)) - l.start);
  });
}

/**
 * 실제 음성 길이로 배치를 정한다. 앞 줄이 길어 겹치면 뒤 줄을 민다. 영상 끝을 넘으면 잘라 내고 알린다.
 * @param {Array<{start:number, seconds:number}>} clips
 * @returns {{placements: Array<{start:number, seconds:number, trimmed:boolean}>, warnings: string[]}}
 */
export function placeClips(clips, duration) {
  const placements = [];
  const warnings = [];
  let cursor = 0;
  clips.forEach((c, i) => {
    const start = Math.max(c.start, cursor);
    let seconds = c.seconds;
    let trimmed = false;
    if (start >= duration - 0.2) {
      warnings.push(`나레이션 ${i + 1}번째 줄이 영상 끝을 넘어 빠졌습니다.`);
      placements.push({ start, seconds: 0, trimmed: true });
      return;
    }
    if (start + seconds > duration) {
      seconds = duration - start;
      trimmed = true;
      warnings.push(`나레이션 ${i + 1}번째 줄이 길어 끝이 잘렸습니다. 문장을 줄여 주세요.`);
    }
    placements.push({ start, seconds, trimmed });
    cursor = start + seconds + MIN_GAP;
  });
  return { placements, warnings };
}
