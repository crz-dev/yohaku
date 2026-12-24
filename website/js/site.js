import * as declared from "./decisions.js";
import { createSound } from "./sound.js";

const $ = (selector, base = document) => base.querySelector(selector);
const $$ = (selector, base = document) => [...base.querySelectorAll(selector)];
const root = document.documentElement;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(`yohaku.${key}`)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(`yohaku.${key}`, JSON.stringify(value)); } catch { /* private window */ } },
};
const line = (text, kind) => Object.assign(document.createElement("span"), { textContent: text, className: kind ?? "" });
const statusOf = (value, approval) => !approval ? "provisional" : approval.value === value ? "approved" : "stale";
const reasons = { provisional: "has not been approved", stale: "changed since it was approved" };

/* ---------- the page's own decisions ---------- */

const PAGE = {
  "site.music": { question: "Should music play before anybody asks for it?", assumed: declared.music, choices: [true, false], line: 8 },
  "site.mist": { question: "May the mist move while somebody is reading?", assumed: declared.mist, choices: ["drifting", "still"], line: 16 },
  "site.paper": { question: "Should a painting this old be shown lighter than it is?", assumed: declared.paper, choices: ["lightened", "photographed"], line: 24 },
};
const kept = store.get("page") ?? {};
const answers = Object.fromEntries(Object.entries(PAGE).map(([id, { choices, assumed }]) => {
  const old = kept[id] ?? {};
  return [id, { value: choices.includes(old.value) ? old.value : assumed, approval: old.approval ?? null }];
}));
const moving = () => !calm.matches && answers["site.mist"].value === "drifting";
function applyAnswers() {
  root.classList.toggle("still", !moving());
  root.classList.toggle("photographed", answers["site.paper"].value === "photographed");
}
applyAnswers();
calm.addEventListener("change", applyAnswers);

/* ---------- sound ---------- */

const soundButton = $("#sound");
const sound = createSound({
  source: "media/iwashimizu.m4a",
  onChange(state) {
    soundButton.dataset.state = state;
    soundButton.setAttribute("aria-pressed", String(state === "on"));
    soundButton.textContent = { on: "Sound on", off: "Sound off", waiting: "Sound off", missing: "No sound" }[state];
  },
});
soundButton.addEventListener("click", sound.toggle);
if (answers["site.music"].value) sound.start();

/* ---------- the screens, read from right to left ---------- */

const screens = $("#screens"), strip = $("#strip"), captions = $$(".caption", screens), narrow = matchMedia("(max-width: 860px), (max-aspect-ratio: 5/4)");
let at = -1, span = 0, travel = 0, ticking = false;
function measure() {
  span = strip.offsetWidth - innerWidth;
  travel = screens.offsetHeight - $("#stage").offsetHeight;
  follow();
}
function follow() {
  const goal = Math.min(1, Math.max(0, scrollY / Math.max(1, travel)));
  at = at < 0 || !moving() ? goal : at + (goal - at) * 0.11;
  if (Math.abs(goal - at) < 0.0002) at = goal;
  root.style.setProperty("--pan", `${(-span * (1 - at)).toFixed(1)}px`);
  if (narrow.matches) captions.forEach((caption, i) => caption.classList.toggle("shown", i === (at < 0.27 ? 0 : at < 0.62 ? 1 : 2)));
  ticking = at !== goal;
  if (ticking) requestAnimationFrame(follow);
}
addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(follow); } }, { passive: true });
addEventListener("resize", measure);
measure();

const paintings = $$("#strip img").map((image) => image.complete ? null : new Promise((done) => { image.onload = image.onerror = done; }));
Promise.race([Promise.all([...paintings, document.fonts.ready]), new Promise((done) => setTimeout(done, 4000))])
  .then(() => requestAnimationFrame(() => root.classList.remove("loading")));

const seen = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) if (isIntersecting) { target.classList.add("seen"); seen.unobserve(target); }
}, { rootMargin: "0px 0px -12% 0px" });
$$("[data-appear]").forEach((element) => seen.observe(element));

/* ---------- following a guess ---------- */

