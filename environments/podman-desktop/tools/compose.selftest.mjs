// Self-test for compose.mjs, through its CLI: synthetic 2× captures with a known changed rectangle
// (the cases of pr-visual-verify's crop.selftest.cjs), then the composite's size and an outline pixel.
//
//   npm test
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const W = 2902;
const H = 1950;
const GAP = 16; // between panels: 8 CSS px at 2×
const compose = fileURLToPath(new URL("compose.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "compose-"));
let files = 0;

// White image with black rects [x, y, w, h].
function img(rects, width = W, height = H) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  for (const [x, y, w, h] of rects)
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) png.data.fill(0, (yy * width + xx) * 4, (yy * width + xx) * 4 + 3);
  const file = join(dir, `${files++}.png`);
  writeFileSync(file, PNG.sync.write(png));
  return file;
}

function run(...args) {
  const out = join(dir, `${files++}-composite.png`);
  const report = JSON.parse(execFileSync(process.execPath, [compose, ...args, "--out", out], { encoding: "utf8" }));
  assert.equal(report.out, out);
  return { ...report, png: PNG.sync.read(readFileSync(out)) };
}

const blank = img([]);
const mid = img([[1400, 900, 40, 20], [100, 100, 1, 1]]); // the change, and a lone noise pixel

// mid: raw 1400..1440 x 900..920, block-aligned to y 896..920, padded by 48, snapped to 960x480 around the center
const m = run("--before", blank, "--after", mid);
assert.equal(m.cropped, true);
assert.deepEqual(m.box, { x: 940, y: 668, width: 960, height: 480 }, "lone noise pixel must not widen the box");
assert.equal(m.png.width, 2 * 960 + GAP);
assert.equal(m.png.height, 480, "no label flags, no label strip");
assert.equal(m.sizes, undefined, "sizes only when they differ");

// corner: clamped to 0,0 and still the minimum size
const corner = run("--before", blank, "--after", img([[0, 0, 30, 30]]));
assert.deepEqual(corner.box, { x: 0, y: 0, width: 960, height: 480 });

// big: the changed area is most of the window, the full image is used
const big = run("--before", blank, "--after", img([[0, 0, W, H - 10]]));
assert.equal(big.cropped, false);
assert.equal(big.box, null);
assert.match(big.reason, /most of the window/);
assert.equal(big.png.width, 2 * W + GAP);

// same: identical, the full image is used
const same = run("--before", blank, "--after", img([]));
assert.equal(same.cropped, false);
assert.equal(same.reason, "no difference found");

// --previous: a third panel, the same box
const three = run("--before", blank, "--after", mid, "--previous", blank);
assert.deepEqual(three.box, m.box);
assert.equal(three.png.width, 3 * 960 + 2 * GAP);

// Annotations (CSS px; the change is at 700,450 20x10) and labels: the 2 CSS px (4 px) outline sits just
// outside the rect, whose left edge is at 1400 - box.x px in each panel.
const notes = join(dir, "notes.json");
const rect = { x: 700, y: 450, width: 20, height: 10 };
writeFileSync(notes, JSON.stringify([
  { type: "outline", rect, panel: "after" },
  { type: "redline", from: rect, to: { x: 760, y: 440, width: 40, height: 30 }, axis: "x" },
  { type: "arrow", from: [620, 400], to: [690, 445] },
  { type: "marker", at: [690, 430], n: 1 },
]));
const labeled = run("--before", blank, "--after", mid, "--annotate", notes, "--label-before", "abc123 · light · 1451×975", "--label-after", "def456 · light · 1451×975");
const { box } = labeled;
assert.ok(box.x < m.box.x && box.y < m.box.y, "the arrow's tail widens the crop up and left");
const strip = labeled.png.height - box.height;
assert.ok(strip > 0, "labels add a strip above the panels");
const pixel = (x, y) => [...labeled.png.data.subarray((y * labeled.png.width + x) * 4, (y * labeled.png.width + x) * 4 + 3)];
const y = strip + (900 - box.y) + 10;
const edge = pixel(box.width + GAP + (1400 - box.x) - 2, y);
[255, 0, 255].forEach((v, i) => assert.ok(Math.abs(edge[i] - v) <= 2, `outline pixel is #f0f, got ${edge}`));
assert.deepEqual(pixel(1400 - box.x - 2, y), [255, 255, 255], "panel: after leaves the before panel alone");
// Text renders (Inter is found): the strip over the before panel has dark label pixels on its light gray.
let dark = 0;
for (let yy = 0; yy < strip; yy++) for (let xx = 0; xx < box.width; xx++) if (pixel(xx, yy)[0] < 100) dark++;
assert.ok(dark > 100, `label text in the strip, got ${dark} dark pixels`);

// A note for a panel that isn't there (a typo, or "previous" without --previous) is an error, not dropped.
for (const panel of ["After", "previous"]) {
  writeFileSync(notes, JSON.stringify([{ type: "outline", rect, panel }]));
  const args = [compose, "--before", blank, "--after", mid, "--annotate", notes, "--out", join(dir, "x.png")];
  assert.throws(() => execFileSync(process.execPath, args, { stdio: "pipe" }), (e) => e.stderr.includes(`unknown panel: ${panel}`));
}

// different sizes: padded to the larger (here everything outside the smaller image differs, so no crop)
const sizes = run("--before", img([], 1000, 600), "--after", img([], 1200, 700));
assert.equal(sizes.cropped, false);
assert.equal(sizes.png.width, 2 * 1200 + GAP);
assert.equal(sizes.png.height, 700);
assert.deepEqual(sizes.sizes, ["1000x600", "1200x700"], "different sizes are reported (image px, panel order)");

// a note outside the image (a rect measured below the window) is left out and reported, not a crash
const offNotes = join(dir, "off.json");
writeFileSync(offNotes, JSON.stringify([{ type: "outline", rect: { x: 0, y: 5000, width: 100, height: 20 } }, { type: "marker", at: [700, 450], n: 1 }]));
const off = run("--before", blank, "--after", mid, "--annotate", offNotes);
assert.deepEqual(off.offImage, [0]);
assert.equal(m.offImage, undefined, "offImage only when a note was left out");

// an outline far from the change, inside the image, widens the crop instead of being left out
writeFileSync(offNotes, JSON.stringify([{ type: "outline", rect: { x: 50, y: 50, width: 100, height: 30 } }]));
const far = run("--before", blank, "--after", mid, "--annotate", offNotes);
assert.equal(far.cropped, true);
assert.ok(far.box.x <= 98 && far.box.y <= 98 && far.box.x + far.box.width >= 1440, `crop takes in the outline, got ${JSON.stringify(far.box)}`);
assert.equal(far.offImage, undefined);

// an arrow from inside the crop to well outside the image draws its head without resvg's marker panic
writeFileSync(offNotes, JSON.stringify([{ type: "arrow", from: [710, 455], to: [710, 2000] }]));
const arrow = run("--before", blank, "--after", mid, "--annotate", offNotes);
assert.equal(arrow.cropped, true);
assert.equal(arrow.offImage, undefined);

rmSync(dir, { recursive: true });
console.log("compose self-test passed");
