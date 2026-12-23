import * as declared from "./decisions.js";
import { createSound } from "./sound.js";
import { cutSeal, paintStone } from "./seal.js";
import { createWater } from "./water.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const root = document.documentElement;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(`yohaku.${key}`)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(`yohaku.${key}`, JSON.stringify(value)); } catch { /* private window */ } },
};

/* ---------- the page's own decisions ---------- */

const EXTRA = {
  "site.music": { question: "Should music play before anybody asks for it?", assumed: declared.music, choices: [true, false], line: 8 },
  "site.paper": { question: "What colour is the paper this page is printed on?", assumed: declared.paper, choices: ["white", "indigo"], line: 16 },
  "site.water": { question: "May the ink move while somebody is reading?", assumed: declared.water, choices: ["moving", "still"], line: 24 },
};
const saved = store.get("answers") ?? {};
const answers = Object.fromEntries(Object.entries(EXTRA).map(([id, extra]) => {
  const kept = saved[id] ?? {};
  return [id, { value: extra.choices.includes(kept.value) ? kept.value : extra.assumed, approval: kept.approval ?? null }];
}));
const statusOf = (answer) => !answer.approval ? "provisional" : answer.approval.value === answer.value ? "approved" : "stale";
let labouring = false; // set when even the softest picture is too slow to move
const moving = () => !labouring && answers["site.water"].value === "moving" && !calm.matches;

/* ---------- sound ---------- */

const soundButton = $("#sound");
const sound = createSound({
  onChange(state) {
    soundButton.dataset.state = state;
    soundButton.setAttribute("aria-pressed", String(state === "on"));
    $("span", soundButton).textContent = state === "on" ? "Sound on" : state === "off" ? "Sound off" : "Sound";
    soundButton.title = state === "waiting" ? "Your browser starts sound at your first click or key press" : "";
  },
});
soundButton.dataset.state = "waiting";
sound.wanted = answers["site.music"].value && store.get("muted") !== true;
if (!sound.wanted) sound.stop();
sound.setOpen(0.52, 0);
soundButton.addEventListener("click", () => {
  sound.toggle();
  store.set("muted", !sound.wanted);
});
// If the browser holds the music back, the first real gesture anywhere lets it in.
for (const type of ["pointerdown", "pointerup", "keydown", "click"]) {
  addEventListener(type, (event) => {
    if (sound.state !== "waiting" || !sound.wanted || soundButton.contains(event.target)) return;
    sound.start();
  }, { capture: true, passive: true });
}

/* ---------- the water ---------- */

const sections = $$("[data-paper]");
const SLOPES = [0, -0.05, 0.045, -0.035, 0.05, -0.045, 0.035, -0.03];

// [x, y, radius, rings, tint, strength]. x and y are fractions of the sheet, radius of its short side.
// Later drops push earlier ones, as they would on water.
const MARBLING = {
  top: [[.62, .5, .5, 15, 0, 1], [.12, .22, .42, 13, 0, 1], [.92, .96, .5, 14, 0, 1], [.36, .84, .4, 12, 0, 1], [.95, .1, .36, 11, 0, 1], [.7, .42, .4, 13, 0, 1], [.02, .78, .34, 10, 0, 1], [.4, .1, .3, 9, 1, .9], [.8, .7, .3, 9, 0, 1], [.52, .55, .12, 4, 2, .9]],
  guess: [[.86, .26, .5, 15, 0, .95], [.97, .08, .28, 9, 0, .9], [.7, .15, .2, 7, 1, .8], [.08, .86, .42, 12, 0, .9], [.2, .97, .22, 7, 0, .85]],
  trace: [[.88, .16, .46, 14, 0, .95], [.7, .04, .24, 8, 0, .85], [.99, .42, .3, 9, 0, .8], [.03, .66, .28, 8, 0, .8], [.92, .9, .38, 11, 0, .85]],
  seal: [[.14, .86, .52, 15, 0, .92], [.36, .97, .26, 8, 0, .85], [.02, .5, .2, 6, 2, .85], [.99, .04, .4, 11, 0, .85], [.96, .93, .24, 7, 0, .8]],
  trial: [[.88, .2, .5, 15, 0, .95], [.62, .03, .22, 7, 1, .8], [.99, .55, .24, 7, 0, .85], [.05, .98, .34, 9, 0, .85]],
  yours: [[.12, .2, .48, 15, 0, .92], [.32, .04, .24, 8, 0, .85], [.0, .48, .26, 8, 1, .75], [.97, .9, .42, 12, 0, .9], [.8, .99, .2, 6, 0, .8]],
  start: [[.84, .2, .5, 15, 0, .95], [.64, .03, .22, 7, 0, .85], [.99, .5, .26, 8, 0, .8], [.44, .97, .32, 9, 0, .85]],
};

