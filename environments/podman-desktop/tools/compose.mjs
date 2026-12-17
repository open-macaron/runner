// Turns before/after captures of the same state into one image for a finding: the changed area and the notes,
// cropped the same way in every panel, panels side by side under a label strip, and annotations on top.
//
//   node "$MACARON_ENV/tools/compose.mjs" --before A.png --after B.png [--previous C.png] --out F.png
//     [--annotate notes.json] [--label-before T] [--label-after T] [--label-previous T]
//     [--scale 2] [--pad 24] [--min 480x240] [--threshold 24] [--max-area 0.8] [--style '{"color":"#f0f","width":2}']
//
// notes.json, in CSS px of the full capture (R is { x, y, width, height }); every note takes "panel":
// "before", "after" (the default), "previous" or "all":
//   [{ "type": "outline", "rect": R }, { "type": "redline", "from": R, "to": R, "axis": "x"|"y" },
//    { "type": "arrow", "from": [x, y], "to": [x, y] }, { "type": "marker", "at": [x, y], "n": 1 }]
// --scale is the captures' scale (default 2, as from `screenshot.mjs --scale 2`; pass --scale 1 for plain
// screenshots): it maps the notes' CSS px, --pad and --min onto the images.
// Prints { "box": R|null, "cropped": bool, "reason"?: string, "sizes"?: ["WxH", …], "offImage"?: [i, …], "out": path }:
// the box in image px, sizes (image px, panel order) only when the captures differ in size, offImage the indexes
// of notes left out because they fall outside the image. The crop takes in every note inside the image.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { PNG } from "pngjs";

const { values } = parseArgs({
  options: {
    before: { type: "string" },
    after: { type: "string" },
    previous: { type: "string" },
    out: { type: "string" },
    annotate: { type: "string" },
    "label-before": { type: "string" },
    "label-after": { type: "string" },
    "label-previous": { type: "string" },
    scale: { type: "string", default: "2" },
    pad: { type: "string", default: "24" },
    min: { type: "string", default: "480x240" },
    threshold: { type: "string", default: "24" },
    "max-area": { type: "string", default: "0.8" },
    style: { type: "string", default: "{}" },
  },
});
if (values.before === undefined || values.after === undefined || values.out === undefined) {
  console.error("usage: compose.mjs --before A.png --after B.png [--previous C.png] --out F.png [--annotate notes.json] …");
  process.exit(2);
}

// The noise filter, in image px: a BLOCK x BLOCK cell counts only with at least BLOCK_MIN changed pixels
// (drops lone anti-aliasing pixels).
const BLOCK = 8;
const BLOCK_MIN = 3;
const scale = Number(values.scale);
const style = { color: "#f0f", width: 2, ...JSON.parse(values.style) };
const w = Number(style.width);

// #region Crop box (ported from pr-visual-verify's crop.cjs)

function diffBox(a, b, threshold) {
  const cols = Math.ceil(a.width / BLOCK);
  const counts = new Uint32Array(cols * Math.ceil(a.height / BLOCK));
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      const d = Math.max(
        Math.abs(a.data[i] - b.data[i]),
        Math.abs(a.data[i + 1] - b.data[i + 1]),
        Math.abs(a.data[i + 2] - b.data[i + 2]),
        Math.abs(a.data[i + 3] - b.data[i + 3]),
      );
      if (d > threshold) counts[Math.floor(y / BLOCK) * cols + Math.floor(x / BLOCK)]++;
    }
  }
  let box = null;
  counts.forEach((n, idx) => {
    if (n < BLOCK_MIN) return;
    const x0 = (idx % cols) * BLOCK;
    const y0 = Math.floor(idx / cols) * BLOCK;
    const cell = { x0, y0, x1: Math.min(x0 + BLOCK, a.width), y1: Math.min(y0 + BLOCK, a.height) };
    box = box ? union(box, cell) : cell;
  });
  return box;
}

function union(p, q) {
  return { x0: Math.min(p.x0, q.x0), y0: Math.min(p.y0, q.y0), x1: Math.max(p.x1, q.x1), y1: Math.max(p.y1, q.y1) };
}

// Grow one axis to at least `min` around its center, then shift it back inside [0, size].
function fitAxis(lo, hi, min, size) {
  if (hi - lo < min) {
    const c = (lo + hi) / 2;
    lo = Math.round(c - min / 2);
    hi = lo + min;
  }
  if (lo < 0) {
    hi -= lo;
    lo = 0;
  }
  if (hi > size) {
    lo -= hi - size;
    hi = size;
  }
  return [Math.max(0, lo), Math.min(size, hi)];
}

