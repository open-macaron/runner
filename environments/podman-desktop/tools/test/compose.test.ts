// compose through the CLI: synthetic 2× captures with a known changed rectangle (the cases of pr-visual-verify's
// crop.selftest.cjs), then the composite's size and its pixels. Needs no browser.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { PNG } from "pngjs";
import { runCli } from "./helpers.ts";

const W = 2902;
const H = 1950;
const GAP = 16; // between panels: 8 CSS px at 2×

const dir = mkdtempSync(join(tmpdir(), "compose-"));
let files = 0;

// A white image with black rects [x, y, w, h].
function img(rects: number[][], width = W, height = H): string {
  const png = new PNG({ width, height });
  png.data.fill(255);
  for (const [x = 0, y = 0, w = 0, h = 0] of rects)
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) png.data.fill(0, (yy * width + xx) * 4, (yy * width + xx) * 4 + 3);
  const file = join(dir, `${files++}.png`);
  writeFileSync(file, PNG.sync.write(png));
  return file;
}

const notesFile = (notes: object[]): string => {
  const file = join(dir, `${files++}-notes.json`);
  writeFileSync(file, JSON.stringify(notes));
  return file;
};

interface Report {
  box: { x: number; y: number; width: number; height: number } | null;
  cropped: boolean;
  reason?: string;
  sizes?: string[];
  offImage?: number[];
  out: string;
  png: PNG;
}

