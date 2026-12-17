// Turns before/after captures of the same state into one image for a finding: the changed area and the notes,
// cropped the same way in every panel, panels side by side under a label strip, and annotations on top.
// Needs no Podman Desktop and no browser: SVG rendered by resvg (WebAssembly) with the bundled Inter.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { type Extent, esc, extent, type Note, noteSvg, type Style } from "../lib/annotate.ts";
import { type Command, UsageError } from "../lib/command.ts";
import { diffBox, type Edges, finalBox, union } from "../lib/crop.ts";
import { blit, type PNG, pngDataUrl, type Rect, readPng } from "../lib/png.ts";

const PANELS = ["before", "after", "previous"] as const;
type PanelName = (typeof PANELS)[number];

const compose: Command = {
  summary: "one before/after image, cropped to the change, labeled and annotated",
  usage: `compose --before A.png --after B.png [--previous C.png] --out F.png [--annotate notes.json]
         [--label-before T] [--label-after T] [--label-previous T]
         [--scale 2] [--pad 24] [--min 480x240] [--threshold 24] [--max-area 0.8] [--style '{"color":"#f0f","width":2}']

  notes.json, in CSS px of the full capture (R is { x, y, width, height }); every note takes "panel":
  "before", "after" (the default), "previous" or "all":
    [{ "type": "outline", "rect": R }, { "type": "redline", "from": R, "to": R, "axis": "x"|"y" },
     { "type": "arrow", "from": [x, y], "to": [x, y] }, { "type": "marker", "at": [x, y], "n": 1 }]
  --scale    the captures' scale (default 2, as from screenshot --scale 2; --scale 1 for plain screenshots):
             it maps the notes' CSS px, --pad and --min onto the images
  --pad, --min  around the change, in CSS px
  --threshold   per-channel difference (0-255) that counts as changed
  --max-area    above this share of the image, no crop: the full captures are used

  Prints { "box": R|null, "cropped": bool, "reason"?: string, "sizes"?: ["WxH", …], "offImage"?: [i, …], "out": path }:
  the box in image px; sizes (image px, panel order) only when the captures differ in size; offImage the indexes
  of notes left out because they fall outside the image. The crop takes in every note inside the image.`,
  async run(args) {
    const values = (() => {
      try {
        return parseArgs({
          args,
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
        }).values;
      } catch (error) {
        throw new UsageError((error as Error).message);
      }
    })();
    if (values.before === undefined || values.after === undefined || values.out === undefined) {
      throw new UsageError("--before, --after and --out are required");
    }
    const number = (name: string, text: string): number => {
      const value = Number(text);
      if (!Number.isFinite(value) || value < 0) throw new UsageError(`--${name}: a number, got ${text}`);
      return value;
    };
    const scale = number("scale", values.scale);
    if (scale === 0) throw new UsageError("--scale: above 0");
    const min = values.min.split("x").map((n) => number("min", n));
    if (min.length !== 2) throw new UsageError(`--min: WxH, got ${values.min}`);
    const style: Style = (() => {
      try {
        const parsed = JSON.parse(values.style) as Partial<Style>;
        return { color: "#f0f", width: 2, ...parsed, ...(parsed.width !== undefined && { width: Number(parsed.width) }) };
      } catch {
        throw new UsageError(`--style: JSON, got ${values.style}`);
      }
    })();

    const files: Record<PanelName, string | undefined> = { before: values.before, after: values.after, previous: values.previous };
    const labels: Record<PanelName, string | undefined> = {
      before: values["label-before"],
      after: values["label-after"],
      previous: values["label-previous"],
    };
    const panels = PANELS.flatMap((name) => {
      const file = files[name];
      return file === undefined ? [] : [{ name, png: readPng(file), label: labels[name] }];
    });
    const notes: Note[] = values.annotate === undefined ? [] : JSON.parse(readFileSync(values.annotate, "utf8"));
    const names: string[] = panels.map((p) => p.name);
    for (const n of notes) {
      if (n.panel !== undefined && n.panel !== "all" && !names.includes(n.panel)) {
        throw new Error(`unknown panel: ${n.panel} (have ${names.join(", ")}, or all)`);
      }
    }

    const result = render(panels, notes, {
      scale,
      pad: number("pad", values.pad),
      min: [min[0] ?? 0, min[1] ?? 0],
      threshold: number("threshold", values.threshold),
      maxArea: number("max-area", values["max-area"]),
      style,
    });
    await initWasm(readFileSync(new URL(import.meta.resolve("@resvg/resvg-wasm/index_bg.wasm"))));
    const inter = readFileSync(new URL("../assets/fonts/Inter-Regular.ttf", import.meta.url));
    const png = new Resvg(result.svg, { font: { fontBuffers: [inter], loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
    writeFileSync(values.out, png);
    const { box, reason, sizes, offImage } = result;
    console.log(
      JSON.stringify({
        box,
        cropped: box !== null,
        ...(reason !== undefined && { reason }),
        ...(new Set(sizes).size > 1 && { sizes }),
        ...(offImage.length > 0 && { offImage }),
        out: values.out,
      }),
    );
  },
};
export default compose;

interface Panel {
  name: PanelName;
  png: PNG;
  label: string | undefined;
}

interface Settings {
  scale: number;
  pad: number;
  min: [number, number];
  threshold: number;
  maxArea: number;
  style: Style;
}

function render(panels: Panel[], allNotes: Note[], { scale, pad, min, threshold, maxArea, style }: Settings) {
  // Captures of different sizes (window size, element captures, a 1× next to a 2×) are padded to the largest,
  // and their sizes printed so a fallback caused by the mismatch can be traced.
  const sizes = panels.map((p) => `${p.png.width}x${p.png.height}`);
  const width = Math.max(...panels.map((p) => p.png.width));
  const height = Math.max(...panels.map((p) => p.png.height));
  for (const p of panels) if (p.png.width !== width || p.png.height !== height) p.png = blit(p.png, { width, height });

  // One box for every panel: the union of each panel's difference from the after panel, widened to take in
  // the part inside the image of every note, so the crop never cuts one off.
  const after = panels.find((p) => p.name === "after")?.png;
  if (after === undefined) throw new Error("no after panel");
  let raw: Edges | null = null;
  for (const p of panels) {
    const b = p.name === "after" ? null : diffBox(p.png, after, threshold);
    if (b !== null) raw = raw === null ? b : union(raw, b);
  }
  if (raw !== null) {
    for (const e of allNotes.map((n) => extent(n, style))) {
      if (e === null) continue;
      const [x0, y0, x1, y1] = e.map((v) => v * scale) as Extent;
      if (x0 < width && x1 > 0 && y0 < height && y1 > 0) {
        raw = union(raw, {
          x0: Math.max(0, Math.floor(x0)),
          y0: Math.max(0, Math.floor(y0)),
          x1: Math.min(width, Math.ceil(x1)),
          y1: Math.min(height, Math.ceil(y1)),
        });
      }
    }
  }
  let box: Rect | null = null;
  let reason: string | undefined;
  if (raw === null) reason = "no difference found";
  else {
    box = finalBox(raw, width, height, pad * scale, min[0] * scale, min[1] * scale);
    if ((box.width * box.height) / (width * height) > maxArea) {
      reason = `changed area covers most of the window (${box.width}x${box.height} of ${width}x${height})`;
      box = null;
    }
  }
  const view = box ?? { x: 0, y: 0, width, height };

  // A note outside the image is left out and reported: resvg 2.6.2 panics ("unreachable") on an element
  // that is both clipped away and outside the canvas, e.g. a rect measured below the window. The crop takes in
  // every note inside the image, so only those outside the image itself are left out.
  const shown = [view.x / scale, view.y / scale, (view.x + view.width) / scale, (view.y + view.height) / scale] as Extent;
  const offImage: number[] = [];
  const notes = allNotes.filter((n, i) => {
    const e = extent(n, style);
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
${panels
  .map((p, i) => {
    const x = i * (view.width + gap);
    const label = p.label === undefined ? "" : `<text x="${x + 8 * scale}" y="${16 * scale}" font-size="${12 * scale}" fill="#1f2328">${esc(p.label)}</text>`;
    const own = notes.filter((n) => (n.panel ?? "after") === p.name || n.panel === "all");
    // Annotations in CSS px of the full capture, shifted by the crop and clipped to the panel.
    return `${label}<image x="${x}" y="${strip}" width="${view.width}" height="${view.height}" href="${pngDataUrl(blit(p.png, view))}"/>
<g clip-path="url(#panel)" transform="translate(${x - view.x} ${strip - view.y}) scale(${scale})">${own.map((n) => noteSvg(n, style)).join("")}</g>`;
  })
  .join("\n")}
</svg>`;
  return { svg, box, reason, sizes, offImage };
}
