/*
 * Make Shorts motion runtime.
 * Runs inside the sandboxed preview iframe (opaque origin, no network) and inside the
 * downloadable standalone HTML. It never sees the API key: the parent sends only
 * image blobs, font data and sizes. The generated program is defined by a later
 * <script> as window.__motion = { render, setup }.
 */
(function () {
  'use strict';

  var STANDALONE = window.__MS_STANDALONE__ || null;
  var canvas = document.getElementById('stage');
  var ctx = canvas.getContext('2d');
  var env = null;
  var program = null;
  var duration = 15;
  var loop = true;
  var playing = false;
  var playStartWall = 0;
  var playStartT = 0;
  var current = 0;
  var lastTimePost = 0;
  var failed = false;

  function post(msg, transfer) {
    if (STANDALONE) return;
    try {
      parent.postMessage(msg, '*', transfer || []);
    } catch (e) {
      /* parent gone */
    }
  }

  function errorInfo(err, t) {
    var e = err || {};
    return {
      type: 'error',
      message: String((e.name ? e.name + ': ' : '') + (e.message || e)).slice(0, 600),
      stack: String(e.stack || '').slice(0, 2000),
      t: typeof t === 'number' ? t : null,
    };
  }

  window.addEventListener('error', function (ev) {
    var info = errorInfo(ev.error || { message: ev.message }, null);
    if (ev.lineno) info.lineno = ev.lineno;
    post(info);
  });
  window.addEventListener('unhandledrejection', function (ev) {
    post(errorInfo(ev.reason, null));
  });

  /* ---------------- helpers exposed as env.* ---------------- */

  function clamp(v, min, max) {
    if (min === undefined) min = 0;
    if (max === undefined) max = 1;
    v = +v;
    if (!(v === v)) return min; // NaN guard
    return v < min ? min : v > max ? max : v;
  }
  function lerp(a, b, p) {
    return a + (b - a) * p;
  }
  function mapRange(v, inA, inB, outA, outB, doClamp) {
    var p = inB === inA ? 0 : (v - inA) / (inB - inA);
    if (doClamp !== false) p = clamp(p);
    return outA + (outB - outA) * p;
  }
  function progress(t, start, end) {
    if (end <= start) return t >= end ? 1 : 0;
    return clamp((t - start) / (end - start));
  }

  function wrapEase(fn) {
    return function (p) {
      return fn(clamp(p));
    };
  }
  function outBounce(p) {
    var n1 = 7.5625;
    var d1 = 2.75;
    if (p < 1 / d1) return n1 * p * p;
    if (p < 2 / d1) return n1 * (p -= 1.5 / d1) * p + 0.75;
    if (p < 2.5 / d1) return n1 * (p -= 2.25 / d1) * p + 0.9375;
    return n1 * (p -= 2.625 / d1) * p + 0.984375;
  }
  var ease = {
    linear: function (p) { return p; },
    inQuad: function (p) { return p * p; },
    outQuad: function (p) { return 1 - (1 - p) * (1 - p); },
    inOutQuad: function (p) { return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; },
    inCubic: function (p) { return p * p * p; },
    outCubic: function (p) { return 1 - Math.pow(1 - p, 3); },
    inOutCubic: function (p) { return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; },
    outQuart: function (p) { return 1 - Math.pow(1 - p, 4); },
    inOutQuart: function (p) { return p < 0.5 ? 8 * p * p * p * p : 1 - Math.pow(-2 * p + 2, 4) / 2; },
    outQuint: function (p) { return 1 - Math.pow(1 - p, 5); },
    outExpo: function (p) { return p === 1 ? 1 : 1 - Math.pow(2, -10 * p); },
    inOutExpo: function (p) {
      if (p === 0 || p === 1) return p;
      return p < 0.5 ? Math.pow(2, 20 * p - 10) / 2 : (2 - Math.pow(2, -20 * p + 10)) / 2;
    },
    inSine: function (p) { return 1 - Math.cos((p * Math.PI) / 2); },
    outSine: function (p) { return Math.sin((p * Math.PI) / 2); },
    inOutSine: function (p) { return -(Math.cos(Math.PI * p) - 1) / 2; },
    inBack: function (p) { var c1 = 1.70158; return (c1 + 1) * p * p * p - c1 * p * p; },
    outBack: function (p) { var c1 = 1.70158; var c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); },
    outElastic: function (p) {
      if (p === 0 || p === 1) return p;
      return Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
    },
    outBounce: outBounce,
  };
  Object.keys(ease).forEach(function (k) {
    ease[k] = wrapEase(ease[k]);
  });

  function scene(t, start, end, fadeIn, fadeOut) {
    if (fadeIn === undefined) fadeIn = 0.6;
    if (fadeOut === undefined) fadeOut = 0.6;
    var enter = fadeIn > 0 ? progress(t, start, start + fadeIn) : t >= start ? 1 : 0;
    var exit = fadeOut > 0 ? progress(t, end - fadeOut, end) : t >= end ? 1 : 0;
    return {
      visible: t >= start && t < end,
      p: progress(t, start, end),
      local: t - start,
      enter: enter,
      exit: exit,
      alpha: t < start || t >= end ? 0 : Math.min(ease.outCubic(enter), 1 - ease.inCubic(exit)),
    };
  }

  function stagger(p, i, count, spread) {
    if (spread === undefined) spread = 0.5;
    count = Math.max(1, count | 0);
    if (count === 1) return clamp(p);
    var span = 1 - spread;
    var start = (i / (count - 1)) * spread;
    return clamp((p - start) / span);
  }

  function rand(seed) {
    var x = Math.sin((+seed || 0) * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  }
  function noise(x) {
    var i = Math.floor(x);
    var f = x - i;
    var u = f * f * (3 - 2 * f);
    return lerp(rand(i) * 2 - 1, rand(i + 1) * 2 - 1, u);
  }

  function bitmapOf(img) {
    if (!img) return null;
    return img.bitmap || img;
  }
  function dims(img) {
    var b = bitmapOf(img);
    return { w: (img && img.width) || (b && b.width) || 1, h: (img && img.height) || (b && b.height) || 1 };
  }

  function roundRect(c, x, y, w, h, r) {
    w = Math.max(0, w);
    h = Math.max(0, h);
    r = Math.max(0, Math.min(r || 0, w / 2, h / 2));
    c.beginPath();
    if (typeof c.roundRect === 'function') {
      c.roundRect(x, y, w, h, r);
    } else {
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    }
  }

  function drawImageCover(c, img, x, y, w, h, opts) {
    var b = bitmapOf(img);
    if (!b || w <= 0 || h <= 0) return;
    opts = opts || {};
    var d = dims(img);
    var focus = (img && img.focus) || { x: 0.5, y: 0.5 };
    var fx = opts.focusX !== undefined ? opts.focusX : focus.x;
    var fy = opts.focusY !== undefined ? opts.focusY : focus.y;
    var zoom = Math.max(1, opts.zoom || 1);
    var scale = Math.max(w / d.w, h / d.h) * zoom;
    var sw = w / scale;
    var sh = h / scale;
    var sx = fx * d.w - sw / 2 + (opts.panX || 0) * (d.w - sw) * 0.5;
    var sy = fy * d.h - sh / 2 + (opts.panY || 0) * (d.h - sh) * 0.5;
    sx = clamp(sx, 0, Math.max(0, d.w - sw));
    sy = clamp(sy, 0, Math.max(0, d.h - sh));
    c.save();
    if (opts.alpha !== undefined) c.globalAlpha *= clamp(opts.alpha);
    if (opts.radius) {
      roundRect(c, x, y, w, h, opts.radius);
      c.clip();
    }
    c.drawImage(b, sx, sy, sw, sh, x, y, w, h);
    c.restore();
  }

  function drawImageContain(c, img, x, y, w, h, opts) {
    var b = bitmapOf(img);
    if (!b || w <= 0 || h <= 0) return { x: x, y: y, w: 0, h: 0 };
    opts = opts || {};
    var d = dims(img);
    var scale = Math.min(w / d.w, h / d.h);
    var dw = d.w * scale;
    var dh = d.h * scale;
    var dx = x + (w - dw) / 2;
    var dy = y + (h - dh) / 2;
    if (opts.align === 'left') dx = x;
    if (opts.align === 'right') dx = x + w - dw;
    if (opts.align === 'top') dy = y;
    if (opts.align === 'bottom') dy = y + h - dh;
    c.save();
    if (opts.alpha !== undefined) c.globalAlpha *= clamp(opts.alpha);
    if (opts.shadow) {
      c.shadowColor = opts.shadow.color || 'rgba(0,0,0,0.35)';
      c.shadowBlur = opts.shadow.blur || 0;
      c.shadowOffsetX = opts.shadow.offsetX || 0;
      c.shadowOffsetY = opts.shadow.offsetY || 0;
    }
    if (opts.radius) {
      if (opts.shadow) {
        // draw the shadow with a filled shape, then clip the image
        roundRect(c, dx, dy, dw, dh, opts.radius);
        c.fillStyle = 'rgba(0,0,0,1)';
        c.fill();
        c.shadowColor = 'transparent';
      }
      roundRect(c, dx, dy, dw, dh, opts.radius);
      c.clip();
    }
    c.drawImage(b, dx, dy, dw, dh);
    c.restore();
    return { x: dx, y: dy, w: dw, h: dh };
  }

  var FONT_KEYS = { sans: 'Pretendard', display: 'Black Han Sans', serif: 'Gowun Batang', round: 'Jua' };
  function familyName(f) {
    if (!f) return 'Pretendard';
    return FONT_KEYS[f] || f;
  }
  function font(size, weight, family) {
    var s = Math.max(1, +size || 16);
    return (weight || 700) + ' ' + s.toFixed(1) + 'px "' + familyName(family) + '", "Pretendard", sans-serif';
  }

  function graphemes(text) {
    return Array.from(String(text));
  }

  function wrapText(c, text, maxWidth) {
    var out = [];
    String(text === undefined || text === null ? '' : text)
      .split('\n')
      .forEach(function (para) {
        if (!maxWidth || maxWidth <= 0) {
          out.push(para);
          return;
        }
        var tokens = para.split(/(\s+)/).filter(function (s) {
          return s.length > 0;
        });
        var line = '';
        tokens.forEach(function (tok) {
          if (c.measureText(line + tok).width <= maxWidth) {
            line += tok;
            return;
          }
          if (/^\s+$/.test(tok)) {
            // the space itself overflows: break here
            if (line.trim()) out.push(line.trim());
            line = '';
            return;
          }
          if (line.trim()) out.push(line.trim());
          line = '';
          if (c.measureText(tok).width <= maxWidth) {
            line = tok;
            return;
          }
          // one word longer than the line: break by characters
          var chunk = '';
          graphemes(tok).forEach(function (ch) {
            if (chunk && c.measureText(chunk + ch).width > maxWidth) {
              out.push(chunk);
              chunk = '';
            }
            chunk += ch;
          });
          line = chunk;
        });
        out.push(line.trim());
      });
    return out;
  }

  function fitFontSize(c, text, maxWidth, maxSize, opts) {
    opts = opts || {};
    var minSize = opts.minSize || 12;
    var maxLines = opts.maxLines || 1;
    var lineHeight = opts.lineHeight || 1.2;
    var size = Math.max(minSize, +maxSize || 48);
    c.save();
    for (var guard = 0; guard < 60 && size > minSize; guard++) {
      c.font = font(size, opts.weight, opts.family);
      var lines = wrapText(c, text, maxWidth);
      var widest = 0;
      for (var i = 0; i < lines.length; i++) widest = Math.max(widest, c.measureText(lines[i]).width);
      var height = lines.length * size * lineHeight;
      if (lines.length <= maxLines && widest <= maxWidth && (!opts.maxHeight || height <= opts.maxHeight)) break;
      size *= 0.93;
    }
    c.restore();
    return Math.max(minSize, size);
  }

  function drawText(c, text, x, y, opts) {
    opts = opts || {};
    var size = +opts.size || 48;
    var lineHeight = opts.lineHeight || 1.2;
    c.save();
    c.font = font(size, opts.weight, opts.family);
    if ('letterSpacing' in c) c.letterSpacing = (opts.letterSpacing || 0) + 'px';
    var lines = wrapText(c, text, opts.maxWidth);
    if (opts.maxLines && lines.length > opts.maxLines) {
      lines = lines.slice(0, opts.maxLines);
      lines[lines.length - 1] = lines[lines.length - 1].replace(/.$/, '…');
    }
    var lh = size * lineHeight;
    var blockH = lines.length * lh;
    var widest = 0;
    for (var i = 0; i < lines.length; i++) widest = Math.max(widest, c.measureText(lines[i]).width);
    var top = y;
    if (opts.baseline === 'middle') top = y - blockH / 2;
    else if (opts.baseline === 'bottom') top = y - blockH;
    c.textAlign = opts.align || 'left';
    c.textBaseline = 'middle';
    if (opts.alpha !== undefined) c.globalAlpha *= clamp(opts.alpha);
    if (opts.shadow) {
      c.shadowColor = opts.shadow.color || 'rgba(0,0,0,0.4)';
      c.shadowBlur = opts.shadow.blur || 0;
      c.shadowOffsetX = opts.shadow.offsetX || 0;
      c.shadowOffsetY = opts.shadow.offsetY || 0;
    }
    for (var k = 0; k < lines.length; k++) {
      var ly = top + lh * k + lh / 2;
      if (opts.stroke && opts.stroke.width) {
        c.lineJoin = 'round';
        c.strokeStyle = opts.stroke.color || '#000';
        c.lineWidth = opts.stroke.width;
        c.strokeText(lines[k], x, ly);
      }
      c.fillStyle = opts.color || (env && env.palette.text) || '#111';
      c.fillText(lines[k], x, ly);
    }
    c.restore();
    return { width: widest, height: blockH, lines: lines };
  }

  function typewriter(text, p) {
    var g = graphemes(text);
    return g.slice(0, Math.round(clamp(p) * g.length)).join('');
  }

  function parseColor(col) {
    var s = String(col || '').trim();
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
    if (m) {
      var h = m[1];
      if (h.length === 3) h = h.split('').map(function (ch) { return ch + ch; }).join('');
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      };
    }
    m = /^rgba?\(([^)]+)\)$/i.exec(s);
    if (m) {
      var p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
      return { r: p[0] || 0, g: p[1] || 0, b: p[2] || 0, a: p.length > 3 ? p[3] : 1 };
    }
    return { r: 0, g: 0, b: 0, a: 1 };
  }
  function hex2(v) {
    return Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  }
  function withAlpha(col, a) {
    var c = parseColor(col);
    return 'rgba(' + Math.round(c.r) + ',' + Math.round(c.g) + ',' + Math.round(c.b) + ',' + clamp(a) + ')';
  }
  function mix(c1, c2, p) {
    var a = parseColor(c1);
    var b = parseColor(c2);
    p = clamp(p);
    return '#' + hex2(lerp(a.r, b.r, p)) + hex2(lerp(a.g, b.g, p)) + hex2(lerp(a.b, b.b, p));
  }
  function lum(col) {
    var c = parseColor(col);
    function ch(v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  }
  function contrastText(bg) {
    var l = lum(bg);
    var dark = (l + 0.05) / (lum('#111111') + 0.05);
    var light = 1.05 / (l + 0.05);
    return dark >= light ? '#111111' : '#FFFFFF';
  }

  function createCanvas(w, h) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  /* ---------------- rendering ---------------- */

  function resetContext() {
    if (typeof ctx.reset === 'function') {
      ctx.reset();
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      ctx.shadowColor = 'rgba(0,0,0,0)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
      ctx.font = '10px sans-serif';
      ctx.imageSmoothingEnabled = true;
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = (env && env.palette.background) || '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function drawFrame(t) {
    resetContext();
    program.render(ctx, t, env);
  }

  /** Draws t and returns null, or an error object. */
  function safeDraw(t) {
    try {
      drawFrame(t);
      return null;
    } catch (err) {
      return err;
    }
  }

  function fail(err, t) {
    failed = true;
    playing = false;
    post(errorInfo(err, t));
    if (STANDALONE) {
      console.error(err);
    }
  }

  function tick(now) {
    if (!playing) return;
    var t = playStartT + (now - playStartWall) / 1000;
    if (t >= duration) {
      if (loop) {
        playStartT = 0;
        playStartWall = now;
        t = 0;
      } else {
        t = Math.max(0, duration - 1 / 30);
        playing = false;
        post({ type: 'state', playing: false });
      }
    }
    current = t;
    var err = safeDraw(t);
    if (err) {
      fail(err, t);
      post({ type: 'state', playing: false });
      return;
    }
    if (now - lastTimePost > 66) {
      lastTimePost = now;
      post({ type: 'time', t: t });
      if (STANDALONE && STANDALONE.onTime) STANDALONE.onTime(t, duration);
    }
    if (playing) requestAnimationFrame(tick);
  }

  function play() {
    if (failed || !program) return;
    if (current >= duration - 0.05) current = 0;
    playing = true;
    playStartT = current;
    playStartWall = performance.now();
    post({ type: 'state', playing: true });
    requestAnimationFrame(tick);
  }
  function pause() {
    playing = false;
    post({ type: 'state', playing: false });
  }
  function seek(t) {
    current = clamp(+t || 0, 0, Math.max(0, duration - 1 / 1000));
    if (playing) {
      playStartT = current;
      playStartWall = performance.now();
      return;
    }
    if (failed || !program) return;
    var err = safeDraw(current);
    if (err) fail(err, current);
    post({ type: 'time', t: current });
  }

  /* ---------------- init ---------------- */

  async function loadFonts(fonts) {
    var jobs = (fonts || []).map(function (f) {
      try {
        var face = new FontFace(f.family, f.buffer || 'url(' + JSON.stringify(f.url) + ')', { weight: String(f.weight || '400') });
        return face.load().then(function (loaded) {
          document.fonts.add(loaded);
        }, function () { /* fall back to system font */ });
      } catch (e) {
        return Promise.resolve();
      }
    });
    await Promise.all(jobs);
  }

  async function loadImages(images) {
    var out = [];
    for (var i = 0; i < (images || []).length; i++) {
      var src = images[i];
      var blob = src.blob;
      if (!blob && src.src) blob = await (await fetch(src.src)).blob();
      var bitmap = await createImageBitmap(blob);
      out.push({
        bitmap: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        hasAlpha: !!src.hasAlpha,
        focus: { x: clamp(src.focus ? src.focus.x : 0.5), y: clamp(src.focus ? src.focus.y : 0.5) },
        label: String(src.label || 'image ' + (i + 1)),
        role: String(src.role || ''),
        description: String(src.description || ''),
      });
    }
    return out;
  }

  async function init(cfg) {
    failed = false;
    duration = Math.max(1, +cfg.duration || 15);
    loop = cfg.loop !== false;
    canvas.width = Math.round(cfg.W);
    canvas.height = Math.round(cfg.H);
    var images = await loadImages(cfg.images);
    await loadFonts(cfg.fonts);
    env = {
      W: canvas.width,
      H: canvas.height,
      duration: duration,
      fps: cfg.fps || 30,
      palette: Object.freeze(Object.assign({}, cfg.palette)),
      fonts: Object.freeze(Object.assign({}, FONT_KEYS)),
      images: images,
      ease: ease,
      clamp: clamp,
      lerp: lerp,
      mapRange: mapRange,
      progress: progress,
      scene: scene,
      stagger: stagger,
      rand: rand,
      noise: noise,
      drawImageCover: drawImageCover,
      drawImageContain: drawImageContain,
      roundRect: roundRect,
      font: font,
      wrapText: wrapText,
      fitFontSize: fitFontSize,
      drawText: drawText,
      typewriter: typewriter,
      withAlpha: withAlpha,
      mix: mix,
      lighten: function (c, p) { return mix(c, '#ffffff', p); },
      darken: function (c, p) { return mix(c, '#000000', p); },
      contrastText: contrastText,
      createCanvas: createCanvas,
    };

    program = window.__motion;
    if (!program || typeof program.render !== 'function') {
      throw new Error('render(ctx, t, env) 함수가 정의되지 않았습니다.');
    }
    if (typeof program.setup === 'function') {
      try {
        program.setup(env);
      } catch (err) {
        fail(err, null);
        return null;
      }
    }

    // validate a spread of frames and measure speed
    var samples = [0, 0.5, duration * 0.2, duration * 0.4, duration * 0.6, duration * 0.8, duration - 0.05];
    var total = 0;
    for (var i = 0; i < samples.length; i++) {
      var t = clamp(samples[i], 0, duration - 0.001);
      var t0 = performance.now();
      var err = safeDraw(t);
      total += performance.now() - t0;
      if (err) {
        fail(err, t);
        return null;
      }
    }
    current = 0;
    safeDraw(0);
    return { avgMs: total / samples.length };
  }

  /* ---------------- messaging (embedded preview) ---------------- */

  function handle(msg) {
    switch (msg.type) {
      case 'init':
        init(msg)
          .then(function (info) {
            if (info) post({ type: 'ready', avgMs: info.avgMs, W: canvas.width, H: canvas.height });
          })
          .catch(function (err) {
            fail(err, null);
          });
        break;
      case 'play':
        play();
        break;
      case 'pause':
        pause();
        break;
      case 'toggle':
        if (playing) pause();
        else play();
        break;
      case 'seek':
        seek(msg.t);
        break;
      case 'frame': {
        if (playing) pause();
        var err = safeDraw(clamp(+msg.t || 0, 0, duration));
        if (err) {
          post({ type: 'frame-error', id: msg.id, message: errorInfo(err, msg.t).message });
          fail(err, msg.t);
          return;
        }
        createImageBitmap(canvas).then(
          function (bitmap) {
            post({ type: 'frame', id: msg.id, bitmap: bitmap }, [bitmap]);
          },
          function (e) {
            post({ type: 'frame-error', id: msg.id, message: String(e && e.message) });
          }
        );
        break;
      }
      case 'snapshot': {
        var e2 = safeDraw(clamp(+msg.t || 0, 0, duration));
        if (e2) {
          post({ type: 'frame-error', id: msg.id, message: errorInfo(e2, msg.t).message });
          return;
        }
        canvas.toBlob(function (blob) {
          post({ type: 'snapshot', id: msg.id, blob: blob });
        }, 'image/png');
        break;
      }
      default:
        break;
    }
  }

  if (STANDALONE) {
    window.addEventListener('load', function () {
      init(STANDALONE)
        .then(function (info) {
          if (!info) return;
          if (STANDALONE.onReady) STANDALONE.onReady({ play: play, pause: pause, seek: seek, isPlaying: function () { return playing; }, current: function () { return current; }, duration: duration });
          if (STANDALONE.autoplay !== false) play();
        })
        .catch(function (err) {
          console.error(err);
        });
    });
  } else {
    window.addEventListener('message', function (ev) {
      if (ev.source !== parent) return;
      var msg = ev.data;
      if (!msg || typeof msg.type !== 'string') return;
      handle(msg);
    });
    window.addEventListener('load', function () {
      post({ type: 'boot' });
    });
  }
})();