async function run(...args: string[]): Promise<Report> {
  const out = join(dir, `${files++}-composite.png`);
  const r = await runCli("http://127.0.0.1:1", ["compose", ...args, "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.out, out);
  return { ...report, png: PNG.sync.read(readFileSync(out)) };
}

let blank: string;
let mid: string;
let m: Report;
before(async () => {
  blank = img([]);
  mid = img([[1400, 900, 40, 20], [100, 100, 1, 1]]); // the change, and a lone noise pixel
  m = await run("--before", blank, "--after", mid);
});

test("crop: block-aligned, padded, at least the minimum, noise ignored", () => {
  // raw 1400..1440 x 900..920, block-aligned to y 896..920, padded by 48, grown to 960x480 around the center
  assert.equal(m.cropped, true);
  assert.deepEqual(m.box, { x: 940, y: 668, width: 960, height: 480 }, "a lone noise pixel must not widen the box");
  assert.equal(m.png.width, 2 * 960 + GAP);
  assert.equal(m.png.height, 480, "no label flags, no label strip");
  assert.equal(m.sizes, undefined, "sizes only when they differ");
  assert.equal(m.offImage, undefined, "offImage only when a note was left out");
});

test("crop: clamped to the corner, still the minimum size", async () => {
  const corner = await run("--before", blank, "--after", img([[0, 0, 30, 30]]));
  assert.deepEqual(corner.box, { x: 0, y: 0, width: 960, height: 480 });
});

test("no crop when the change is most of the window", async () => {
  const big = await run("--before", blank, "--after", img([[0, 0, W, H - 10]]));
  assert.equal(big.cropped, false);
  assert.equal(big.box, null);
  assert.match(big.reason ?? "", /most of the window/);
  assert.equal(big.png.width, 2 * W + GAP);
});

test("no crop when nothing changed", async () => {
  const same = await run("--before", blank, "--after", img([]));
  assert.equal(same.cropped, false);
  assert.equal(same.reason, "no difference found");
});

test("--previous: a third panel, the same box", async () => {
  const three = await run("--before", blank, "--after", mid, "--previous", blank);
  assert.deepEqual(three.box, m.box);
  assert.equal(three.png.width, 3 * 960 + 2 * GAP);
});

test("annotations and labels", async () => {
  // CSS px; the change is at 700,450 20x10. The 2 CSS px (4 px) outline sits just outside the rect, whose
  // left edge is at 1400 - box.x px in each panel.
  const rect = { x: 700, y: 450, width: 20, height: 10 };
  const notes = notesFile([
    { type: "outline", rect, panel: "after" },
    { type: "redline", from: rect, to: { x: 760, y: 440, width: 40, height: 30 }, axis: "x" },
    { type: "arrow", from: [620, 400], to: [690, 445] },
    { type: "marker", at: [690, 430], n: 1 },
  ]);
  const labeled = await run(
    "--before", blank, "--after", mid, "--annotate", notes,
    "--label-before", "abc123 · light · 1451×975", "--label-after", "def456 · light · 1451×975",
  );
  const box = labeled.box;
  assert.ok(box !== null && m.box !== null);
  assert.ok(box.x < m.box.x && box.y < m.box.y, "the arrow's tail widens the crop up and left");
  const strip = labeled.png.height - box.height;
  assert.ok(strip > 0, "labels add a strip above the panels");
  const pixel = (x: number, y: number): number[] => [...labeled.png.data.subarray((y * labeled.png.width + x) * 4, (y * labeled.png.width + x) * 4 + 3)];
  const y = strip + (900 - box.y) + 10;
  const edge = pixel(box.width + GAP + (1400 - box.x) - 2, y);
  [255, 0, 255].forEach((v, i) => assert.ok(Math.abs((edge[i] ?? 0) - v) <= 2, `outline pixel is #f0f, got ${edge}`));
  assert.deepEqual(pixel(1400 - box.x - 2, y), [255, 255, 255], "panel: after leaves the before panel alone");
  // Text renders (Inter is found): the strip over the before panel has dark label pixels on its light gray.
  let dark = 0;
  for (let yy = 0; yy < strip; yy++) for (let xx = 0; xx < box.width; xx++) if ((pixel(xx, yy)[0] ?? 255) < 100) dark++;
  assert.ok(dark > 100, `label text in the strip, got ${dark} dark pixels`);
});

test("a note for a panel that isn't there is an error, not dropped", async () => {
  const rect = { x: 700, y: 450, width: 20, height: 10 };
  for (const panel of ["After", "previous"]) {
    const r = await runCli("http://127.0.0.1:1", [
      "compose", "--before", blank, "--after", mid, "--annotate", notesFile([{ type: "outline", rect, panel }]), "--out", join(dir, "x.png"),
    ]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`unknown panel: ${panel}`));
  }
});

test("different sizes: padded to the larger, sizes reported", async () => {
  // Everything outside the smaller image differs, so no crop.
  const sizes = await run("--before", img([], 1000, 600), "--after", img([], 1200, 700));
  assert.equal(sizes.cropped, false);
  assert.equal(sizes.png.width, 2 * 1200 + GAP);
  assert.equal(sizes.png.height, 700);
  assert.deepEqual(sizes.sizes, ["1000x600", "1200x700"], "image px, panel order");
});

test("a note outside the image is left out and reported, not a crash", async () => {
  const notes = notesFile([{ type: "outline", rect: { x: 0, y: 5000, width: 100, height: 20 } }, { type: "marker", at: [700, 450], n: 1 }]);
  const off = await run("--before", blank, "--after", mid, "--annotate", notes);
  assert.deepEqual(off.offImage, [0]);
});

test("an outline far from the change widens the crop instead of being left out", async () => {
  const far = await run("--before", blank, "--after", mid, "--annotate", notesFile([{ type: "outline", rect: { x: 50, y: 50, width: 100, height: 30 } }]));
  assert.equal(far.cropped, true);
  assert.ok(far.box !== null && far.box.x <= 98 && far.box.y <= 98 && far.box.x + far.box.width >= 1440, `crop takes in the outline, got ${JSON.stringify(far.box)}`);
  assert.equal(far.offImage, undefined);
});

test("an arrow leaving the image draws its head without resvg's marker panic", async () => {
  const arrow = await run("--before", blank, "--after", mid, "--annotate", notesFile([{ type: "arrow", from: [710, 455], to: [710, 2000] }]));
  assert.equal(arrow.cropped, true);
  assert.equal(arrow.offImage, undefined);
});

test("wrong usage exits 2", async () => {
  for (const args of [[], ["--before", "a.png", "--after", "b.png"], ["--before", "a.png", "--after", "b.png", "--out", "c.png", "--scale", "x"], ["--nope"]]) {
    const r = await runCli("http://127.0.0.1:1", ["compose", ...args]);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stderr}`);
    assert.match(r.stderr, /usage: cli\.ts compose/);
  }
});
