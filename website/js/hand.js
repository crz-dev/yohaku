// The parts of the page that answer to a hand: mist, brush, gold leaf and a string.

/** Mist over the painting. It parts where somebody touches it, then slowly returns. */
export function createMist(canvas, { moving }) {
  const W = 420, H = 92, N = 128, context = canvas.getContext("2d");
  canvas.width = W; canvas.height = H;
  const picture = context.createImageData(W, H), cleared = new Float32Array(W * H), noise = new Float32Array(N * N);
  // Soft noise that repeats: a few octaves of smoothed random grids.
  for (let cells = 4, weight = 0.55; cells <= 32; cells *= 2, weight *= 0.5) {
    const grid = Float32Array.from({ length: cells * cells }, Math.random);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const gx = (x / N) * cells, gy = (y / N) * cells, x0 = gx | 0, y0 = gy | 0;
      const s = (t) => t * t * (3 - 2 * t), u = s(gx - x0), v = s(gy - y0), at = (i, j) => grid[(j % cells) * cells + (i % cells)];
      noise[y * N + x] += weight * ((at(x0, y0) * (1 - u) + at(x0 + 1, y0) * u) * (1 - v) + (at(x0, y0 + 1) * (1 - u) + at(x0 + 1, y0 + 1) * u) * v);
    }
  }
  const sample = (x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), u = x - x0, v = y - y0, a = x0 & 127, b = (x0 + 1) & 127, c = (y0 & 127) * N, d = ((y0 + 1) & 127) * N;
    return (noise[c + a] * (1 - u) + noise[c + b] * u) * (1 - v) + (noise[d + a] * (1 - u) + noise[d + b] * u) * v;
  };
  let colour = [235, 232, 223], last = 0, time = Math.random() * 900, hand = null, visible = true, veil = 0;
  function draw(seconds) {
    time += seconds;
    const back = Math.exp(-seconds / 7), data = picture.data;
    veil = Math.max(0, veil - seconds / 3);
    const deep = veil ** 0.8;
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
      const thick = sample(x * 0.42 + time * 0.55, y * 0.8 + time * 0.12) * 0.6 + sample(x * 0.23 - time * 0.3 + 60, y * 0.5 + 31) * 0.4;
      const t = Math.min(1, Math.max(0, (thick - 0.4) / 0.24));
      cleared[i] *= back;
      data[i * 4] = colour[0]; data[i * 4 + 1] = colour[1]; data[i * 4 + 2] = colour[2];
      const usual = t * t * (3 - 2 * t) * 186;
      const all = deep && Math.min(1, Math.max(0, (thick - 0.62) / 0.3 + deep * 2.2));
      data[i * 4 + 3] = (usual + (255 - usual) * all * all * (3 - 2 * all)) * (1 - Math.min(1, cleared[i]));
    }
    context.putImageData(picture, 0, 0);
  }
  function part(x, y) {
    const R = 17;
    for (let j = Math.max(0, Math.floor(y - R)); j < Math.min(H, y + R); j++) for (let i = Math.max(0, Math.floor(x - R)); i < Math.min(W, x + R); i++) {
      const d = 1 - ((i - x) ** 2 + (j - y) ** 2) / (R * R);
      if (d > 0) cleared[j * W + i] = Math.min(1.35, cleared[j * W + i] + d * d * 0.34);
    }
  }
  /** x and y run from 0 to 1 across the painting. */
  function touch(x, y) {
    const to = { x: x * W, y: y * H, at: performance.now() }, from = hand && to.at - hand.at < 160 ? hand : to;
    const steps = Math.min(40, Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 4)));
    for (let i = 1; i <= steps; i++) part(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    hand = to;
  }
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) requestAnimationFrame(tick); }).observe(canvas.closest("section"));
  let queued = false;
  function tick(now) {
    if (now - last > (veil ? 15 : 32) && moving()) { draw(Math.min(0.1, (now - last) / 1000)); last = now; }
    if (queued || !visible) return;
    queued = true;
    requestAnimationFrame((next) => { queued = false; tick(next); });
  }
  draw(0);
  return {
    touch,
    tint(rgb) { colour = rgb; draw(0); },
    /** Everything is mist, and then it clears. */
    lift() { veil = 1; last = performance.now(); draw(0); },
  };
}