let water = null;
let boxes = [];
let voids = [], glyphs = [];
const planted = [];  // drops that belong to a sheet
const live = [];     // drops from the music, the pointer and the seal
let heroFill = 0;
let heroOpen = false;
let time = 0;
let dirty = true;

const rgb = (hex) => { const n = parseInt(hex.trim().slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

function measure() {
  const y = scrollY;
  boxes = sections.map((section, i) => {
    const r = section.getBoundingClientRect();
    const style = getComputedStyle(section);
    const old = boxes[i];
    const target = { paper: rgb(style.getPropertyValue("--paper")), ink: rgb(style.getPropertyValue("--mark")) };
    return { section, top: r.top + y, height: r.height, target, paper: old?.paper ?? [...target.paper], ink: old?.ink ?? [...target.ink], seen: old?.seen ?? 0 };
  });
  // offset* ignores the reveal transforms, which the clear drops must not follow.
  const place = (element) => {
    let x = 0, top = 0;
    for (let e = element; e; e = e.offsetParent) { x += e.offsetLeft; top += e.offsetTop; }
    return { x, top, w: element.offsetWidth, h: element.offsetHeight };
  };
  voids = $$("[data-void]").map((element) => {
    const { x, top, w, h } = place(element), pad = Number(element.dataset.void);
    const old = voids.find((v) => v.element === element);
    return { element, box: [x + w / 2, top + h / 2, w / 2 + pad, h / 2 + pad], half: old?.half ?? h / 2 + pad, open: old?.open ?? 0, shown: old?.shown ?? false };
  });
  glyphs = $$(".glyph").map((element) => {
    const r = element.getBoundingClientRect();
    const old = glyphs.find((g) => g.element === element);
    // The atlas leaves a margin round each character.
    return { element, box: [r.left + r.width / 2, r.top + y + r.height / 2, r.width / 0.76, Number(element.dataset.glyph)], open: old?.open ?? 0, shown: old?.shown ?? false };
  });
  dirty = true;
}

function plant() {
  sections.forEach((section, paper) => {
    (MARBLING[section.id] ?? []).forEach(([x, y, r, rings, tint, strength], i) => {
      planted.push({ section, paper, x, y, size: r, rings, tint, strength, seed: paper * 1.31 + i * 0.37 + 0.11, i, r: 0, born: 0 });
    });
  });
}

/** A drop that falls while you watch. Positions are on the page, not the screen. */
function drip(x, y, { size = 46, rings = 3, tint = 0, strength = 0.9, life = 5200, grow = 1300 } = {}) {
  if (!water || calm.matches) return;
  const paper = Math.max(0, boxes.findLastIndex((b, i) => y >= b.top + SLOPES[i % SLOPES.length] * (x - innerWidth / 2)));
  if (sections[paper].id === "blank") return; // the last sheet stays empty
  if (live.length > 6) live.shift();
  live.push({ x, y, size, rings, tint, strength, life, grow, paper, seed: Math.random() * 9, born: performance.now() });
  dirty = true;
}

const pointer = { x: -999, y: -999, tx: -999, ty: -999, r: 0, inside: false, moved: 0 };
addEventListener("pointermove", (event) => {
  if (event.pointerType === "touch" && !event.isPrimary) return;
  if (!pointer.inside) { pointer.x = event.clientX; pointer.y = event.clientY; pointer.r = 0; }
  pointer.moved += Math.hypot(event.clientX - pointer.tx, event.clientY - pointer.ty);
  Object.assign(pointer, { tx: event.clientX, ty: event.clientY, inside: true });
  dirty = true;
}, { passive: true });
root.addEventListener("pointerleave", () => { pointer.inside = false; });
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, (event) => { if (event.pointerType === "touch") pointer.inside = false; }, { passive: true });
$("main").addEventListener("pointerdown", (event) => {
  if (!event.target.matches("section:not(#blank), .big, .sheets, .questions, .glyph")) return;
  drip(event.clientX, event.clientY + scrollY, { size: 70 + Math.random() * 60, rings: 5, life: 9000, tint: Math.random() > 0.8 ? 1 : 0 });
  sound.drop(4 + Math.round((1 - event.clientY / innerHeight) * 7), 0.2, (event.clientX / innerWidth) * 2 - 1);
});

const ease = (t) => 1 - (1 - clamp(t)) ** 4;
let last = 0, slow = 0, frames = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const gap = now - last;
  last = now;
  const step = Math.min(gap, 50);
  const y = scrollY, h = water.height, w = water.width;
  const wantsMotion = moving();
  if (wantsMotion) time += step;

  if (sound.plucked(now) && wantsMotion && heroOpen) {
    drip((0.06 + Math.random() * 0.88) * w, y + (0.12 + Math.random() * 0.8) * h, { size: 22 + Math.random() * 44, rings: 2 + Math.floor(Math.random() * 2), life: 3400 });
  }

  // Anything still changing keeps the canvas drawing. When all is still, it rests.
  let busy = wantsMotion;
  const toward = (item, key, to, rate) => {
    const d = to - item[key];
    if (Math.abs(d) < 0.001) { item[key] = to; return; }
    item[key] += d * (calm.matches ? 1 : 1 - Math.exp(-step / rate));
    busy = true;
  };

  const papers = boxes.map((box, i) => {
    for (const key of ["paper", "ink"]) for (let c = 0; c < 3; c++) toward(box[key], c, box.target[key][c], 420);
    return { paper: box.paper, ink: box.ink, edge: [box.top - y, SLOPES[i % SLOPES.length], i * 0.137 + 0.05, 1] };
  });

  const drops = [];
  for (const drop of planted) {
    const box = boxes[drop.paper];
    const visible = box.top < y + h * 1.1 && box.top + box.height > y - h * 0.1;
    if (visible && !drop.born && (drop.paper > 0 || heroFill > drop.i)) drop.born = now + (drop.paper > 0 ? drop.i * 170 : 0);
    if (!drop.born || !visible) continue;
    const unit = Math.min(Math.max(w, h * 0.72), 1500);
    const grown = calm.matches ? 1 : ease((now - drop.born) / (drop.paper > 0 ? 3400 : 2200));
    if (grown < 1) busy = true;
    drops.push({ x: drop.x * w, y: box.top + drop.y * box.height - y, r: grown * drop.size * unit, paper: drop.paper, rings: drop.rings, seed: drop.seed, tint: drop.tint, strength: drop.strength });
  }
  for (let i = live.length - 1; i >= 0; i--) {
    const drop = live[i], age = now - drop.born;
    if (age > drop.life) { live.splice(i, 1); dirty = true; continue; }
    busy = true;
  }
  for (const drop of live) {
    const age = now - drop.born, fade = clamp((drop.life - age) / (drop.life * 0.55));
    drops.push({ x: drop.x, y: drop.y - y, r: drop.size * ease(age / drop.grow) * (drop.keep ? 1 : fade ** 0.5), paper: drop.paper, rings: drop.rings, seed: drop.seed, tint: drop.tint, strength: drop.strength * fade });
  }

  const near = (box, margin) => box[1] + box[3] + margin > y && box[1] - box[3] - margin < y + h;
  const openVoids = [];
  for (const v of voids) {
    if (v.shown) toward(v, "open", 1, 380);
    // A block that grows widens its clearing gradually, downward from its top edge.
    toward(v, "half", v.box[3], 420);
    if (v.open && near(v.box, 200)) openVoids.push({ box: [v.box[0], v.box[1] - v.box[3] + v.half - y, v.box[2], v.half], open: v.open });
  }
  const openGlyphs = [];
  for (const g of glyphs) {
    if (g.shown) toward(g, "open", 1, 620);
    if (g.open && g.box[1] + g.box[2] / 2 > y && g.box[1] - g.box[2] / 2 < y + h) openGlyphs.push({ box: [g.box[0], g.box[1] - y, g.box[2], g.box[3]], open: g.open });
  }

  // Stillness makes space: the longer the pointer rests, the wider the ink draws back.
  pointer.moved *= Math.exp(-step / 260);
  pointer.x += (pointer.tx - pointer.x) * (1 - Math.exp(-step / 70));
  pointer.y += (pointer.ty - pointer.y) * (1 - Math.exp(-step / 70));
  const rest = clamp(1 - pointer.moved / 160);
  toward(pointer, "r", pointer.inside && heroOpen ? 16 + rest * 84 : 0, pointer.inside && rest > 0.5 ? 900 : 260);

  if (busy || dirty || y !== frame.y) {
    dirty = false;
    frame.y = y;
    water.draw({ time, scroll: y, drops, voids: openVoids, glyphs: openGlyphs, papers, wet: [0.05, 0.5, 0.58], seal: [0.81, 0.22, 0.12], pointer: [pointer.x, pointer.y, calm.matches ? 0 : pointer.r] });
    // About fifteen slow frames in a row and the picture gets a little softer.
    if (++frames > 10 && gap < 2000) {
      slow = slow * 0.92 + (gap > 27 ? 1 : 0) * 0.08;
      if (slow > 0.7) { slow = 0; frames = 0; if (!water.lower() && gap > 80) labouring = true; dirty = true; }
    }
  }
}

