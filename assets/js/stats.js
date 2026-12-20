// Overlay de estadísticas: la web se mide a sí misma, como el overlay F1 de Card Arena.
// Mismo diseño que el del juego: los contadores se leen cada frame en un ring buffer de 180,
// el texto se reconstruye 4 veces por segundo y la gráfica es un solo canvas.
// Cerrado no mide nada (ni rAF ni observers caros): solo quedan los PerformanceObserver pasivos.
// Lo que el navegador no expone sale como "n/a", nunca como un 0 engañoso.

const N = 180;
const frames = new Float32Array(N);
let head = 0, filled = 0, lastT = 0, raf = 0, textTimer = 0, open = false;

// Métricas pasivas desde la carga (buffered), baratas y siempre activas.
const vitals = { lcp: null, cls: 0, longTasks: 0, longTaskMs: 0 };
const observe = (type, cb) => { try { new PerformanceObserver((l) => l.getEntries().forEach(cb)).observe({ type, buffered: true }); return true; } catch { return false; } };
const hasLcp = observe("largest-contentful-paint", (e) => { vitals.lcp = e.startTime; });
const hasCls = observe("layout-shift", (e) => { if (!e.hadRecentInput) vitals.cls += e.value; });
const hasLong = observe("longtask", (e) => { vitals.longTasks++; vitals.longTaskMs += e.duration; });

