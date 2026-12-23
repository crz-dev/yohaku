// Cuts a name into a seal. The letters are hakubun, "white writing": the stone
// around them is inked and the name itself is left empty.

const SIZE = 320;

/** Splits a name over rows so that every row fills the width of the stone. */
function layout(name) {
  const letters = [...name.toUpperCase()];
  const n = letters.length;
  const rows = n <= 2 ? 1 : n <= 8 ? 2 : 3;
  const out = [];
  let rest = letters;
  for (let row = rows; row > 0; row--) {
    const take = Math.ceil(rest.length / row);
    out.push(rest.slice(0, take));
    rest = rest.slice(take);
  }
  return out.filter((row) => row.length);
}

const mulberry = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** pressure 0 to 1: a light touch leaves patches the ink never reached. */
export function cutSeal(name, { colour = "#d23a1e", pressure = 1, seed = 7 } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext("2d", { willReadFrequently: true });
  const random = mulberry(seed);

  // A hand-cut square: straight, but not quite.
  c.fillStyle = colour;
  c.beginPath();
  const inset = 14, far = SIZE - inset, steps = 14;
  const corners = [[inset, inset], [far, inset], [far, far], [inset, far]];
  corners.forEach(([x, y], i) => {
    const [nx, ny] = corners[(i + 1) % 4];
    for (let s = 0; s < steps; s++) {
      const t = s / steps, chip = random() > 0.9 ? 6 : 2.4;
      const cut = s === 0 ? 7 : 0;
      const jx = (random() - 0.5) * chip, jy = (random() - 0.5) * chip;
      c.lineTo(x + (nx - x) * t + jx + (x < SIZE / 2 ? cut : -cut) * 0.5, y + (ny - y) * t + jy + (y < SIZE / 2 ? cut : -cut) * 0.5);
    }
  });
  c.closePath();
  c.fill();

  c.globalCompositeOperation = "destination-out";
  const rows = layout(name.trim() || "印");
  const margin = 36, gap = 13, space = SIZE - margin * 2;
  const rowHeight = (space - gap * (rows.length - 1)) / rows.length;
  c.font = "900 200px 'Zen Kaku Gothic New', 'Yu Gothic', 'Hiragino Sans', sans-serif";
  rows.forEach((row, r) => {
    const marks = row.map((letter) => {
      const m = c.measureText(letter);
      const width = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
      return { letter, m, width: Math.max(width, letter === " " ? 30 : 34), height: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent };
    });
    const weights = marks.map((mark) => Math.max(0.42, mark.width / 130));
    const total = weights.reduce((a, b) => a + b, 0);
    const usable = space - gap * (row.length - 1);
    let x = margin;
    marks.forEach(({ letter, m, width, height }, i) => {
      const w = (usable * weights[i]) / total;
      if (height > 0) {
        c.save();
        c.translate(x, margin + r * (rowHeight + gap));
        // Punctuation keeps its shape; letters stretch to fill, as in seal script.
        const sy = height < 60 ? 1 : rowHeight / height;
        c.scale(w / width, sy);
        c.fillText(letter, m.actualBoundingBoxLeft, height < 60 ? rowHeight / 2 + height : m.actualBoundingBoxAscent);
        c.restore();
      }
      x += w + gap;
    });
  });

  // Paper tooth and uneven ink.
  const image = c.getImageData(0, 0, SIZE, SIZE), data = image.data;
  const cells = 24, field = Array.from({ length: (cells + 2) ** 2 }, random);
  const at = (x, y) => field[y * (cells + 2) + x];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = (y * SIZE + x) * 4 + 3;
    if (!data[i]) continue;
    const u = (x / SIZE) * cells, v = (y / SIZE) * cells, ix = u | 0, iy = v | 0;
    const fx = u - ix, fy = v - iy;
    const cloud = (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
    const cover = cloud * 0.75 + random() * 0.25 + pressure * 0.62;
    data[i] *= Math.max(0, Math.min(1, (cover - 0.58) * 5)) * (0.86 + 0.14 * cloud);
  }
  c.putImageData(image, 0, 0);
  return canvas;
}

/** The top of the stone, seen from above: soapstone veins and a dot that marks which way is up. */
export function paintStone(canvas) {
  const S = (canvas.width = canvas.height = 240);
  const c = canvas.getContext("2d");
  const random = mulberry(21);
  const image = c.createImageData(S, S);
  const wave = Array.from({ length: 5 }, () => [random() * 0.05 + 0.008, random() * 0.05 + 0.008, random() * 6]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = 0;
    for (const [a, b, p] of wave) v += Math.sin(x * a + y * b + p + v * 1.7);
    const vein = Math.exp(-Math.abs(Math.sin(v * 1.6)) * 9);
    const bevel = Math.min(x, y, S - x, S - y) < 13 ? (x < 13 || y < 13 ? 24 : -26) : 0;
    const i = (y * S + x) * 4, grain = (random() - 0.5) * 7;
    image.data[i] = 104 + v * 7 + vein * 58 + bevel + grain;
    image.data[i + 1] = 128 + v * 7 + vein * 52 + bevel + grain;
    image.data[i + 2] = 124 + v * 5 + vein * 48 + bevel + grain;
    image.data[i + 3] = 255;
  }
  c.putImageData(image, 0, 0);
  c.fillStyle = "#1d2b47";
  c.beginPath();
  c.arc(S / 2, 34, 6, 0, 7);
  c.fill();
}