/* ---------- opening spaces as they come into view ---------- */

const watcher = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    watcher.unobserve(target);
    const space = voids.find((v) => v.element === target) ?? glyphs.find((g) => g.element === target);
    if (space) space.shown = true;
    if (!target.matches(".glyph")) setTimeout(() => target.classList.add("in"), water && !calm.matches ? 260 : 0);
    if (target.matches("h2, .glyph") || target.querySelector?.("h2")) sound.drop(3 + sections.indexOf(target.closest("section")), 0.12);
    if (target.id === "sheets" || target.closest("#sheets")) setTimeout(() => traced || trace("isActive"), 1500);
    dirty = true;
  }
}, { rootMargin: "0px 0px -14% 0px", threshold: 0.12 });

const heroParts = $$("#top [data-void], #top .glyph");
function watch() {
  for (const element of $$("[data-void], .glyph, .deed, .question-card")) if (!heroParts.includes(element)) watcher.observe(element);
}

// The header takes its colours from the sheet under it.
function tintHeader() {
  const at = boxes.findLast((b) => b.top <= scrollY + 34) ?? boxes[0];
  if (!at) return;
  const style = getComputedStyle(at.section);
  root.style.setProperty("--bar", style.getPropertyValue("--ink"));
  root.style.setProperty("--bar-paper", style.getPropertyValue("--paper"));
}
addEventListener("scroll", tintHeader, { passive: true });