const PATHS = {
  login: ["n-decl n-ttl", "src/sessions.ts:8  login -> sessionTtl -> auth.session-ttl", "login adds the guess to the clock. Whoever calls it inherits the guess."],
  isActive: ["n-decl n-ttl n-expires n-field", "src/sessions.ts:12  isActive -> Session.expiresAt -> sessionTtl -> auth.session-ttl", "The guess was stored in a field, and isActive reads the field."],
  invoiceTotal: ["", "src/accounts.ts  invoiceTotal: no path to any decision", "It is marked @settled, so if an unapproved decision ever reached it, the check would fail even in development."],
};
function trace(name) {
  const [nodes, path, meaning] = PATHS[name];
  $$("[data-trace]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.trace === name)));
  $$("#trace [id^=n-]").forEach((node) => node.classList.toggle("on", nodes.split(" ").includes(node.id)));
  $("#trace-out").replaceChildren(Object.assign(document.createElement("code"), { textContent: path.replaceAll("->", "-\u2060>") }), line(meaning));
}
$$("[data-trace]").forEach((button) => button.addEventListener("click", () => trace(button.dataset.trace)));
trace("isActive");

/* ---------- approval ---------- */

const sheet = $("#sheet"), nameInput = $("#name"), approve = $("#approve");
let approval = null;
nameInput.value = store.get("name") ?? "";
const plainName = () => nameInput.value.trim().toLowerCase().replace(/\s+/g, "-") || "alice";
const ttl = () => Number($("[name=ttl]:checked").value);
function showApproval() {
  const status = statusOf(ttl(), approval), out = $("#gate-out");
  const warning = "warning unsigned: approvals are not signed, so anybody who can edit the repository can approve\n";
  out.replaceChildren(line("$ yohaku check --production"), "\n", warning);
  if (status === "approved") out.append(line("passed (production): 3 files, 2 decisions, 0 unapproved, 0 errors", "good"));
  else out.append(line(`src/decisions.ts:3: error ${status}: auth.session-ttl ${reasons[status]}`, "bad"), "\nfailed (production): 3 files, 2 decisions, 1 unapproved, 1 error");
  sheet.dataset.status = status;
  $("#signed").textContent = approval?.approvedBy ?? "";
  $("#sheet-note").textContent = { provisional: "Nobody has decided.", approved: `${approval?.approvedBy} decided: ${approval?.value} seconds.`, stale: `${approval?.approvedBy} approved ${approval?.value}, not ${ttl()}.` }[status];
  approve.textContent = status === "stale" ? "Approve the new value" : status === "approved" ? "Withdraw approval" : "Approve";
}
approve.addEventListener("click", (event) => {
  // A script can click a button. Deciding is for the person reading.
  if (!event.isTrusted) return;
  approval = statusOf(ttl(), approval) === "approved" ? null : { value: ttl(), approvedBy: plainName() };
  showApproval();
});
nameInput.addEventListener("input", () => store.set("name", nameInput.value));
$("#ttl").addEventListener("change", showApproval);
showApproval();

/* ---------- the trial ---------- */

const TASKS = [["sessions", 12], ["payments", 10], ["uploads", 12], ["invoices", 12], ["ratelimit", 12], ["deletion", 9]];
const strokes = $("#strokes");
TASKS.forEach(([task, declaredHere], row) => {
  const group = document.createElement("div");
  for (let i = 0; i < 12; i++) {
    const stroke = document.createElement("i");
    stroke.style.setProperty("--late", `${(row * 12 + i) * 16}ms`);
    if (i < declaredHere) stroke.dataset.yes = "";
    group.append(stroke);
  }
  group.append(line(task));
  strokes.append(group);
});
$$("[data-with]").forEach((button) => button.addEventListener("click", () => {
  const helped = button.dataset.with === "1";
  $$("[data-with]").forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
  strokes.classList.toggle("helped", helped);
  $("#score").textContent = helped ? "67 of 72" : "0 of 72";
}));

/* ---------- this page's open questions ---------- */

const rows = $("#questions");
for (const [id, { question, choices }] of Object.entries(PAGE)) {
  const row = document.createElement("li"), options = document.createElement("div"), act = document.createElement("button");
  row.dataset.id = id;
  options.className = "choices";
  options.setAttribute("role", "group");
  options.setAttribute("aria-label", question);
  for (const choice of choices) {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: String(choice) });
    button.addEventListener("click", () => {
      answers[id].value = choice;
      if (id === "site.music") choice ? sound.start() : sound.stop();
      applyAnswers();
      showPage();
    });
    options.append(button);
  }
  Object.assign(act, { type: "button", className: "button" });
  act.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    const answer = answers[id];
    answer.approval = statusOf(answer.value, answer.approval) === "approved" ? null : { value: answer.value, approvedBy: plainName() };
    showPage();
  });
  const words = document.createElement("div");
  words.append(Object.assign(document.createElement("code"), { textContent: id }), Object.assign(document.createElement("h3"), { textContent: question }));
  row.append(words, options, act);
  rows.append(row);
}
function showPage() {
  const errors = [];
  for (const [id, { choices, line: number }] of Object.entries(PAGE)) {
    const { value, approval: given } = answers[id], status = statusOf(value, given), row = $(`[data-id="${id}"]`, rows);
    $$(".choices button", row).forEach((button, i) => button.setAttribute("aria-pressed", String(choices[i] === value)));
    row.dataset.status = status;
    $(".button", row).textContent = status === "approved" ? `Approved by ${given.approvedBy}` : status === "stale" ? "Approve the new value" : "Approve";
    $(".button", row).setAttribute("aria-label", status === "approved" ? `${id}, approved by ${given.approvedBy}. Withdraw approval` : `Approve ${id}`);
    if (status !== "approved") errors.push(`js/decisions.js:${number}: error ${status}: ${id} ${reasons[status]}`);
  }
  const open = errors.length, out = $("#page-check");
  $("#open-count").textContent = open ? `${open} open ${open === 1 ? "guess" : "guesses"}` : "No open guesses";
  out.replaceChildren(line("$ yohaku check --production"), "\n");
  for (const error of errors) out.append(line(error, "bad"), "\n");
  out.append(open ? `failed (production): 1 file, 3 decisions, ${open} unapproved, ${open} ${open === 1 ? "error" : "errors"}` : line("passed (production): 1 file, 3 decisions, 0 unapproved, 0 errors", "good"));
  store.set("page", answers);
}
showPage();

$$(".copy button").forEach((button) => button.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("code", button.parentElement).textContent);
    button.textContent = "Copied";
  } catch {
    getSelection().selectAllChildren($("code", button.parentElement));
    button.textContent = "Selected";
  }
  setTimeout(() => { button.textContent = "Copy"; }, 1800);
}));
