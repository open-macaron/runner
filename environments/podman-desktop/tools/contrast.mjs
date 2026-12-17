// WCAG 2.1 contrast ratios, computed instead of estimated.
//
//   node "$MACARON_ENV/tools/contrast.mjs" --pairs 'FG,BG' [--pairs …] [--json]
//   node "$MACARON_ENV/tools/contrast.mjs" --measured FILE.json [--json]
//
// --measured reads the JSON of `screenshot.mjs --measure`: each found selector's color on its effectiveBackground.
// Selectors that aren't found are left out; those that aren't visible are listed as skipped.
// A translucent effectiveBackground, or a background image or gradient under the text, fails its row: the color beneath
// is unknown, so measure it and use --pairs.
// Ratios are rounded down to 2 decimals, so a printed 4.50 always passes AA.
// Exit 0, or 2 on bad usage, an unparsable color, a translucent background or a background image (with --measured, after printing the other rows).
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import Color from "colorjs.io";

const { values } = parseArgs({ options: { pairs: { type: "string", multiple: true }, measured: { type: "string" }, json: { type: "boolean" } } });
const fail = (message) => {
  console.error(message);
  process.exit(2);
};
if (!values.pairs?.length && values.measured === undefined) fail("usage: contrast.mjs --pairs 'FG,BG' … | --measured FILE.json [--json]");

const parse = (text) => {
  try {
    return new Color(text.trim());
  } catch {
    throw new Error(`cannot parse color: ${text}`);
  }
};

// Alpha is composited: a translucent background over white, then the foreground over that.
// Channels round to 8 bits like the browser's paint, so 50% black on white is #808080 (3.949), not 3.977.
const over = (top, bottom) => {
  const [t, b] = [top.to("srgb"), bottom.to("srgb")];
  const alpha = t.alpha;
  return new Color("srgb", t.coords.map((c, i) => Math.round((c * alpha + b.coords[i] * (1 - alpha)) * 255) / 255));
};

const splitPair = (pair) => {
  let depth = 0;
  for (let i = 0; i < pair.length; i++) {
    if (pair[i] === "(") depth++;
    else if (pair[i] === ")") depth--;
    else if (pair[i] === "," && depth === 0) return [pair.slice(0, i), pair.slice(i + 1)];
  }
  return fail(`not a 'FG,BG' pair: ${pair}`);
};

const check = (fgText, bgText, extra) => {
  const bg = over(parse(bgText), new Color("white"));
  const ratio = over(parse(fgText), bg).contrastWCAG21(bg);
  return {
    ...extra,
    fg: fgText.trim(),
    bg: bgText.trim(),
    // Down, never up: rounding 4.497 to 4.50 would print a failing ratio as a pass.
    ratio: Math.floor(ratio * 100) / 100,
    aa: { normal: ratio >= 4.5, large: ratio >= 3 },
    aaa: { normal: ratio >= 7, large: ratio >= 4.5 },
  };
};

const results = [];
for (const pair of values.pairs ?? []) {
  try {
    results.push(check(...splitPair(pair), {}));
  } catch (error) {
    fail(error.message);
  }
}
if (values.measured !== undefined) {
  const { selectors } = JSON.parse(readFileSync(values.measured, "utf8"));
  for (const [selector, m] of Object.entries(selectors)) {
    if (!m.found) continue;
    if (m.visible === false) {
      results.push({ selector, skipped: "not visible" });
      continue;
    }
    const size = Number.parseFloat(m.font.size);
    const large = size >= 24 || (size >= 18.66 && Number(m.font.weight) >= 700);
    try {
      if (m.backgroundImage) throw new Error("background image or gradient under the text: measure the color beneath with --pairs");
      if (parse(m.effectiveBackground).alpha < 1) throw new Error(`translucent background ${m.effectiveBackground}: measure the color beneath with --pairs`);
      results.push(check(m.color, m.effectiveBackground, { selector, large }));
    } catch (error) {
      results.push({ selector, error: error.message });
    }
  }
  if (results.some((r) => r.error !== undefined)) process.exitCode = 2;
}

if (values.json) console.log(JSON.stringify(results, null, 2));
else {
  const mark = (ok) => (ok ? "✓" : "✗");
  for (const r of results) {
    if (r.skipped !== undefined || r.error !== undefined) {
      console.log(`${r.selector}: ${r.skipped === undefined ? r.error : `skipped, ${r.skipped}`}`);
      continue;
    }
    const label = r.selector === undefined ? "" : `${r.selector} (${r.large ? "large" : "normal"} text): `;
    console.log(`${label}${r.fg} on ${r.bg}: ${r.ratio.toFixed(2)}:1  AA normal ${mark(r.aa.normal)}  AA large ${mark(r.aa.large)}  AAA normal ${mark(r.aaa.normal)}  AAA large ${mark(r.aaa.large)}`);
  }
}
