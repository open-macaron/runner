// WCAG 2.1 contrast ratios, computed instead of estimated. Needs no Podman Desktop: it works on colors.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import Color from "colorjs.io";
import { type Command, UsageError } from "../lib/command.ts";

interface Ratio {
  selector?: string;
  large?: boolean;
  fg: string;
  bg: string;
  // Rounded down to 2 decimals, so a printed 4.50 always passes AA.
  ratio: number;
  aa: { normal: boolean; large: boolean };
  aaa: { normal: boolean; large: boolean };
}
type Row = Ratio | { selector: string; skipped: string } | { selector: string; error: string };

// One selector in the JSON that `screenshot --measure` will write (a later command option).
interface Measured {
  found: boolean;
  visible?: boolean;
  color: string;
  effectiveBackground: string;
  backgroundImage?: unknown;
  font: { size: string; weight: string };
}

const contrast: Command = {
  summary: "WCAG 2.1 contrast ratios and AA/AAA results for colors",
  usage: `contrast --pairs 'FG,BG' [--pairs …] [--json]
       contrast --measured FILE.json [--json]

  --pairs FG,BG    any CSS colors (rgb(), color(srgb …), oklch(), …); alpha is composited over white
  --measured FILE  each found selector's color on its effectiveBackground, from screenshot --measure. Hidden
                   ones are skipped. A translucent background, or a background image or gradient, fails its row
                   (exit 1, after the other rows): the color beneath is unknown, so measure it and use --pairs.
  --json           the rows as JSON
  Ratios are rounded down to 2 decimals, so a printed 4.50 always passes AA.`,
  async run(args) {
    const values = (() => {
      try {
        return parseArgs({
          args,
          options: { pairs: { type: "string", multiple: true }, measured: { type: "string" }, json: { type: "boolean" } },
        }).values;
      } catch (error) {
        throw new UsageError((error as Error).message);
      }
    })();
    if (!values.pairs?.length && values.measured === undefined) throw new UsageError("--pairs or --measured is required");

    const rows: Row[] = [];
    for (const pair of values.pairs ?? []) {
      const [fg, bg] = splitPair(pair);
      // A color it can't read is wrong usage here: the agent typed it.
      rows.push(check(parseOr(fg, UsageError), parseOr(bg, UsageError), fg, bg));
    }
    if (values.measured !== undefined) rows.push(...measured(values.measured));

    print(rows, values.json === true);
    return rows.some((row) => "error" in row) ? 1 : 0;
  },
};
export default contrast;

// Splits on the comma outside parentheses: 'rgb(0, 0, 0),#fff'.
function splitPair(pair: string): [string, string] {
  let depth = 0;
  for (let i = 0; i < pair.length; i++) {
    if (pair[i] === "(") depth++;
    else if (pair[i] === ")") depth--;
    else if (pair[i] === "," && depth === 0) return [pair.slice(0, i).trim(), pair.slice(i + 1).trim()];
  }
  throw new UsageError(`not a 'FG,BG' pair: ${pair}`);
}

function parseOr(text: string, ErrorType: new (message: string) => Error): Color {
  try {
    return new Color(text);
  } catch {
    throw new ErrorType(`cannot parse color: ${text}`);
  }
}

// `top` over `bottom`, alpha composited. Channels round to 8 bits like the browser's paint, so 50% black on
// white is #808080 (3.949), not 3.977.
function over(top: Color, bottom: Color): Color {
  const [t, b] = [top.to("srgb"), bottom.to("srgb")];
  const alpha = t.alpha ?? 1;
  const coords = t.coords.map((c, i) => Math.round(((c ?? 0) * alpha + (b.coords[i] ?? 0) * (1 - alpha)) * 255) / 255);
  return new Color("srgb", coords as [number, number, number]);
}

function check(fgColor: Color, bgColor: Color, fg: string, bg: string, extra: { selector?: string; large?: boolean } = {}): Ratio {
  const background = over(bgColor, new Color("white"));
  const ratio = over(fgColor, background).contrastWCAG21(background);
  return {
    ...extra,
    fg,
    bg,
    // Down, never up: rounding 4.497 to 4.50 would print a failing ratio as a pass.
    ratio: Math.floor(ratio * 100) / 100,
    aa: { normal: ratio >= 4.5, large: ratio >= 3 },
    aaa: { normal: ratio >= 7, large: ratio >= 4.5 },
  };
}

function measured(file: string): Row[] {
  const { selectors } = JSON.parse(readFileSync(file, "utf8")) as { selectors: Record<string, Measured> };
  const rows: Row[] = [];
  for (const [selector, m] of Object.entries(selectors)) {
    if (!m.found) continue;
    if (m.visible === false) {
      rows.push({ selector, skipped: "not visible" });
      continue;
    }
    // WCAG large text: 24px, or 18.66px (14pt) bold.
    const size = Number.parseFloat(m.font.size);
    const large = size >= 24 || (size >= 18.66 && Number(m.font.weight) >= 700);
    try {
      if (m.backgroundImage) throw new Error("background image or gradient under the text: measure the color beneath with --pairs");
      const background = parseOr(m.effectiveBackground, Error);
      if ((background.alpha ?? 1) < 1) throw new Error(`translucent background ${m.effectiveBackground}: measure the color beneath with --pairs`);
      rows.push(check(parseOr(m.color, Error), background, m.color, m.effectiveBackground, { selector, large }));
    } catch (error) {
      rows.push({ selector, error: (error as Error).message });
    }
  }
  return rows;
}

function print(rows: Row[], json: boolean): void {
  if (json) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  const mark = (ok: boolean): string => (ok ? "✓" : "✗");
  for (const row of rows) {
    if ("skipped" in row) console.log(`${row.selector}: skipped, ${row.skipped}`);
    else if ("error" in row) console.log(`${row.selector}: ${row.error}`);
    else {
      const label = row.selector === undefined ? "" : `${row.selector} (${row.large ? "large" : "normal"} text): `;
      console.log(
        `${label}${row.fg} on ${row.bg}: ${row.ratio.toFixed(2)}:1  AA normal ${mark(row.aa.normal)}  AA large ${mark(row.aa.large)}  AAA normal ${mark(row.aaa.normal)}  AAA large ${mark(row.aaa.large)}`,
      );
    }
  }
}