const fmtKB = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${Math.round(b / 1024)} KB`);

function weight() {
  const nav = performance.getEntriesByType("navigation")[0];
  const res = performance.getEntriesByType("resource");
  const byType = {};
  let transfer = nav?.transferSize ?? 0, decoded = nav?.decodedBodySize ?? 0, cached = 0, opaque = 0;
  for (const r of res) {
    const t = r.initiatorType === "img" || /\.(avif|webp|png|jpe?g)(\?|$)/.test(r.name) ? "img"
      : /\.woff2?(\?|$)/.test(r.name) ? "font" : r.initiatorType === "css" || r.name.endsWith(".css") ? "css"
      : r.initiatorType === "script" || /\.m?js(\?|$)/.test(r.name) ? "js" : "other";
    byType[t] = (byType[t] ?? 0) + (r.transferSize || r.encodedBodySize || 0);
    transfer += r.transferSize;
    decoded += r.decodedBodySize;
    if (r.transferSize === 0 && r.decodedBodySize > 0) cached++;
    if (r.transferSize === 0 && r.decodedBodySize === 0) opaque++;
  }
  return { transfer, decoded, requests: res.length + 1, byType, cached, opaque };
}

// Tamaño real del archivo: con srcset en w, naturalWidth viene dividido por la densidad elegida.
function intrinsic(img) {
  const src = img.currentSrc;
  const sets = [img.srcset, ...[...(img.parentElement?.querySelectorAll("source") ?? [])].map((s) => s.srcset)].filter(Boolean).join(",");
  for (const part of sets.split(",")) {
    const [u, d] = part.trim().split(/\s+/);
    if (d?.endsWith("w") && src.endsWith(u.replace(/^(\.\.\/)+|^\.\//, ""))) { const w = parseInt(d); return [w, Math.round((w * img.naturalHeight) / img.naturalWidth)]; }
  }
  return [img.naturalWidth, img.naturalHeight];
}

function imagesProbe() {
  let px = 0, count = 0, oversized = 0;
  for (const img of document.images) {
    if (!img.complete || !img.naturalWidth) continue;
    count++;
    const [iw, ih] = intrinsic(img);
    px += iw * ih;
    const r = img.getBoundingClientRect();
    if (r.width && iw / (r.width * devicePixelRatio) > 1.6) oversized++;
  }
  return { count, bytes: px * 4, oversized };
}

let el, graph, gctx, toggle;

function build() {
  toggle = document.createElement("button");
  toggle.className = "stats-toggle";
  toggle.type = "button";
  toggle.setAttribute("aria-pressed", "false");
  toggle.setAttribute("aria-controls", "stats");
  toggle.innerHTML = `<span>Stats</span><span class="label-long">· measure this page</span><kbd>F1</kbd>`;
  toggle.addEventListener("click", () => set(!open));

  el = document.createElement("section");
  el.className = "stats";
  el.id = "stats";
  el.hidden = true;
  el.setAttribute("aria-label", "Live page statistics");
  el.innerHTML = `
    <h2><span>Page stats · live</span><span data-k="fps">–</span></h2>
    <dl>
      <dt>Frame ms avg/min/max</dt><dd data-k="frame">–</dd>
    </dl>
    <canvas width="600" height="68" aria-hidden="true"></canvas>
    <div class="group"><dl>
      <dt>Transferred</dt><dd data-k="transfer">–</dd>
      <dt>Decoded</dt><dd data-k="decoded">–</dd>
      <dt>Requests</dt><dd data-k="requests">–</dd>
      <dt>img/font/css/js KB</dt><dd data-k="split">–</dd>
    </dl></div>
    <div class="group"><dl>
      <dt>LCP</dt><dd data-k="lcp">–</dd>
      <dt>CLS</dt><dd data-k="cls">–</dd>
      <dt>Long tasks</dt><dd data-k="long">–</dd>
      <dt>DOM nodes</dt><dd data-k="dom">–</dd>
      <dt>JS heap</dt><dd data-k="heap">–</dd>
    </dl></div>
    <div class="group"><dl>
      <dt>Images decoded</dt><dd data-k="imgs">–</dd>
      <dt>Hero WebGL</dt><dd data-k="gl">–</dd>
      <dt>Hero draw calls</dt><dd data-k="dc">–</dd>
      <dt>Hero textures</dt><dd data-k="tex">–</dd>
      <dt>Shader compile</dt><dd data-k="compile">–</dd>
      <dt>This overlay</dt><dd data-k="self">–</dd>
    </dl></div>
    <p class="foot">Image tags: rendered size, file weight and texels per screen pixel. Amber means the file is more than 1.6× larger than it is drawn. F1 or Esc to close.</p>`;
  graph = el.querySelector("canvas");
  gctx = graph.getContext("2d");
  document.body.append(toggle, el);
}

function loop(t) {
  if (lastT) { frames[head] = t - lastT; head = (head + 1) % N; filled = Math.min(N, filled + 1); }
  lastT = t;
  raf = requestAnimationFrame(loop);
}

function drawGraph() {
  const w = graph.width, h = graph.height;
  gctx.clearRect(0, 0, w, h);
  gctx.strokeStyle = "rgba(255,255,255,0.18)";
  const y16 = h - (16.7 / 50) * h;
  gctx.beginPath(); gctx.moveTo(0, y16); gctx.lineTo(w, y16); gctx.stroke();
  gctx.strokeStyle = "#ff2bd6";
  gctx.lineWidth = 2;
  gctx.beginPath();
  for (let i = 0; i < filled; i++) {
    const v = frames[(head - filled + i + N) % N];
    const x = (i / (N - 1)) * w, y = h - Math.min(1, v / 50) * h;
    i ? gctx.lineTo(x, y) : gctx.moveTo(x, y);
  }
  gctx.stroke();
}

let selfCost = 0;
function text() {
  const t0 = performance.now();
  const q = (k) => el.querySelector(`[data-k="${k}"]`);
  if (filled > 10) {
    let sum = 0, min = Infinity, max = 0;
    for (let i = 0; i < filled; i++) { const v = frames[i]; sum += v; min = Math.min(min, v); max = Math.max(max, v); }
    const avg = sum / filled;
    q("fps").textContent = `${Math.round(1000 / avg)} fps`;
    q("frame").textContent = `${avg.toFixed(1)} / ${min.toFixed(1)} / ${max.toFixed(1)}`;
  }
  const w = weight();
  q("transfer").textContent = w.cached === w.requests - 1 && w.transfer < 2048 ? "from cache" : fmtKB(w.transfer);
  q("decoded").textContent = fmtKB(w.decoded);
  q("requests").textContent = `${w.requests}${w.cached ? ` (${w.cached} cached)` : ""}`;
  q("split").textContent = ["img", "font", "css", "js"].map((k) => Math.round((w.byType[k] ?? 0) / 1024)).join(" / ");
  q("lcp").textContent = hasLcp && vitals.lcp != null ? `${Math.round(vitals.lcp)} ms` : "n/a";
  q("cls").textContent = hasCls ? vitals.cls.toFixed(3) : "n/a";
  q("long").textContent = hasLong ? `${vitals.longTasks} (${Math.round(vitals.longTaskMs)} ms)` : "n/a";
  q("dom").textContent = document.getElementsByTagName("*").length;
  q("heap").textContent = performance.memory ? fmtKB(performance.memory.usedJSHeapSize) : "n/a";
  const im = imagesProbe();
  q("imgs").textContent = `${im.count} · ${fmtKB(im.bytes)} RGBA${im.oversized ? ` · ${im.oversized} oversized` : ""}`;
  const hero = window.__portfolio?.hero;
  q("gl").textContent = hero ? hero.status : "not on this page";
  q("dc").textContent = hero ? `${hero.drawCalls} · ${hero.framesRendered} frames total` : "n/a";
  q("tex").textContent = hero && hero.textures ? `${hero.textures} · ${fmtKB(hero.textureBytes)}` : "n/a";
  q("compile").textContent = hero && hero.textures ? `${hero.compileMs.toFixed(1)} ms` : "n/a";
  drawGraph();
  probes();
  q("self").textContent = `${Math.round(selfCost * 1000)} µs × 4/s`;
  selfCost = performance.now() - t0;
}

// Etiquetas sobre cada imagen visible: tamaño dibujado, peso del archivo y texels por píxel de pantalla.
let layer;
function probes() {
  layer?.remove();
  layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  const sizes = new Map(performance.getEntriesByType("resource").map((r) => [r.name, r.encodedBodySize || r.transferSize]));
  const dpr = devicePixelRatio || 1;
  for (const img of document.images) {
    const r = img.getBoundingClientRect();
    if (!img.complete || !img.naturalWidth || r.width < 40 || r.bottom < 0 || r.top > innerHeight || getComputedStyle(img).visibility === "hidden" || +getComputedStyle(img.parentElement).opacity === 0) continue;
    const [iw, ih] = intrinsic(img);
    const ratio = iw / (r.width * dpr);
    const bytes = sizes.get(img.currentSrc);
    const ext = (img.currentSrc.match(/\.(\w+)(\?|$)/) || [])[1] || "";
    const over = ratio > 1.6;
    const box = document.createElement("div");
    box.className = `probe-box${over ? " oversized" : ""}`;
    Object.assign(box.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    const tag = document.createElement("div");
    tag.className = `probe-tag${over ? " oversized" : ""}`;
    tag.textContent = `${iw}×${ih} → ${Math.round(r.width)}×${Math.round(r.height)} · ${bytes ? fmtKB(bytes) : "?"} ${ext} · ${ratio.toFixed(2)} texel/px`;
    Object.assign(tag.style, { position: "fixed", left: `${Math.max(4, r.left + 6)}px`, top: `${Math.max(4, r.top + 6)}px` });
    layer.append(box, tag);
  }
  document.body.append(layer);
}

function set(on) {
  open = on;
  el.hidden = !on;
  toggle.setAttribute("aria-pressed", String(on));
  if (on) {
    filled = 0; head = 0; lastT = 0;
    raf = requestAnimationFrame(loop);
    text();
    textTimer = setInterval(text, 250);
    addEventListener("scroll", onScroll, { passive: true });
  } else {
    cancelAnimationFrame(raf);
    clearInterval(textTimer);
    removeEventListener("scroll", onScroll);
    layer?.remove();
  }
}
let scrollQueued = false;
function onScroll() { if (!scrollQueued) { scrollQueued = true; requestAnimationFrame(() => { scrollQueued = false; probes(); }); } }

export function mountStats() {
  build();
  addEventListener("keydown", (e) => {
    if (e.key === "F1" || (e.key === "`" && !e.target.closest("input, textarea"))) { e.preventDefault(); set(!open); }
    else if (e.key === "Escape" && open) set(false);
  });
  window.__portfolio ??= {};
  window.__portfolio.stats = { open: () => set(true), close: () => set(false), weight };
}