/** A brush: a slow hand leaves a wide stroke, a quick one a thin stroke. */
export function createBrush(canvas, { onChange }) {
  const context = canvas.getContext("2d");
  let strokes = [], stroke = null, width = 0, height = 0;
  const dab = (a, b) => {
    context.lineWidth = Math.max(0.6, ((a.w + b.w) / 2) * height);
    context.beginPath();
    context.moveTo(a.x * width, a.y * height);
    context.lineTo(b.x * width, b.y * height);
    context.stroke();
  };
  function resize() {
    const ratio = Math.min(2, devicePixelRatio || 1);
    width = canvas.clientWidth; height = canvas.clientHeight;
    canvas.width = width * ratio; canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.lineCap = "round"; context.strokeStyle = "#1c1b19";
    for (const line of strokes) for (let i = 1; i < line.length; i++) dab(line[i - 1], line[i]);
  }
  function add(event) {
    const box = canvas.getBoundingClientRect(), x = (event.clientX - box.left) / width, y = (event.clientY - box.top) / height;
    const before = stroke.at(-1);
    if (!before) { stroke.push({ x, y, w: 0.013 }, { x: x + 0.002, y: y + 0.001, w: 0.015 }); return dab(stroke[0], stroke[1]); }
    // Follow the hand a little behind, which rounds the corners the way hair does.
    const goal = { x: before.x + (x - before.x) * 0.62, y: before.y + (y - before.y) * 0.62 };
    const moved = Math.hypot((goal.x - before.x) * width, (goal.y - before.y) * height);
    if (moved < 0.7) return;
    const pressed = event.pointerType === "pen" && event.pressure ? 0.5 + event.pressure : 1;
    const wanted = Math.max(0.0035, 0.019 - (moved / height) * 0.55) * pressed, steps = Math.max(1, Math.ceil(moved / 2));
    for (let i = 1; i <= steps; i++) {
      const last = stroke.at(-1), next = { x: before.x + ((goal.x - before.x) * i) / steps, y: before.y + ((goal.y - before.y) * i) / steps, w: last.w + (wanted - last.w) * 0.1 };
      stroke.push(next);
      dab(last, next);
    }
  }
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button || canvas.dataset.locked !== undefined) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    strokes.push(stroke = []);
    add(event);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (stroke) for (const each of event.getCoalescedEvents?.().length ? event.getCoalescedEvents() : [event]) add(each);
  });
  const lift = () => {
    if (!stroke) return;
    // The brush leaves the paper in a point.
    const end = stroke.at(-1), back = stroke.at(-6) ?? stroke[0], dx = end.x - back.x, dy = end.y - back.y;
    for (let i = 1; i <= 7; i++) {
      const last = stroke.at(-1), next = { x: end.x + dx * i * 0.16, y: end.y + dy * i * 0.16, w: end.w * (1 - i / 7.5) };
      stroke.push(next);
      dab(last, next);
    }
    stroke = null;
    onChange();
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);
  new ResizeObserver(resize).observe(canvas);
  return {
    get empty() { return strokes.length === 0; },
    /** Where the writing ends, from 0 to 1, so a seal can go beneath it. */
    get foot() {
      const all = strokes.flat(), xs = all.map((p) => p.x);
      return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: Math.max(...all.map((p) => p.y)) };
    },
    clear() { strokes = []; resize(); onChange(); },
  };
}

