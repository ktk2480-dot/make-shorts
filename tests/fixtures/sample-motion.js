// 시험용 예시 프로그램: Claude가 돌려줄 코드와 같은 계약(render/setup)을 따른다.
// TITLE: 민트 보틀 런칭
// 0.0–4.0s 인트로: 대표 컷 + 헤드라인
// 4.0–8.0s 이미지 그리드 + 특징 3개
// 8.0–11.5s 디테일 컷 푸시인 + 타자 효과
// 11.5–15.0s 엔드카드: 브랜드 + CTA

let grain = null;
const particles = [];

function setup(env) {
  grain = env.createCanvas(256, 256);
  const g = grain.getContext('2d');
  for (let i = 0; i < 400; i++) {
    g.fillStyle = env.withAlpha('#ffffff', env.rand(i) * 0.08);
    g.fillRect(env.rand(i + 1) * 256, env.rand(i + 2) * 256, 2, 2);
  }
  for (let i = 0; i < 60; i++) particles.push({ x: env.rand(i * 3), y: env.rand(i * 3 + 1), s: 4 + env.rand(i * 3 + 2) * 10 });
}

function img(env, i) {
  return env.images.length ? env.images[i % env.images.length] : null;
}

function render(ctx, t, env) {
  const { W, H, palette: P, ease } = env;
  const S = Math.min(W, H);
  // 배경
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, env.lighten(P.primary, 0.85));
  bg.addColorStop(1, env.lighten(P.secondary, 0.6));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  for (const p of particles) {
    const y = ((p.y + t * 0.03) % 1) * H;
    ctx.fillStyle = env.withAlpha(P.primary, 0.12);
    ctx.beginPath();
    ctx.arc(p.x * W + env.noise(t + p.x * 10) * 20, y, p.s, 0, Math.PI * 2);
    ctx.fill();
  }

  // 장면 1
  const s1 = env.scene(t, 0, 4.2, 0.5, 0.6);
  if (s1.visible) {
    ctx.save();
    ctx.globalAlpha = s1.alpha;
    const hero = img(env, 0);
    const boxW = W * 0.8;
    const boxH = H * 0.5;
    const y = H * 0.18 + (1 - ease.outBack(s1.enter)) * 120;
    if (hero) {
      env.drawImageContain(ctx, hero, (W - boxW) / 2, y, boxW, boxH, { shadow: { color: 'rgba(0,0,0,0.25)', blur: 40, offsetY: 20 } });
    }
    const size = env.fitFontSize(ctx, '청량함을 한 병에', W * 0.84, S * 0.11, { weight: 900, maxLines: 2 });
    env.drawText(ctx, '청량함을 한 병에', W / 2, H * 0.74, { size, weight: 900, align: 'center', color: P.text, maxWidth: W * 0.84 });
    env.drawText(ctx, 'NEW 민트 보틀', W / 2, H * 0.74 + size * 1.4, { size: S * 0.045, family: env.fonts.display, align: 'center', color: P.accent, letterSpacing: 4 });
    ctx.restore();
  }

  // 장면 2
  const s2 = env.scene(t, 3.8, 8.2);
  if (s2.visible) {
    ctx.save();
    ctx.globalAlpha = s2.alpha;
    const cols = 2;
    const gap = S * 0.03;
    const cw = (W * 0.86 - gap) / cols;
    const ch = cw * 1.2;
    for (let i = 0; i < 2; i++) {
      const p = env.stagger(s2.enter, i, 2, 0.4);
      const x = W * 0.07 + i * (cw + gap);
      const yy = H * 0.16 + (1 - ease.outCubic(p)) * 80;
      ctx.save();
      ctx.globalAlpha *= p;
      env.drawImageCover(ctx, img(env, i + 1), x, yy, cw, ch, { zoom: 1 + s2.p * 0.12, radius: 28 });
      ctx.restore();
    }
    const feats = ['상쾌한 민트 향', '가벼운 휴대성', '친환경 패키지'];
    feats.forEach((f, i) => {
      const p = env.stagger(env.progress(t, 4.6, 6.4), i, 3);
      const yy = H * 0.62 + i * S * 0.1;
      ctx.save();
      ctx.globalAlpha *= p;
      env.roundRect(ctx, W * 0.1, yy, W * 0.8, S * 0.08, S * 0.04);
      ctx.fillStyle = env.withAlpha(P.primary, 0.9);
      ctx.fill();
      env.drawText(ctx, f, W / 2, yy + S * 0.04, { size: S * 0.042, weight: 700, align: 'center', baseline: 'middle', color: env.contrastText(P.primary) });
      ctx.restore();
    });
    ctx.restore();
  }

  // 장면 3
  const s3 = env.scene(t, 7.8, 11.8);
  if (s3.visible) {
    ctx.save();
    ctx.globalAlpha = s3.alpha;
    env.drawImageCover(ctx, img(env, 2), 0, 0, W, H, { zoom: 1 + s3.p * 0.25, panX: env.lerp(-0.4, 0.4, s3.p) });
    const scrim = ctx.createLinearGradient(0, H * 0.5, 0, H);
    scrim.addColorStop(0, 'rgba(0,0,0,0)');
    scrim.addColorStop(1, 'rgba(0,0,0,0.7)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, W, H);
    env.drawText(ctx, env.typewriter('디테일까지 완벽하게', env.progress(t, 8.4, 10)), W * 0.08, H * 0.72, { size: S * 0.08, family: env.fonts.serif, color: '#FFFFFF', maxWidth: W * 0.84, maxLines: 2, stroke: { color: 'rgba(0,0,0,0.3)', width: 4 } });
    ctx.restore();
  }

  // 엔드카드
  const s4 = env.scene(t, 11.4, env.duration + 1, 0.6, 0);
  if (s4.visible) {
    ctx.save();
    ctx.globalAlpha = s4.alpha;
    ctx.fillStyle = P.primary;
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(grain, 0, 0, W, H);
    env.drawText(ctx, 'MINT BOTTLE', W / 2, H * 0.4, { size: S * 0.1, family: env.fonts.display, align: 'center', color: env.contrastText(P.primary) });
    const pulse = 1 + Math.sin(t * 6) * 0.03 * ease.outElastic(env.progress(t, 12, 13));
    ctx.translate(W / 2, H * 0.58);
    ctx.scale(pulse, pulse);
    env.roundRect(ctx, -W * 0.3, -S * 0.06, W * 0.6, S * 0.12, S * 0.06);
    ctx.fillStyle = P.accent;
    ctx.fill();
    env.drawText(ctx, '지금 구매하기', 0, 0, { size: S * 0.05, weight: 900, align: 'center', baseline: 'middle', color: env.contrastText(P.accent), family: env.fonts.round });
    ctx.restore();
  }
}