/* ---------- 1. find the guess ---------- */

const guessCode = $("#guess-code");
$(".lines").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || guessCode.classList.contains("told")) return;
  const right = "guess" in button.dataset;
  button.classList.add("picked");
  $$("button", guessCode).forEach((b) => { b.disabled = true; });
  $("#verdict").textContent = right
    ? "Right, but it was one chance in five. Nothing in the code told you."
    : `A person chose ${button.dataset.name}. The guess was SESSION_TTL, and nothing in the code told you.`;
  guessCode.classList.add("told");
  setTimeout(() => $("#declared").scrollIntoView({ block: "nearest", behavior: calm.matches ? "auto" : "smooth" }), 500);
  sound.tap();
  const line = $("[data-guess]", guessCode).getBoundingClientRect();
  setTimeout(() => { sound.drop(7, 0.2); drip(line.left - 60, line.top + scrollY, { size: 120, rings: 6, tint: 1, life: 6000 }); }, 420);
});

/* ---------- 2. follow it ---------- */

const PATHS = {
  login: {
    nodes: ["n-decl", "n-ttl", '[data-trace="login"]'],
    out: "src/sessions.ts:8  login -> sessionTtl -> auth.session-ttl",
    say: "login adds the guess to the clock. Whoever calls it inherits the guess.",
  },
  isActive: {
    nodes: ["n-decl", "n-ttl", "n-expires", "n-field", '[data-trace="isActive"]'],
    out: "src/sessions.ts:12  isActive -> Session.expiresAt -> sessionTtl -> auth.session-ttl",
    say: "The guess was stored in a field, and isActive reads the field.",
  },
  invoiceTotal: {
    nodes: [],
    out: "src/accounts.ts  invoiceTotal: no path to any decision",
    say: "It is marked @settled, so if an unapproved decision ever reached it, the check would fail even in development.",
  },
};
const thread = $("#thread"), sheets = $("#sheets");
let traced = null, traceRun = 0;

function curve(names) {
  const base = sheets.getBoundingClientRect();
  const points = names.map((name) => {
    const element = name.startsWith("[") ? $(name, sheets) : document.getElementById(name);
    const r = element.getBoundingClientRect();
    return { x: r.left - base.left + r.width / 2, y: r.bottom - base.top + 3, element };
  });
  let d = points.length ? `M${points[0].x} ${points[0].y}` : "";
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], sag = 26 + Math.abs(b.x - a.x) * 0.1;
    d += ` C${a.x} ${a.y + sag} ${b.x} ${b.y + sag} ${b.x} ${b.y}`;
  }
  return { points, d };
}

