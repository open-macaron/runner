// Self-test for contrast.mjs: runs the CLI as the agent does. `npm test` in this folder.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Color from "colorjs.io";

const script = new URL("contrast.mjs", import.meta.url).pathname;
const pairs = (...p) => JSON.parse(execFileSync("node", [script, ...p.flatMap((x) => ["--pairs", x]), "--json"], { encoding: "utf8" }));
const first = (pair) => pairs(pair)[0];

assert.equal(first("#000,#fff").ratio, 21.0);

const gray = first("#777,#fff");
assert.equal(gray.ratio, 4.47);
assert.equal(gray.aa.normal, false);
assert.equal(gray.aa.large, true);

assert.equal(first("rgb(118, 118, 118),#fff").ratio, 4.54);
assert.equal(first("rgb(118, 118, 118),#fff").aa.normal, true);
assert.equal(first("color(srgb 0 0 0),white").ratio, 21.0);

const expected = new Color("oklch(0.5 0 0)").contrastWCAG21(new Color("#fff"));
assert.ok(Math.abs(first("oklch(0.5 0 0),#fff").ratio - expected) < 0.01);

assert.equal(first("rgba(0,0,0,0.5),#fff").ratio, 3.94);

// 4.4999 is printed rounded down, so it can't read as a failing 4.50.
const edge = first("rgb(109, 109, 109),rgb(239, 239, 239)");
assert.deepEqual([edge.ratio, edge.aa.normal], [4.49, false]);
assert.match(execFileSync("node", [script, "--pairs", "rgb(109, 109, 109),rgb(239, 239, 239)"], { encoding: "utf8" }), /4\.49:1  AA normal ✗/);

// The comma inside parentheses must not split the pair.
assert.equal(first("rgb(0, 0, 0),rgb(255, 255, 255)").ratio, 21.0);

const dir = mkdtempSync(join(tmpdir(), "contrast-"));
const found = (size, weight) => ({ found: true, color: "rgb(118, 118, 118)", effectiveBackground: "rgb(255, 255, 255)", font: { size, weight } });
const file = join(dir, "measured.json");
writeFileSync(file, JSON.stringify({ selectors: { big: found("24px", "400"), bold: found("19px", "700"), small: found("16px", "400"), gone: { found: false } } }));
const measured = JSON.parse(execFileSync("node", [script, "--measured", file, "--json"], { encoding: "utf8" }));
assert.deepEqual(measured.map((r) => [r.selector, r.large]), [["big", true], ["bold", true], ["small", false]]);

// A hidden element is skipped; a color it can't parse, a translucent background or a background image fails its row, not the others.
const mixed = join(dir, "mixed.json");
writeFileSync(mixed, JSON.stringify({ selectors: { hidden: { ...found("16px", "400"), visible: false }, broken: { ...found("16px", "400"), effectiveBackground: "canvas" }, glass: { ...found("16px", "400"), effectiveBackground: "rgba(0, 0, 0, 0.5)" }, gradient: { ...found("16px", "400"), backgroundImage: true }, ok: found("16px", "400") } }));
const partial = spawnSync("node", [script, "--measured", mixed, "--json"], { encoding: "utf8" });
assert.equal(partial.status, 2);
assert.deepEqual(JSON.parse(partial.stdout).map((r) => [r.selector, r.skipped ?? r.error ?? r.ratio]), [
  ["hidden", "not visible"],
  ["broken", "cannot parse color: canvas"],
  ["glass", "translucent background rgba(0, 0, 0, 0.5): measure the color beneath with --pairs"],
  ["gradient", "background image or gradient under the text: measure the color beneath with --pairs"],
  ["ok", 4.54],
]);

const bad = spawnSync("node", [script, "--pairs", "nonsense,#fff"], { encoding: "utf8" });
assert.equal(bad.status, 2);

console.log("contrast self-test passed");