/** Gold leaf, cut small and scattered. It lies in drifts, and catches the light as a hand passes. */
export function createLeaf(canvas, { calm }) {
  const context = canvas.getContext("2d"), section = canvas.parentElement;
  const flakes = Array.from({ length: 620 }, (_, i) => {
    // Two loose drifts: one from the upper right, one along the foot of the page.
    const high = i % 5 < 3, along = Math.random(), spread = (Math.random() + Math.random() + Math.random()) / 1.5 - 1;
    const size = Math.random() < 0.72 ? 0.8 + Math.random() * 2 : 3 + Math.random() ** 2 * 9, corners = 4 + (Math.random() < 0.3 ? 1 : 0), turn = Math.random() * 7;
    return {
      x: high ? 0.36 + along * 0.66 : along, y: high ? 0.27 - along * 0.17 + spread * 0.2 : 0.9 + Math.sin(along * 5) * 0.03 + spread * 0.12,
      narrow: [0.12 + Math.random() ** 0.6 * 0.9, Math.random()],
      shape: Array.from({ length: corners }, (_, k) => { const a = turn + (k / corners) * Math.PI * 2, r = size * (0.62 + Math.random() * 0.5); return [Math.cos(a) * r, Math.sin(a) * r]; }),
      tilt: Math.random() * Math.PI * 2, late: Math.random() * 1.5, sway: 14 + Math.random() * 30, fall: 90 + Math.random() * 190,
    };
  });
  let width = 0, height = 0, on = false, began = -1e9, light = 0.3, frame = 0;
  function draw(now) {
    frame = 0;
    context.clearRect(0, 0, width, height);
    const time = (now - began) / 1000;
    const small = width < 860, scale = small ? 0.62 : 1;
    for (const { x: wideX, y: wideY, narrow, shape, tilt, late, sway, fall } of small ? flakes.slice(0, 260) : flakes) {
      const x = small ? narrow[0] : wideX, y = small ? narrow[1] : wideY;
      const t = calm.matches ? 1 : Math.min(1, Math.max(0, (time - (on ? late : late * 0.35)) / (on ? 2.6 : 0.9))), rest = on ? 1 - (1 - t) ** 3 : 1;
      const alpha = on ? Math.min(1, t * 4) : 1 - t;
      if (alpha <= 0) continue;
      const px = x * width + (on ? Math.sin(rest * 5 + tilt) * sway * (1 - rest) : t * t * 60), py = y * height - (1 - rest) * fall;
      const shine = 0.5 + 0.5 * Math.cos(tilt + light * 7 + rest * 9), glint = shine ** 6;
      context.globalAlpha = alpha * (0.72 + 0.28 * shine);
      context.fillStyle = `rgb(${168 + 48 * shine + 34 * glint | 0} ${126 + 46 * shine + 52 * glint | 0} ${48 + 34 * shine + 96 * glint | 0})`;
      context.beginPath();
      for (const [dx, dy] of shape) context.lineTo(px + dx * scale, py + dy * scale);
      context.fill();
    }
    if (time < 4.4 && !calm.matches) ask();
  }
  const ask = () => { frame ||= requestAnimationFrame(draw); };
  function resize() {
    const ratio = Math.min(2, devicePixelRatio || 1);
    width = section.clientWidth; height = section.clientHeight;
    canvas.width = width * ratio; canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    ask();
  }
  new ResizeObserver(resize).observe(section);
  section.addEventListener("pointermove", (event) => { if (on && !calm.matches) { light = event.clientX / innerWidth + event.clientY / innerHeight * 0.4; ask(); } }, { passive: true });
  return (wanted) => { if (wanted !== on) { on = wanted; began = performance.now(); ask(); } };
}