function trace(name) {
  const run = ++traceRun, path = PATHS[name];
  traced = name;
  $$("[data-trace]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.trace === name)));
  $$(".lit", sheets).forEach((e) => e.classList.remove("lit"));
  const { points, d } = curve(path.nodes);
  const lines = $$("path", thread), dot = $("circle", thread);
  lines.forEach((line) => line.setAttribute("d", d));
  const out = $("#trace-out");
  const finish = () => {
    out.textContent = path.out;
    out.append(Object.assign(document.createElement("span"), { textContent: path.say }));
  };
  dot.style.opacity = 0;
  if (!points.length) { finish(); sound.tap(0.14); return; }
  const length = lines[1].getTotalLength();
  const lights = points.map((p, i) => {
    if (i === 0) return 0;
    const probe = document.createElementNS("http://www.w3.org/2000/svg", "path");
    probe.setAttribute("d", curve(path.nodes.slice(0, i + 1)).d);
    return probe.getTotalLength() / length;
  });
  if (calm.matches) {
    lines.forEach((line) => { line.style.strokeDasharray = "none"; });
    points.forEach((p) => p.element.classList.add("lit"));
    finish();
    return;
  }
  out.textContent = "";
  const from = performance.now(), span = 700 + points.length * 420;
  let lit = 0;
  (function draw(now) {
    if (run !== traceRun) return;
    const t = clamp((now - from) / span), at = t * t * (3 - 2 * t);
    lines.forEach((line) => { line.style.strokeDasharray = `${at * length} ${length + 10}`; });
    const p = lines[1].getPointAtLength(at * length);
    dot.setAttribute("cx", p.x);
    dot.setAttribute("cy", p.y);
    dot.style.opacity = t < 1 ? 1 : 0;
    while (lit < points.length && at >= lights[lit] - 0.002) {
      points[lit].element.classList.add("lit");
      sound.drop(3 + lit * 2, 0.17);
      lit++;
    }
    if (t < 1) requestAnimationFrame(draw); else finish();
  })(from);
}
sheets.addEventListener("click", (event) => {
  const button = event.target.closest("[data-trace]");
  if (button) trace(button.dataset.trace);
});
function redrawThread() {
  if (!traced) return;
  $$("path", thread).forEach((line) => { line.setAttribute("d", curve(PATHS[traced].nodes).d); line.style.strokeDasharray = "none"; });
}

/* ---------- 3. the seal ---------- */

const nameInput = $("#name"), stone = $("#stone"), deed = $("#deed"), print = $("#print"), hint = $("#press-hint"), slot = $("#slot");
nameInput.value = store.get("name") ?? "";
const myName = () => nameInput.value.trim() || "alice";
// Approvals carry a plain user name, so the file shows one even if the seal has spaces.
const plainName = () => myName().toLowerCase().replace(/\s+/g, "-");
let approval = null;
const ttl = () => Number($("#ttl input:checked").value);
const ttlStatus = () => !approval ? "provisional" : approval.value === ttl() ? "approved" : "stale";

function showPreview() {
  const canvas = $("#preview"), c = canvas.getContext("2d");
  c.clearRect(0, 0, 320, 320);
  c.drawImage(cutSeal(myName()), 0, 0);
}
nameInput.addEventListener("input", () => {
  store.set("name", nameInput.value);
  showPreview();
  sound.tap(0.1);
});

const line = (text, kind) => Object.assign(document.createElement(kind ? "span" : "b"), { textContent: text, className: kind ?? "" });
function showGate() {
  const status = ttlStatus(), out = $("#gate-out");
  out.replaceChildren(line("$ yohaku check --production"), "\n",
    "warning unsigned: approvals are not signed, so anybody who can edit the repository can approve\n");
  if (status === "approved") {
    out.append(line("passed (production): 3 files, 2 decisions, 0 unapproved, 0 errors", "good"), "\n\n",
      line("$ cat .yohaku/approvals/auth.session-ttl.json"), "\n", JSON.stringify(approval, null, 2));
  } else {
    const why = status === "stale" ? "changed since it was approved" : "has not been approved";
    out.append(line(`src/decisions.ts:3: error ${status}: auth.session-ttl ${why}`, "bad"), "\n",
      "failed (production): 3 files, 2 decisions, 1 unapproved, 1 error");
  }
  $("#revoke").hidden = !approval;
  deed.classList.toggle("approved", status === "approved");
  deed.classList.toggle("stale", status === "stale");
  stone.classList.toggle("away", status === "approved");
  stone.disabled = status === "approved";
  hint.textContent = status === "approved" ? "Approved. Now try changing the value"
    : status === "stale" ? "The value changed, so the seal no longer counts" : "Press and hold the stone";
}

function strike(target, pressure, { big = false } = {}) {
  const canvas = cutSeal(myName(), { pressure, seed: Math.floor(Math.random() * 1e6) });
  canvas.style.rotate = `${(Math.random() - 0.5) * 7}deg`;
  target.replaceChildren(canvas);
  target.classList.remove("dry");
  void target.offsetWidth;
  target.classList.add("dry");
  sound.stamp();
  if (navigator.vibrate) navigator.vibrate(28);
  if (big) {
    const r = target.getBoundingClientRect();
    drip(r.left + r.width / 2, r.top + r.height / 2 + scrollY, { size: Math.max(innerWidth, innerHeight) * 0.85, rings: 16, tint: 2, strength: 0.85, life: 6500, grow: 4200 });
  }
  return canvas;
}

let pressedAt = 0;
function lower() {
  if (pressedAt || stone.disabled) return;
  pressedAt = performance.now();
  stone.classList.add("down");
  hint.textContent = "Hold";
  sound.tap(0.12);
}
function lift(cancelled) {
  if (!pressedAt) return;
  const held = performance.now() - pressedAt;
  pressedAt = 0;
  stone.classList.remove("down");
  if (cancelled === true) return showGate();
  if (held < 260) { hint.textContent = "Too light. Hold it down for a moment"; return; }
  approve(clamp(held / 900, 0.35, 1));
}
function approve(pressure) {
  approval = { version: 1, id: "auth.session-ttl", question: "How many seconds should a login last?", value: ttl(), approvedBy: plainName(), approvedAt: new Date().toISOString() };
  strike(print, pressure, { big: true });
  deed.classList.add("struck");
  deed.addEventListener("animationend", (event) => { if (event.target === deed) deed.classList.remove("struck"); });
  sound.release();
  sound.setOpen(1, 3);
  showGate();
}
// Approving needs a person, here as in the terminal: scripted events are turned away.
stone.addEventListener("pointerdown", (event) => {
  if (!event.isTrusted || event.button) return;
  stone.setPointerCapture(event.pointerId);
  lower();
});
stone.addEventListener("pointerup", () => lift());
stone.addEventListener("pointercancel", () => lift(true));
stone.addEventListener("contextmenu", (event) => event.preventDefault());
stone.addEventListener("keydown", (event) => {
  if (!event.isTrusted || event.repeat || (event.key !== " " && event.key !== "Enter")) return;
  event.preventDefault();
  lower();
});
stone.addEventListener("keyup", (event) => { if (event.key === " " || event.key === "Enter") lift(); });
stone.addEventListener("blur", () => lift(true));
stone.addEventListener("click", (event) => {
  if (!event.isTrusted) console.info("yohaku: approve must be run by a person");
  // Screen readers click without pressing.
  else if (event.detail === 0 && !approval) approve(1);
});
$("#ttl").addEventListener("change", () => {
  const before = deed.classList.contains("approved");
  showGate();
  const now = ttlStatus();
  if (before && now === "stale") { sound.crack(); sound.setOpen(0.4, 0.6); }
  else if (now === "approved") { sound.tap(); sound.setOpen(1, 2); }
  else sound.tap();
});
$("#revoke").addEventListener("click", () => {
  approval = null;
  print.replaceChildren();
  sound.tap();
  sound.setOpen(0.52, 1);
  showGate();
  stone.focus({ preventScroll: true });
});

/* ---------- 4. the trial ---------- */

const TASKS = [["sessions", 12], ["payments", 10], ["uploads", 12], ["invoices", 12], ["ratelimit", 12], ["deletion", 9]];
const tally = $("#tally");
TASKS.forEach(([task, declaredHere], row) => {
  const group = document.createElement("div");
  group.append(Object.assign(document.createElement("span"), { textContent: task }));
  for (let i = 0; i < 12; i++) {
    const cell = document.createElement("i");
    cell.style.setProperty("--turn", `${(i * 47 + row * 71) % 360}deg`);
    cell.style.setProperty("--late", `${(row * 12 + i) * 11}ms`);
    if (i < declaredHere) cell.dataset.yes = "";
    group.append(cell);
  }
  tally.append(group);
});
let counting = 0;
$(".switch").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || button.getAttribute("aria-pressed") === "true") return;
  const on = button.dataset.with === "1", run = ++counting;
  $$(".switch button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
  $$("[data-yes]", tally).forEach((cell) => cell.classList.toggle("on", on));
  sound.tap();
  const score = $("#score"), from = performance.now();
  if (calm.matches || !on) { score.textContent = `${on ? 67 : 0} of 72`; return; }
  let shown = 0;
  (function count(now) {
    if (run !== counting) return;
    const n = Math.round(67 * clamp((now - from) / 900));
    if (Math.floor(n / 9) > Math.floor(shown / 9)) sound.drop(Math.floor(n / 9) + 1, 0.12, n / 36 - 1);
    shown = n;
    score.textContent = `${n} of 72`;
    if (n < 67) requestAnimationFrame(count);
  })(from);
});

