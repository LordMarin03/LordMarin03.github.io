// Hero de la home: la carta de Card Arena dibujada en WebGL 2 dentro de la escena, delante del titular.
//
// Tres piezas, las tres sacadas del proyecto:
//   1. Foil holográfico (sh_card_foil.gdshader): vista en el espacio de la carta, parallax de ventana,
//      arcoíris con paleta coseno y purpurina sin tiempo.
//   2. Disolución (la de Card Arena): t = mix(-w, 1, p); un píxel vive si n >= t y el borde es
//      1 - smoothstep(t, t + w, n). Aquí p sale del scroll: la carta arde al bajar y se recompone al subir.
//   3. Brasas: cada partícula tiene un punto fijo de la carta y nace en el frame exacto en que el umbral
//      pasa por ese punto, porque la CPU lee la MISMA textura de ruido que el shader.
//
// La carta es un quad con proyección en perspectiva hecha en el vertex shader (w real, UV con corrección
// de perspectiva). Render bajo demanda: sin puntero, sin scroll y sin brasas vivas, 0 frames.

const CARD_VS = `#version 300 es
in vec2 aCorner;                 // esquinas del quad en [-0.5, 0.5]
uniform vec2 uCanvas;            // tamaño del canvas en px CSS
uniform vec2 uCenter;            // centro de la carta en px CSS
uniform vec2 uSize;              // tamaño de la carta en px CSS
uniform vec2 uRot;               // giro en Y (x) y en X (y), radianes
uniform float uFocal;            // distancia focal en px: como la perspectiva de CSS
out vec2 vUv;
void main() {
  vUv = aCorner + 0.5;
  vec3 p = vec3(aCorner * uSize, 0.0);
  float cy = cos(uRot.x), sy = sin(uRot.x), cx = cos(uRot.y), sx = sin(uRot.y);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);   // giro en Y
  p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);    // giro en X
  float w = (uFocal + p.z) / uFocal;                           // divisor de perspectiva
  vec2 s = uCenter + p.xy / w;                                 // px de pantalla (y hacia abajo)
  vec2 ndc = vec2(s.x / uCanvas.x * 2.0 - 1.0, 1.0 - s.y / uCanvas.y * 2.0);
  gl_Position = vec4(ndc * w, 0.0, w);                         // w real: interpolación correcta de las UV
}`;

const CARD_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uCard;   // carta renderizada en Godot, con alfa
uniform sampler2D uArt;    // arte limpio 512x392 para el parallax
uniform sampler2D uNoise;  // 128x128, el mismo array que lee la CPU para las brasas
uniform vec2 uRot;
uniform vec4 uWin;         // art_rect de sh_card_foil: u0, v0, u1, v1
uniform float uBurn;       // progreso de la disolución, 0..1

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