// How loud the recording is, four times a second, from 0 to z. Measured from media/iwashimizu.m4a.
const BREATH = "00ilnlvmiipjkkijjkkmkjfab9732ekjmtibbgjgghifhjfgefda97a7432112szzzxwpvtpxtsrzmnlljeanjllrxpsqvxpsrmljfklloqmjfqeeb76fekdghgnkjqoifggb764357db88b973211116cdc9hk9khgchlrsyvqyyyhhffkgb6755314jlfhmluztytuznjlhjifcfceklojnpqkkkkjighgbcb864310hitpiknmnuxjjdcfikrupkknfjdafffiilhhhhichgljgfc8432behiegjlggfmghkggfdedijd9642cjghabhageeeeca9755gnlmjmnrkkiljgedb9a8686321100000122110muwyslqpnoosmqsqmpjege78532aadjjfikfggfddeggpkknjnehcb54321dlryrxqrrvuzuutsnlkjiiihheb8644311112stptwrvuuinrllqnnpmjokhkmhhfiga53422118mmzslhhc9eknghgfhgideiifb96hjyzllkooqqnnpssqwtdclnjdgggijgjhqpszrkc9oolnliplmvqppmplgbghjoonloqmrpmmmmkiedd96633100hliqtkmiccjkfgnpsmmnklkiikccmqooptjcafbdccbaeefcca97644111hslifgehpifebahfda75mplngdjiljikinkijrpnqsmkghlihcd864323ddejinqqpmhiffihdbhoplfgnmaa7459c7lomfirsrwzwlpkkkie742221000118dfeefga8bdeeec988bfghgfhifa6577787653211115deijjkllhhejkvpjliikiikkefrmhoxplrmnmnqjkide998422210011008977acd989eccdc9886abjopqrsrnfkchkmhed765royzzzzzzyzzxstqqtszuxvzsrrnikd97632allpqoopqmrztszwrrqrsmia86jjmlqqlnjotxwrtrvidsvxtikikeipnossnvuqwpnprqqjf96irtztrnmmomsprmvrpinhihd672gjnkxztsssyspwwttnkbzrqrsrovjddosrpnjgfddgfcfdkjjijhgdhnqiilnha64diomkhdabdkjghdnhgkmmfdba4324eklc9db86383a75fa8dnpigeef8chgfegea8aabaa984321109jmife665hswrslnqvvwrzuqpxrsmhkiwrqnkhc95435imnjiiilljjjkljrtigkkkjoojfkgea66lyzpfllihdejgqjpvgc9jlopkppijgjfinoopzstuptgihffehb65332111ccggqsuxjdhhjovqjojsxpmkmnlihhifebc743gozvljheddaa753hjgbbbmllkkirnohhiffic755321100000000000000000";

/** A string that moves with the flute, and lies straight in silence. */
export function createString(svg, { seconds, sounding, calm }) {
  const path = svg.firstElementChild;
  let level = 0, visible = false, running = false;
  function step(now) {
    const at = seconds() * 4, i = Math.floor(at), loud = (k) => parseInt(BREATH[k] ?? "0", 36) / 35;
    const wanted = sounding() ? 0.1 + 0.9 * (loud(i) + (loud(i + 1) - loud(i)) * (at - i)) : 0;
    level = calm.matches ? (wanted ? 0.4 : 0) : level + (wanted - level) * 0.09;
    const width = svg.clientWidth, time = now / 1000, parts = [];
    for (let k = 0; k <= 90; k++) {
      const u = k / 90, held = Math.sin(Math.PI * u) ** 0.7;
      const y = Math.sin(u * 19 - time * 3.1) * 0.55 + Math.sin(u * 31 + time * 4.3) * 0.3 + Math.sin(u * 7 - time * 1.3) * 0.45;
      parts.push(`${(u * width).toFixed(1)} ${(24 + y * held * level * 19).toFixed(2)}`);
    }
    path.setAttribute("d", `M${parts.join("L")}`);
    running = visible && !calm.matches && (wanted > 0 || level > 0.002);
    if (running) requestAnimationFrame(step);
  }
  const wake = () => { if (!running) { running = true; requestAnimationFrame(step); } };
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) wake(); }).observe(svg);
  new ResizeObserver(wake).observe(svg);
  return wake;
}