/* ---------- 5. the page's own guesses ---------- */

const questions = $("#questions"), cards = {};
for (const [id, extra] of Object.entries(EXTRA)) {
  const card = document.createElement("article");
  card.className = "question-card";
  card.innerHTML = `<p class="file">${id}</p><h3>${extra.question}</h3><div class="choices" role="group"></div>
    <footer><p class="state" role="status"></p><button type="button" class="seal-here"><span>Seal here</span><div class="print"></div></button></footer>`;
  $(".choices", card).setAttribute("aria-label", extra.question);
  for (const choice of extra.choices) {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: String(choice) });
    button.addEventListener("click", () => {
      const before = statusOf(answers[id]);
      if (answers[id].value === choice) return;
      answers[id].value = choice;
      apply(id);
      if (before === "approved") sound.crack(); else sound.tap();
      refresh();
    });
    $(".choices", card).append(button);
  }
  $(".seal-here", card).setAttribute("aria-label", `Approve ${id}`);
  $(".seal-here", card).addEventListener("click", (event) => {
    if (!event.isTrusted) return console.info("yohaku: approve must be run by a person");
    if (statusOf(answers[id]) === "approved") return;
    answers[id].approval = { value: answers[id].value, by: plainName() };
    strike($(".print", card), 0.8);
    refresh();
    if (Object.values(answers).every((a) => statusOf(a) === "approved")) celebrate();
  });
  if (answers[id].approval) $(".print", card).append(cutSeal(answers[id].approval.by, { pressure: 0.8 }));
  cards[id] = card;
  questions.append(card);
}

