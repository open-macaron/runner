// PNG files as RGBA pixels (pngjs), and the rectangle type the image tools share.
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";

export { PNG };

// In image px unless a name says otherwise.
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const readPng = (file: string): PNG => PNG.sync.read(readFileSync(file));

export const pngDataUrl = (png: PNG): string => `data:image/png;base64,${PNG.sync.write(png).toString("base64")}`;

// Copies `png` into a width x height image at 0,0 (transparent around it), or crops it to the rect.
export function blit(png: PNG, { x = 0, y = 0, width, height }: { x?: number; y?: number; width: number; height: number }): PNG {
  const out = new PNG({ width, height });
  PNG.bitblt(png, out, x, y, Math.min(width, png.width - x), Math.min(height, png.height - y), 0, 0);
  return out;
}
