// Annotations drawn on a capture, as SVG in CSS px of the full capture: outlines, redlines with their value,
// arrows and numbered markers.
import type { Rect } from "./png.ts";

export type Point = [number, number];
// Which panel of a composite a note is drawn on; "after" when left out.
export type Panel = "before" | "after" | "previous" | "all";
export type Note = { panel?: Panel } & (
  | { type: "outline"; rect: Rect }
  | { type: "redline"; from: Rect; to: Rect; axis?: "x" | "y" }
  | { type: "arrow"; from: Point; to: Point }
  | { type: "marker"; at: Point; n: number | string }
);

export interface Style {
  color: string;
  width: number;
}

// [x0, y0, x1, y1] in CSS px.
export type Extent = [number, number, number, number];

const esc = (s: unknown): string => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// How far a note reaches, so a crop can take it in; null for an unknown type, which noteSvg rejects.
export function extent(n: Note, { width: w }: Style): Extent | null {
  const rect = (r: Rect, pad = 0): Extent => [r.x - pad, r.y - pad, r.x + r.width + pad, r.y + r.height + pad];
  const around = ([x, y]: Point, pad: number): Extent => [x - pad, y - pad, x + pad, y + pad];
  const join = (a: Extent, b: Extent): Extent => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  switch (n.type) {
    case "outline":
      return rect(n.rect, w / 2);
    case "redline":
      return join(rect(n.from), rect(n.to));
    case "arrow":
      return join(around(n.from, w), around(n.to, 2 * w));
    case "marker":
      return around(n.at, 10);
    default:
      return null;
  }
}

export function noteSvg(n: Note, style: Style): string {
  const ink = esc(style.color);
  const w = style.width;
  // Text on a pill of the annotation color, centered on x,y, or starting at x. Black on #f0f is 6.7:1.
  // Shortcut: the pill's width is estimated from the character count; measure the text if labels get clipped.
  const tag = (x: number, y: number, text: string, start = false): string => {
    const tw = text.length * 7 + 8;
    const cx = start ? x + tw / 2 : x;
    return (
      `<rect x="${cx - tw / 2}" y="${y - 8}" width="${tw}" height="16" rx="3" fill="${ink}"/>` +
      `<text x="${cx}" y="${y + 4}" text-anchor="middle" font-size="12" fill="#000">${esc(text)}</text>`
    );
  };
  switch (n.type) {
    case "outline": {
      const r = n.rect;
      // Drawn just outside the rect, so the element itself stays visible.
      return `<rect x="${r.x - w / 2}" y="${r.y - w / 2}" width="${r.width + w}" height="${r.height + w}" fill="none" stroke="${ink}" stroke-width="${w}"/>`;
    }
    case "redline": {
      // The gap between the two rects along the axis; for nested rects, the inset of their leading edges.
      const vertical = n.axis === "y";
      const pos = (r: Rect): number => (vertical ? r.y : r.x);
      const size = (r: Rect): number => (vertical ? r.height : r.width);
      const cross = (r: Rect): number => (vertical ? r.x : r.y);
      const crossSize = (r: Rect): number => (vertical ? r.width : r.height);
      const [p, q] = pos(n.from) <= pos(n.to) ? [n.from, n.to] : [n.to, n.from];
      const lo = pos(p) + size(p) <= pos(q) ? pos(p) + size(p) : pos(p);
      const hi = pos(q);
      const c = (Math.max(cross(n.from), cross(n.to)) + Math.min(cross(n.from) + crossSize(n.from), cross(n.to) + crossSize(n.to))) / 2;
      const pt = (along: number, across: number): string => (vertical ? `${across},${along}` : `${along},${across}`);
      const ends: Point[] = [[lo, c], [hi, c], [lo, c - 4], [lo, c + 4], [hi, c - 4], [hi, c + 4]];
      const d = ends.map(([a, b], i) => `${i % 2 ? "L" : "M"}${pt(a, b)}`);
      const value = `${+(hi - lo).toFixed(1)}px`;
      // The value above a horizontal line, right of a vertical one.
      return (
        `<path d="${d.join(" ")}" fill="none" stroke="${ink}" stroke-width="${w}"/>` +
        (vertical ? tag(c + 8, (lo + hi) / 2, value, true) : tag((lo + hi) / 2, c - 16, value))
      );
    }
    case "arrow": {
      // The head is a path of its own: resvg 2.6.2 panics on a marker-end whose line leaves a cropped canvas.
      const [[x0, y0], [x1, y1]] = [n.from, n.to];
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      const [ux, uy] = [(x1 - x0) / len, (y1 - y0) / len];
      const [bx, by] = [x1 - ux * 4 * w, y1 - uy * 4 * w];
      return (
        `<path d="M${x0} ${y0}L${bx} ${by}" stroke="${ink}" stroke-width="${w}"/>` +
        `<path d="M${x1} ${y1}L${bx - uy * 2 * w} ${by + ux * 2 * w}L${bx + uy * 2 * w} ${by - ux * 2 * w}z" fill="${ink}"/>`
      );
    }
    case "marker":
      return (
        `<circle cx="${n.at[0]}" cy="${n.at[1]}" r="10" fill="${ink}"/>` +
        `<text x="${n.at[0]}" y="${n.at[1] + 4}" text-anchor="middle" font-size="12" fill="#000">${esc(n.n)}</text>`
      );
    default:
      throw new Error(`unknown note type: ${(n as { type: unknown }).type}`);
  }
}

export { esc };