function apply(id) {
  if (id === "site.paper") {
    root.dataset.tone = answers[id].value;
    if (boxes.length) { measure(); tintHeader(); }
  }
  if (id === "site.water") root.classList.toggle("still", !moving());
  if (id === "site.music" && boxes.length) {
    store.set("muted", false);
    if (answers[id].value) { sound.wanted = true; sound.start(); } else sound.stop();
  }
  dirty = true;
}

function refresh() {
  let open = 0;
  const errors = [];
  for (const [id, answer] of Object.entries(answers)) {
    const status = statusOf(answer), card = cards[id];
    card.classList.toggle("is-approved", status === "approved");
    card.classList.toggle("is-stale", status === "stale");
    $$(".choices button", card).forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === String(answer.value))));
    $(".state", card).textContent = status === "approved" ? `Approved by ${answer.approval.by}` : status === "stale" ? "Changed since it was approved" : "Provisional";
    if (status === "approved") continue;
    open++;
    errors.push(`js/decisions.js:${EXTRA[id].line}: error ${status}: ${id} ${status === "stale" ? "changed since it was approved" : "has not been approved"}`);
  }
  $("#open-count").textContent = open === 0 ? "Nothing left open" : `${open} open ${open === 1 ? "guess" : "guesses"}`;
  root.classList.toggle("settled", open === 0);
  const n = `${errors.length} ${errors.length === 1 ? "error" : "errors"}`;
  const out = $("#page-check");
  out.replaceChildren(line("$ yohaku check --production"), "\n");
  for (const error of errors) out.append(line(error, "bad"), "\n");
  out.append(errors.length ? `failed (production): 1 file, 3 decisions, ${open} unapproved, ${n}` : line("passed (production): 1 file, 3 decisions, 0 unapproved, 0 errors", "good"));
  store.set("answers", answers);
}

function celebrate() {
  sound.release();
  Object.values(cards).forEach((card, i) => setTimeout(() => {
    const r = card.getBoundingClientRect();
    drip(r.left + r.width / 2, r.top + r.height / 2 + scrollY, { size: innerWidth * 0.32, rings: 10, tint: 2, strength: 0.85, life: 7000, grow: 3600 });
  }, i * 240));
}

/* ---------- 6. copy ---------- */

$$(".copy button").forEach((button) => button.addEventListener("click", async () => {
  const code = $("code", button.parentElement);
  try {
    await navigator.clipboard.writeText(code.textContent);
    button.textContent = "Copied";
    sound.tap();
    setTimeout(() => { button.textContent = "Copy"; }, 1800);
  } catch {
    getSelection().selectAllChildren(code);
    button.textContent = "Selected";
  }
}));
$$(".button").forEach((button) => button.addEventListener("pointerenter", (event) => {
  const r = button.getBoundingClientRect();
  button.style.setProperty("--x", `${event.clientX - r.left}px`);
  button.style.setProperty("--y", `${event.clientY - r.top}px`);
  sound.drop(5, 0.07);
}));

/* ---------- 7. the empty sheet ---------- */

