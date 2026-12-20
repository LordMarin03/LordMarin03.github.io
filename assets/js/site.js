// Comportamiento común. Todo es mejora progresiva: sin JS, la página se lee entera.
import { mountStats } from "./stats.js";

document.documentElement.classList.add("js");
mountStats();

// Plató de la home: carta WebGL con foil, disolución con el scroll y brasas.
const scene = document.querySelector(".scene");
if (scene) import("./hero.js").then((m) => m.mountHero(scene));

// Comparadores antes / después: un <input type=range> invisible da teclado y lector de pantalla gratis.
for (const cmp of document.querySelectorAll(".compare")) {
  const range = cmp.querySelector("input[type=range]");
  const set = (v) => cmp.style.setProperty("--pos", `${v}%`);
  range.addEventListener("input", () => set(range.value));
  range.addEventListener("pointerdown", () => cmp.classList.add("dragging"));
  addEventListener("pointerup", () => cmp.classList.remove("dragging"));
  set(range.value);
}

// Índice de piezas: la vista previa sigue al foco o al puntero (sin retardo entre filas).
const preview = document.querySelector(".preview");
if (preview) {
  const pics = [...preview.querySelectorAll("picture")];
  const cap = preview.querySelector("p");
  const links = [...document.querySelectorAll(".index li a")];
  const show = (i) => {
    pics.forEach((p, j) => p.classList.toggle("on", j === i));
    links.forEach((a, j) => a.classList.toggle("is-active", j === i));
    if (cap) cap.textContent = links[i].dataset.caption ?? "";
  };
  links.forEach((a, i) => { a.addEventListener("pointerenter", () => show(i)); a.addEventListener("focus", () => show(i)); });
  show(0);
}

// Tira lateral: botones que avanzan una figura (el scroll nativo sigue funcionando).
const rail = document.querySelector(".rail");
if (rail) {
  const step = () => rail.querySelector("figure").getBoundingClientRect().width + 24;
  document.querySelector("[data-rail=prev]")?.addEventListener("click", () => rail.scrollBy({ left: -step(), behavior: "smooth" }));
  document.querySelector("[data-rail=next]")?.addEventListener("click", () => rail.scrollBy({ left: step(), behavior: "smooth" }));
}

// Folio de la página de proyecto: capítulo actual en el margen.
const folio = document.querySelector(".folio");
if (folio) {
  const now = folio.querySelector(".now");
  const links = new Map([...folio.querySelectorAll("a")].map((a) => [a.hash.slice(1), a]));
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      links.forEach((a) => a.removeAttribute("aria-current"));
      const a = links.get(e.target.id);
      if (a) { a.setAttribute("aria-current", "true"); now.textContent = a.dataset.folio ?? a.textContent; }
    }
  }, { rootMargin: "-30% 0px -65% 0px" });
  document.querySelectorAll(".chapter[id]").forEach((c) => io.observe(c));
}

// Animaciones bajo demanda: el póster estático (AVIF, ~15 KB) se cambia por el WebP animado
// (300–1400 KB) solo cuando el clip está a la vista, o al pasar el ratón en las fichas.
// Con reduced motion nunca se cargan.
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const play = (host) => {
  if (calm || host.dataset.playing) return;
  host.dataset.playing = "1";
  const img = new Image();
  img.alt = "";
  img.decoding = "async";
  img.src = host.dataset.anim;
  img.className = "anim-frame";
  img.onload = () => host.classList.add("is-playing");
  host.append(img);
};
const animIO = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { play(e.target); animIO.unobserve(e.target); }
}, { threshold: 0.6 });
document.querySelectorAll(".frame[data-anim]").forEach((f) => animIO.observe(f));
document.querySelectorAll(".anim[data-anim]").forEach((a) => {
  const host = a.closest("a, figure") ?? a;
  ["pointerenter", "focusin"].forEach((ev) => host.addEventListener(ev, () => play(a), { once: true }));
});

// Fachada de la demo: no se descarga nada hasta que se pulsa (son ~16 MB comprimidos).
for (const demo of document.querySelectorAll(".demo[data-src]")) {
  demo.querySelector("button")?.addEventListener("click", () => {
    const f = document.createElement("iframe");
    f.src = demo.dataset.src;
    f.title = demo.dataset.title ?? "Playable demo";
    f.allow = "fullscreen; gamepad";
    demo.querySelector(".demo-cta").remove();
    demo.append(f);
    f.focus();
  });
}

// Pie: peso real de esta carga (Resource Timing). Si todo vino de caché, se dice.
const live = document.querySelector("[data-live-weight]");
if (live) {
  addEventListener("load", () => setTimeout(() => {
    const w = window.__portfolio.stats.weight();
    live.textContent = w.transfer > 2048 ? `${Math.round(w.transfer / 1024)} KB in ${w.requests} requests` : `${w.requests} requests, served from your cache`;
  }, 600));
}

// Revelado de la obra a sangre: una sola vez, al entrar (clip-path, en el compositor).
const revealIO = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("is-in"); revealIO.unobserve(e.target); }
}, { threshold: 0.2 });
document.querySelectorAll("[data-reveal]").forEach((el) => revealIO.observe(el));

// Cifra a tamaño cartel: 75 baja a 29 una vez, con ease-out (los dos números son reales).
for (const el of document.querySelectorAll("[data-count-from]")) {
  if (calm) continue;
  const from = +el.dataset.countFrom, to = +el.dataset.countTo;
  el.textContent = from;
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    const t0 = performance.now(), dur = 1100;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur), ease = 1 - Math.pow(1 - k, 4);
      el.textContent = Math.round(from + (to - from) * ease);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, { threshold: 0.6 });
  io.observe(el);
}

// Díptico: el asa hace un barrido corto la primera vez que se ve, para enseñar que se arrastra.
for (const cmp of document.querySelectorAll(".compare[data-sweep]")) {
  if (calm) continue;
  const range = cmp.querySelector("input[type=range]");
  let touched = false;
  range.addEventListener("pointerdown", () => { touched = true; }, { once: true });
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    const keys = [[0, 50], [700, 18], [1500, 72], [2200, 50]];
    const t0 = performance.now();
    const step = (now) => {
      if (touched) return;
      const t = now - t0;
      let i = 0; while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
      const [ta, va] = keys[i], [tb, vb] = keys[i + 1];
      const k = Math.min(1, Math.max(0, (t - ta) / (tb - ta))), e2 = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const v = va + (vb - va) * e2;
      range.value = v; cmp.style.setProperty("--pos", v + "%");
      if (t < keys[keys.length - 1][0]) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, { threshold: 0.7 });
  io.observe(cmp);
}