function finalBox(raw, width, height, pad, minW, minH) {
  const [x0, x1] = fitAxis(raw.x0 - pad, raw.x1 + pad, minW, width);
  const [y0, y1] = fitAxis(raw.y0 - pad, raw.y1 + pad, minH, height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

// Copies `png` into a width x height image at 0,0 (transparent around it), or crops it to `box`.
function blit(png, { x = 0, y = 0, width, height }) {
  const out = new PNG({ width, height });
  PNG.bitblt(png, out, x, y, Math.min(width, png.width - x), Math.min(height, png.height - y), 0, 0);
  return out;
}

// #endregion
// #region Panels and box

const panels = ["before", "after", "previous"]
  .filter((name) => values[name] !== undefined)
  .map((name) => ({ name, png: PNG.sync.read(readFileSync(values[name])), label: values[`label-${name}`] }));
// Captures of different sizes (window size, element captures, a 1× next to a 2×) are padded to the largest,
// and their sizes printed so a fallback caused by the mismatch can be traced.
const sizes = panels.map((p) => `${p.png.width}x${p.png.height}`);
const width = Math.max(...panels.map((p) => p.png.width));
const height = Math.max(...panels.map((p) => p.png.height));
for (const p of panels) if (p.png.width !== width || p.png.height !== height) p.png = blit(p.png, { width, height });

const allNotes = values.annotate === undefined ? [] : JSON.parse(readFileSync(values.annotate, "utf8"));
const names = panels.map((p) => p.name);
for (const n of allNotes)
  if (n.panel !== undefined && n.panel !== "all" && !names.includes(n.panel)) throw new Error(`unknown panel: ${n.panel} (have ${names.join(", ")}, or all)`);

// A note's extent in CSS px, [x0, y0, x1, y1]; null for a type note() rejects.
function extent(n) {
  const rect = (r, pad = 0) => [r.x - pad, r.y - pad, r.x + r.width + pad, r.y + r.height + pad];
  const around = ([x, y], pad) => [x - pad, y - pad, x + pad, y + pad];
  const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  if (n.type === "outline") return rect(n.rect, w / 2);
  if (n.type === "redline") return join(rect(n.from), rect(n.to));
  if (n.type === "arrow") return join(around(n.from, w), around(n.to, 2 * w));
  if (n.type === "marker") return around(n.at, 10);
  return null;
}

// One box for every panel: the union of each panel's difference from the after panel, widened to take in
// the part inside the image of every note, so the crop never cuts one off.
const after = panels[1].png;
let raw = null;
for (const p of panels) {
  const b = p.name === "after" ? null : diffBox(p.png, after, Number(values.threshold));
  if (b) raw = raw ? union(raw, b) : b;
}
for (const e of raw ? allNotes.map(extent) : []) {
  if (e === null) continue;
  const [x0, y0, x1, y1] = e.map((v) => v * scale);
  if (x0 < width && x1 > 0 && y0 < height && y1 > 0)
    raw = union(raw, { x0: Math.max(0, Math.floor(x0)), y0: Math.max(0, Math.floor(y0)), x1: Math.min(width, Math.ceil(x1)), y1: Math.min(height, Math.ceil(y1)) });
}
let box = null;
let reason;
if (!raw) reason = "no difference found";
else {
  const [minW, minH] = values.min.split("x").map((n) => Number(n) * scale);
  box = finalBox(raw, width, height, Number(values.pad) * scale, minW, minH);
  if ((box.width * box.height) / (width * height) > Number(values["max-area"])) {
    reason = `changed area covers most of the window (${box.width}x${box.height} of ${width}x${height})`;
    box = null;
  }
}
const view = box ?? { x: 0, y: 0, width, height };

// #endregion
// #region SVG

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const ink = esc(style.color);

// Text on a pill of the annotation color, centered on x,y (CSS px), or starting at x. Black on #f0f is 6.7:1.
// shortcut: the pill's width is estimated from the character count, measure the text if labels get clipped.
function tag(x, y, text, start = false) {
  const tw = String(text).length * 7 + 8;
  if (start) x += tw / 2;
  return `<rect x="${x - tw / 2}" y="${y - 8}" width="${tw}" height="16" rx="3" fill="${ink}"/>` +
    `<text x="${x}" y="${y + 4}" text-anchor="middle" font-size="12" fill="#000">${esc(text)}</text>`;
}

function note(n) {
  if (n.type === "outline") {
    const r = n.rect;
    // Drawn just outside the rect, so the element itself stays visible.
    return `<rect x="${r.x - w / 2}" y="${r.y - w / 2}" width="${r.width + w}" height="${r.height + w}" fill="none" stroke="${ink}" stroke-width="${w}"/>`;
  }
  if (n.type === "redline") {
    // The gap between the two rects along the axis; for nested rects, the inset of their leading edges.
    const [pos, size, cross, crossSize] = n.axis === "y" ? ["y", "height", "x", "width"] : ["x", "width", "y", "height"];
    const [p, q] = n.from[pos] <= n.to[pos] ? [n.from, n.to] : [n.to, n.from];
    const lo = p[pos] + p[size] <= q[pos] ? p[pos] + p[size] : p[pos];
    const hi = q[pos];
    const c = (Math.max(n.from[cross], n.to[cross]) + Math.min(n.from[cross] + n.from[crossSize], n.to[cross] + n.to[crossSize])) / 2;
    const pt = (along, across) => (n.axis === "y" ? [across, along] : [along, across]);
    const d = [[lo, c], [hi, c], [lo, c - 4], [lo, c + 4], [hi, c - 4], [hi, c + 4]].map(([a, b], i) => `${i % 2 ? "L" : "M"}${pt(a, b)}`);
    const value = `${+(hi - lo).toFixed(1)}px`;
    // The value above a horizontal line, right of a vertical one.
    return `<path d="${d.join(" ")}" fill="none" stroke="${ink}" stroke-width="${w}"/>` +
      (n.axis === "y" ? tag(c + 8, (lo + hi) / 2, value, true) : tag((lo + hi) / 2, c - 16, value));
  }
  if (n.type === "arrow") {
    // The head is a path of its own: resvg 2.6.2 panics on a marker-end whose line leaves a cropped canvas.
    const [[x0, y0], [x1, y1]] = [n.from, n.to];
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const [ux, uy] = [(x1 - x0) / len, (y1 - y0) / len];
    const [bx, by] = [x1 - ux * 4 * w, y1 - uy * 4 * w];
    return `<path d="M${x0} ${y0}L${bx} ${by}" stroke="${ink}" stroke-width="${w}"/>` +
      `<path d="M${x1} ${y1}L${bx - uy * 2 * w} ${by + ux * 2 * w}L${bx + uy * 2 * w} ${by - ux * 2 * w}z" fill="${ink}"/>`;
  }
  if (n.type === "marker") {
    return `<circle cx="${n.at[0]}" cy="${n.at[1]}" r="10" fill="${ink}"/>` +
      `<text x="${n.at[0]}" y="${n.at[1] + 4}" text-anchor="middle" font-size="12" fill="#000">${esc(n.n)}</text>`;
  }
  throw new Error(`unknown note type: ${n.type}`);
}

// A note outside the image is left out and reported: resvg 2.6.2 panics ("unreachable") on an element
// that is both clipped away and outside the canvas, e.g. a rect measured below the window. The crop takes in
// every note inside the image, so only those outside the image itself are left out.
const shown = [view.x / scale, view.y / scale, (view.x + view.width) / scale, (view.y + view.height) / scale];
const offImage = [];
const notes = allNotes.filter((n, i) => {
  const e = extent(n);
  const visible = e === null || (e[0] < shown[2] && e[2] > shown[0] && e[1] < shown[3] && e[3] > shown[1]);
  if (!visible) offImage.push(i);
  return visible;
});
const gap = 8 * scale;
const strip = panels.some((p) => p.label !== undefined) ? 24 * scale : 0;
const svgWidth = panels.length * view.width + (panels.length - 1) * gap;
const svgHeight = strip + view.height;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}" font-family="Inter">
<defs>
<clipPath id="panel"><rect x="${view.x / scale}" y="${view.y / scale}" width="${view.width / scale}" height="${view.height / scale}"/></clipPath>
</defs>
<rect width="${svgWidth}" height="${svgHeight}" fill="#eaeef2"/>
${panels.map((p, i) => {
  const x = i * (view.width + gap);
  const label = p.label === undefined ? "" : `<text x="${x + 8 * scale}" y="${16 * scale}" font-size="${12 * scale}" fill="#1f2328">${esc(p.label)}</text>`;
  const own = notes.filter((n) => (n.panel ?? "after") === p.name || n.panel === "all");
  // Annotations in CSS px of the full capture, shifted by the crop and clipped to the panel.
  return `${label}<image x="${x}" y="${strip}" width="${view.width}" height="${view.height}" href="data:image/png;base64,${PNG.sync.write(blit(p.png, view)).toString("base64")}"/>
<g clip-path="url(#panel)" transform="translate(${x - view.x} ${strip - view.y}) scale(${scale})">${own.map(note).join("")}</g>`;
}).join("\n")}
</svg>`;

// #endregion

await initWasm(readFileSync(new URL(import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm"))));
const inter = readFileSync(new URL("fonts/Inter-Regular.ttf", import.meta.url));
const png = new Resvg(svg, { font: { fontBuffers: [inter], loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
writeFileSync(values.out, png);
console.log(JSON.stringify({ box, cropped: box !== null, ...(reason && { reason }), ...(new Set(sizes).size > 1 && { sizes }), ...(offImage.length > 0 && { offImage }), out: values.out }));