void main() {
  vec3 V = normalize(vec3(sin(uRot.x), sin(uRot.y), 1.0));
  vec4 card = texture(uCard, vUv);

  // Parallax de ventana: la ventana se decide con las UV sin desplazar.
  vec2 w0 = uWin.xy, w1 = uWin.zw;
  vec2 inW = step(w0, vUv) * step(vUv, w1);
  float win = inW.x * inW.y;
  vec2 local = (vUv - w0) / (w1 - w0);
  vec2 off = 0.035 * V.xy / max(V.z, 0.3);
  float aspectFix = ((w1.x - w0.x) / (w1.y - w0.y) * (0.63 / 0.88)) / (512.0 / 392.0);
  vec2 artUv = vec2(0.5 + (local.x - 0.5) * aspectFix, local.y);
  artUv = (artUv - 0.5) * 0.84 + 0.5 + off;
  vec3 art = texture(uArt, artUv).rgb;
  vec2 e = min(local, 1.0 - local);
  float inner = smoothstep(0.0, 0.06, min(e.x * 1.3 + V.x * 0.04, e.y + V.y * 0.04));
  vec3 col = mix(card.rgb, art * mix(0.55, 1.0, inner), win);

  // Foil: arcoíris y banda con la misma fase, purpurina solo dentro de la banda.
  float phase = dot(vUv, vec2(0.55, 0.85)) * 1.4 + V.x * 1.6 + V.y * 1.1;
  vec3 rainbow = 0.5 + 0.5 * cos(6.28318 * (phase + vec3(0.0, 0.333, 0.667)));
  float band = pow(max(0.0, cos(6.28318 * phase * 0.5)), 18.0);
  float g = step(0.965, fract(hash(floor(vUv * vec2(150.0, 210.0))) + phase * 2.0)) * smoothstep(0.15, 0.6, band);
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += (rainbow * (0.08 + 0.75 * band) * mix(0.6, 1.0, lum) + vec3(g) * 0.9) * 0.55;

  // Disolución de Card Arena.
  const float W = 0.075;
  float n = texture(uNoise, vUv * vec2(0.72, 1.0)).r;
  float t = mix(-W, 1.0, uBurn);
  float keep = smoothstep(t - 0.006, t + 0.006, n);
  float edge = (1.0 - smoothstep(t, t + W, n)) * step(0.0005, uBurn);
  float charZone = (1.0 - smoothstep(t + W, t + W * 3.0, n)) * step(0.0005, uBurn);
  col *= 1.0 - 0.75 * charZone;
  vec3 ember = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.86, 0.55), pow(edge, 3.0));
  col = mix(col, ember * 1.6, edge);

  float a = card.a * keep;
  outColor = vec4(col * a, a);
}`;

const SPARK_VS = `#version 300 es
in vec4 aSpark;      // x, y en px CSS; tamaño en px; vida restante 0..1
uniform vec2 uCanvas;
uniform float uDpr;
out float vLife;
void main() {
  vLife = aSpark.w;
  vec2 ndc = vec2(aSpark.x / uCanvas.x * 2.0 - 1.0, 1.0 - aSpark.y / uCanvas.y * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
  gl_PointSize = aSpark.z * uDpr * (0.4 + 0.6 * vLife);
}`;

const SPARK_FS = `#version 300 es
precision mediump float;
in float vLife;
out vec4 outColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d) * vLife;
  vec3 c = mix(vec3(1.0, 0.32, 0.06), vec3(1.0, 0.85, 0.5), vLife * vLife);
  outColor = vec4(c * a, a * 0.85);
}`;

const WIN = [0.08, 0.12, 0.92, 0.58];
const N = 128;
const SPARKS = 140;

// Ruido de valor con fBm, periódico en 128 px, estirado a 0..1 para que p = 1 queme la carta entera.
function makeNoise() {
  const lattice = (size, seed) => {
    const g = new Float32Array(size * size);
    let s = seed;
    for (let i = 0; i < g.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; g[i] = s / 4294967296; }
    return g;
  };
  const out = new Float32Array(N * N);
  const octaves = [[8, 0.46, 7], [16, 0.26, 13], [32, 0.17, 29], [64, 0.11, 41]];
  for (const [cells, amp, seed] of octaves) {
    const g = lattice(cells, seed);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = (x / N) * cells, fy = (y / N) * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const at = (i, j) => g[((j % cells) * cells) + (i % cells)];
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      out[y * N + x] += (a + (b - a) * sy) * amp;
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const bytes = new Uint8Array(N * N);
  for (let i = 0; i < out.length; i++) bytes[i] = Math.round(((out[i] - lo) / (hi - lo)) * 255);
  return bytes;
}

// Muestreo bilineal con repetición: igual que el sampler LINEAR + REPEAT de la GPU.
function sampleNoise(bytes, u, v) {
  const x = (((u * N - 0.5) % N) + N) % N, y = (((v * N - 0.5) % N) + N) % N;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = (x0 + 1) % N, y1 = (y0 + 1) % N;
  const tx = x - x0, ty = y - y0;
  const a = bytes[y0 * N + x0] + (bytes[y0 * N + x1] - bytes[y0 * N + x0]) * tx;
  const b = bytes[y1 * N + x0] + (bytes[y1 * N + x1] - bytes[y1 * N + x0]) * tx;
  return (a + (b - a) * ty) / 255;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function mountHero(scene) {
  const stage = scene.querySelector(".stage");
  const canvas = scene.querySelector("canvas");
  const slot = scene.querySelector(".card-slot");
  const plate = scene.querySelector(".plate");
  const title = scene.querySelector(".scene-copy");
  const second = scene.querySelector(".scene-second");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stats = (window.__portfolio ??= {}).hero = { drawCalls: 0, framesRendered: 0, textures: 0, textureBytes: 0, compileMs: 0, status: "loading" };

  const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: false, alpha: true, powerPreference: "low-power" });
  if (!gl) { stats.status = "no WebGL 2 (static image)"; return; }

  const t0 = performance.now();
  const program = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  };
  let cardProg, sparkProg;
  try { cardProg = program(CARD_VS, CARD_FS); sparkProg = program(SPARK_VS, SPARK_FS); }
  catch (err) { stats.status = "shader error (static image)"; console.warn(err); return; }
  stats.compileMs = performance.now() - t0;

  const cu = (n) => gl.getUniformLocation(cardProg, n);
  const su = (n) => gl.getUniformLocation(sparkProg, n);

  // Quad de la carta
  const cardVao = gl.createVertexArray();
  gl.bindVertexArray(cardVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
  const aCorner = gl.getAttribLocation(cardProg, "aCorner");
  gl.enableVertexAttribArray(aCorner);
  gl.vertexAttribPointer(aCorner, 2, gl.FLOAT, false, 0, 0);

  // Brasas: un buffer dinámico de 4 floats por chispa
  const sparkData = new Float32Array(SPARKS * 4);
  const sparkVao = gl.createVertexArray();
  gl.bindVertexArray(sparkVao);
  const sparkBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, sparkBuf);
  gl.bufferData(gl.ARRAY_BUFFER, sparkData.byteLength, gl.DYNAMIC_DRAW);
  const aSpark = gl.getAttribLocation(sparkProg, "aSpark");
  gl.enableVertexAttribArray(aSpark);
  gl.vertexAttribPointer(aSpark, 4, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  function texture(unit, source, opts = {}) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (opts.r8) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, N, N, 0, gl.RED, gl.UNSIGNED_BYTE, source);
      stats.textureBytes += N * N;
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      stats.textureBytes += source.naturalWidth * source.naturalHeight * 4;
    }
    const wrap = opts.r8 ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    stats.textures++;
  }

  const noise = makeNoise();
  texture(2, noise, { r8: true });

  gl.useProgram(cardProg);
  gl.uniform1i(cu("uCard"), 0);
  gl.uniform1i(cu("uArt"), 1);
  gl.uniform1i(cu("uNoise"), 2);
  gl.uniform4fv(cu("uWin"), WIN);

  // Brasas: cada una con un punto fijo de la carta y el umbral en el que nace (el ruido en ese punto).
  let seed = 99;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const sparks = Array.from({ length: SPARKS }, () => {
    const u = 0.04 + rnd() * 0.92, v = 0.03 + rnd() * 0.94;
    return { u, v, born: sampleNoise(noise, u * 0.72, v), alive: false, t0: 0, x: 0, y: 0, vx: 0, vy: 0, life: 0, size: 0, lit: false };
  });

  // Estado
  let W = 0, H = 0, dpr = 1;
  let rx = 0, ry = 0, vrx = 0, vry = 0, trx = 0, try_ = 0;
  let raf = 0, last = 0, lastBurn = -1, lastP = -1, live = 0, ready = false;
  const OMEGA = 10, ZETA = 0.55, K = OMEGA * OMEGA, C = 2 * ZETA * OMEGA, STEP = 1 / 120, MAX = 0.3;

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  // Progreso de la escena fijada: 0 arriba, 1 cuando la escena suelta el plató.
  function progress() {
    if (reduce) return 0;
    const r = scene.getBoundingClientRect();
    const span = r.height - innerHeight;
    return span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : 0;
  }

  // La misma proyección que el vertex shader, para colocar las brasas sobre la carta.
  function project(u, v, cx, cy, w, h, ay, ax) {
    let x = (u - 0.5) * w, y = (v - 0.5) * h, z = 0;
    const cY = Math.cos(ay), sY = Math.sin(ay), cX = Math.cos(ax), sX = Math.sin(ax);
    [x, z] = [x * cY + z * sY, -x * sY + z * cY];
    [y, z] = [y * cX - z * sX, y * sX + z * cX];
    const f = 1400, k = f / (f + z);
    return [cx + x * k, cy + y * k];
  }

  function frame(now, dt) {
    const p = progress();
    const burn = smooth(0.22, 0.86, p);

    // Planos a ritmos distintos: plató lento, titular medio, carta rápida.
    if (plate) { plate.style.transform = `translate3d(0, ${(-p * 4).toFixed(2)}%, 0) scale(${(1.04 + p * 0.06).toFixed(4)})`; plate.style.opacity = (1 - 0.72 * smooth(0.4, 0.95, p)).toFixed(3); }
    if (title) { title.style.transform = `translate3d(0, ${(-p * 18).toFixed(2)}vh, 0)`; title.style.opacity = (1 - smooth(0.45, 0.8, p)).toFixed(3); }
    if (second) { const s = smooth(0.62, 0.9, p); second.style.opacity = s.toFixed(3); second.style.transform = `translate3d(0, ${((1 - s) * 4).toFixed(2)}vh, 0)`; }

    const sr = slot.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    const cx = sr.left - cr.left + sr.width / 2;
    const cy = sr.top - cr.top + sr.height / 2 - p * H * 0.08;
    const ay = ry + p * 0.35, ax = rx - p * 0.12;

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(cardProg);
    gl.bindVertexArray(cardVao);
    gl.uniform2f(cu("uCanvas"), W, H);
    gl.uniform2f(cu("uCenter"), cx, cy);
    gl.uniform2f(cu("uSize"), sr.width, sr.height);
    gl.uniform2f(cu("uRot"), ay, ax);
    gl.uniform1f(cu("uFocal"), 1400);
    gl.uniform1f(cu("uBurn"), burn);
    let calls = 0;
    if (burn < 0.999) { gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); calls++; }

    // Brasas: nacen cuando el umbral cruza su punto; al subir, la carta se recompone y se rearman.
    live = 0;
    const t = now / 1000;
    for (const s of sparks) {
      const threshold = -0.075 + (1 + 0.075) * burn;
      if (!s.lit && threshold >= s.born && burn > 0.001) {
        s.lit = true; s.alive = true; s.t0 = t;
        [s.x, s.y] = project(s.u, s.v, cx, cy, sr.width, sr.height, ay, ax);
        s.vx = (rnd() - 0.5) * 60; s.vy = -(50 + rnd() * 120);
        s.life = 0.9 + rnd() * 1.1; s.size = 2.5 + rnd() * 4;
      } else if (s.lit && threshold < s.born - 0.02) { s.lit = false; s.alive = false; }
      if (!s.alive) continue;
      const age = t - s.t0;
      if (age > s.life) { s.alive = false; continue; }
      s.vx += Math.sin(t * 3 + s.u * 40) * 30 * dt;
      s.vy -= 40 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      sparkData.set([s.x, s.y, s.size, 1 - age / s.life], live * 4);
      live++;
    }
    if (live) {
      gl.useProgram(sparkProg);
      gl.bindVertexArray(sparkVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, sparkBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, sparkData, 0, live * 4);
      gl.uniform2f(su("uCanvas"), W, H);
      gl.uniform1f(su("uDpr"), dpr);
      gl.drawArrays(gl.POINTS, 0, live);
      calls++;
    }
    gl.bindVertexArray(null);
    stats.drawCalls = calls;
    stats.framesRendered++;
    lastBurn = burn; lastP = p;
  }

  function tick(now) {
    let dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    const fdt = dt;
    while (dt > 1e-6) {
      const h = Math.min(STEP, dt);
      vry += (K * (try_ - ry) - C * vry) * h; ry += vry * h;
      vrx += (K * (trx - rx) - C * vrx) * h; rx += vrx * h;
      dt -= h;
    }
    frame(now, fdt);
    const springing = Math.abs(try_ - ry) > 1e-4 || Math.abs(trx - rx) > 1e-4 || Math.abs(vry) > 1e-4 || Math.abs(vrx) > 1e-4;
    const scrolling = Math.abs(progress() - lastP) > 1e-5;
    if (springing || scrolling || live) { raf = requestAnimationFrame(tick); stats.status = "animating"; }
    else { raf = 0; last = 0; stats.status = "idle: 0 frames/s"; }
  }
  const wake = () => { if (ready && !raf) raf = requestAnimationFrame(tick); };

  function aim(e) {
    const r = slot.getBoundingClientRect();
    const nx = ((e.clientX - (r.left + r.width / 2)) / (r.width * 1.2));
    const ny = ((e.clientY - (r.top + r.height / 2)) / (r.height * 1.2));
    try_ = Math.max(-1, Math.min(1, nx)) * MAX;
    trx = -Math.max(-1, Math.min(1, ny)) * MAX;
    wake();
  }
  const rest = () => { try_ = 0; trx = 0; wake(); };

  const load = (src) => new Promise((res, rej) => { const i = new Image(); i.decoding = "async"; i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const fallback = slot.querySelector("img");
  Promise.all([load(fallback.currentSrc || fallback.src), load(scene.dataset.art)]).then(([cardImg, artImg]) => {
    texture(0, cardImg);
    texture(1, artImg);
    resize();
    ready = true;
    frame(performance.now(), 0);
    scene.classList.add("gl-ready");
    stats.status = "idle: 0 frames/s";
    new ResizeObserver(() => { resize(); frame(performance.now(), 0); }).observe(canvas);
    addEventListener("scroll", wake, { passive: true });
    if (reduce) return;
    stage.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" || e.buttons) aim(e); });
    stage.addEventListener("pointerdown", aim);
    stage.addEventListener("pointerleave", rest);
    stage.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") rest(); });
    stage.addEventListener("pointercancel", rest);
    // Un balanceo al llegar, para que se vea que la carta responde.
    setTimeout(() => { if (try_ || trx) return; try_ = 0.22; trx = 0.06; wake(); setTimeout(() => { try_ = -0.12; trx = -0.04; wake(); setTimeout(rest, 600); }, 650); }, 900);
  }).catch((err) => { stats.status = "texture error (static image)"; console.warn(err); });

  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); scene.classList.remove("gl-ready"); stats.status = "context lost (static image)"; });
}