const field = $("#field"), pressed = [];
field.addEventListener("click", (event) => {
  const r = field.getBoundingClientRect();
  const canvas = cutSeal(myName(), { pressure: 0.6 + Math.random() * 0.4, seed: Math.floor(Math.random() * 1e6) });
  const turn = (Math.random() - 0.5) * 16;
  Object.assign(canvas.style, { left: `calc(${event.clientX - r.left}px - 3.7rem)`, top: `calc(${event.clientY - r.top}px - 3.7rem)`, rotate: `${turn}deg` });
  field.append(canvas);
  pressed.push({ canvas, x: event.clientX - r.left, y: event.clientY - r.top, turn });
  if (pressed.length > 40) pressed.shift().canvas.remove();
  sound.stamp();
  $("#keep").hidden = false;
  $("#blank-hint").textContent = "";
});
$("#keep").addEventListener("click", () => {
  const w = field.clientWidth, h = field.clientHeight, sheet = document.createElement("canvas");
  sheet.width = w * 2;
  sheet.height = h * 2;
  const c = sheet.getContext("2d");
  c.scale(2, 2);
  c.fillStyle = getComputedStyle($("#blank")).getPropertyValue("--paper");
  c.fillRect(0, 0, w, h);
  const size = pressed.at(-1).canvas.offsetWidth;
  for (const { canvas, x, y, turn } of pressed) {
    c.save();
    c.translate(x, y);
    c.rotate((turn * Math.PI) / 180);
    c.drawImage(canvas, -size / 2, -size / 2, size, size);
    c.restore();
  }
  sheet.toBlob((blob) => {
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "yohaku.png" });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  });
});

/* ---------- small moving things ---------- */

// The strings in the sound button move only while there is something to hear, and
// wet ink shivers a few times a second. Both stop when the water does.
const strings = $$("#sound path"), turbulence = $("#wet feTurbulence");
let tickCount = 0;
setInterval(() => {
  if (document.hidden) return;
  const playing = sound.state === "on" && !calm.matches, t = performance.now() / 1000;
  strings.forEach((string, i) => {
    const y = 3 + i * 5, a = playing ? Math.sin(t * (7 + i * 2.3) + i) * 2.6 : 0;
    string.setAttribute("d", `M1 ${y}Q${8 + i * 4} ${y + a} 27 ${y}`);
  });
  if (moving() && ++tickCount % 2 === 0) turbulence.setAttribute("seed", String(1 + ((tickCount / 2) % 40)));
}, 80);

/* ---------- arrival ---------- */

async function arrive() {
  const status = $("#loading");
  const glyphImage = new Image();
  glyphImage.src = window.yohakuGlyphs ?? "media/glyphs.png";
  const settled = (promise) => Promise.race([Promise.resolve(promise).catch(() => {}), wait(3500)]);

  Object.keys(EXTRA).forEach((id) => { if (id !== "site.music") apply(id); });
  paintStone($("canvas", stone));
  refresh();
  showGate();

  // The kanji have to be here before the water can be drawn; everything after that is a drop.
  await settled(glyphImage.decode());
  if (glyphImage.naturalWidth) water = createWater($("#water"), glyphImage);
  if (!water) root.classList.add("no-water");
  plant();
  measure();
  tintHeader();

  const parts = [
    glyphImage.decode(),
    document.fonts.load('800 20px "Kaisei Tokumin"', "Ay余白"),
    document.fonts.load('500 20px "Zen Kaku Gothic New"'),
    document.fonts.load('900 20px "Zen Kaku Gothic New"').then(showPreview),
    document.fonts.load('500 20px "M PLUS 1 Code"'),
    sound.start(),
  ];
  let arrived = 0;
  const progress = Promise.all(parts.map((part) => settled(part).then(() => { arrived++; })));
  if (water) requestAnimationFrame(frame);

  const heroDrops = MARBLING.top.length;
  if (water && !calm.matches && scrollY < innerHeight * 0.5) {
    // Drops fall no faster than things load, and no faster than an eye can follow.
    while (heroFill < heroDrops) {
      if (heroFill < Math.ceil((arrived / parts.length) * heroDrops)) {
        heroFill++;
        sound.drop(heroFill, 0.14, (MARBLING.top[heroFill - 1][0] - 0.5) * 1.4);
      }
      status.textContent = `Loading ${arrived} of ${parts.length}`;
      await wait(heroFill < 4 ? 210 : 130);
    }
    await progress;
    await wait(420);
  } else {
    heroFill = heroDrops;
    await progress;
  }

  measure();
  heroOpen = true;
  root.classList.remove("loading");
  heroParts.forEach((element, i) => setTimeout(() => {
    const space = [...voids, ...glyphs].find((s) => s.element === element);
    if (space) space.shown = true;
    if (element.matches(".glyph")) sound.drop(i * 3, 0.22);
    else setTimeout(() => element.classList.add("in"), water && !calm.matches ? 240 : 0);
    dirty = true;
  }, calm.matches ? 0 : i * 260));
  watch();
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

let resizing;
new ResizeObserver(() => {
  clearTimeout(resizing);
  resizing = setTimeout(() => { water?.resize(); if (boxes.length) { measure(); redrawThread(); } }, 60);
}).observe(document.body);
addEventListener("resize", () => { water?.resize(); dirty = true; });
calm.addEventListener("change", () => { apply("site.water"); });

if (document.readyState === "loading") addEventListener("DOMContentLoaded", arrive); else arrive();
