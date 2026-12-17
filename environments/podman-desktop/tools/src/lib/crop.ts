// Where two captures differ, and the crop box around it (ported from pr-visual-verify's crop.cjs).
import type { PNG, Rect } from "./png.ts";

// Edges, image px: x0,y0 inclusive, x1,y1 exclusive.
export interface Edges {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

// The noise filter, in image px: a BLOCK x BLOCK cell counts only with at least BLOCK_MIN changed pixels
// (drops lone anti-aliasing pixels).
const BLOCK = 8;
const BLOCK_MIN = 3;

export function union(p: Edges, q: Edges): Edges {
  return { x0: Math.min(p.x0, q.x0), y0: Math.min(p.y0, q.y0), x1: Math.max(p.x1, q.x1), y1: Math.max(p.y1, q.y1) };
}

// The cells where a and b (same size) differ by more than `threshold` in some channel, as one box; null if none.
export function diffBox(a: PNG, b: PNG, threshold: number): Edges | null {
  const cols = Math.ceil(a.width / BLOCK);
  const counts = new Uint32Array(cols * Math.ceil(a.height / BLOCK));
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      let d = 0;
      for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs((a.data[i + c] ?? 0) - (b.data[i + c] ?? 0)));
      if (d > threshold) {
        const cell = Math.floor(y / BLOCK) * cols + Math.floor(x / BLOCK);
        counts[cell] = (counts[cell] ?? 0) + 1;
      }
    }
  }
  let box: Edges | null = null;
  counts.forEach((n, idx) => {
    if (n < BLOCK_MIN) return;
    const x0 = (idx % cols) * BLOCK;
    const y0 = Math.floor(idx / cols) * BLOCK;
    const cell = { x0, y0, x1: Math.min(x0 + BLOCK, a.width), y1: Math.min(y0 + BLOCK, a.height) };
    box = box === null ? cell : union(box, cell);
  });
  return box;
}

// Grows one axis to at least `min` around its center, then shifts it back inside [0, size].
function fitAxis(lo: number, hi: number, min: number, size: number): [number, number] {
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

// `raw` padded by `pad`, at least minWidth x minHeight, inside the width x height image.
export function finalBox(raw: Edges, width: number, height: number, pad: number, minWidth: number, minHeight: number): Rect {
  const [x0, x1] = fitAxis(raw.x0 - pad, raw.x1 + pad, minWidth, width);
  const [y0, y1] = fitAxis(raw.y0 - pad, raw.y1 + pad, minHeight, height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
