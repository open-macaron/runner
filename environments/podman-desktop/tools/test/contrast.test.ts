// contrast needs no browser: it works on colors.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Color from "colorjs.io";
import { runCli } from "./helpers.ts";

const cli = (...args: string[]) => runCli("http://127.0.0.1:1", ["contrast", ...args]);
const rows = async (...args: string[]) => {
  const r = await cli(...args, "--json");
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const pair = async (fgBg: string) => (await rows("--pairs", fgBg))[0];

test("ratios of plain colors", async () => {
  assert.equal((await pair("#000,#fff")).ratio, 21);
  const gray = await pair("#777,#fff");
  assert.equal(gray.ratio, 4.47);
  assert.deepEqual([gray.aa.normal, gray.aa.large], [false, true]);
  const passing = await pair("rgb(118, 118, 118),#fff");
  assert.deepEqual([passing.ratio, passing.aa.normal], [4.54, true]);
});

test("any CSS color", async () => {
  assert.equal((await pair("color(srgb 0 0 0),white")).ratio, 21);
  const expected = new Color("oklch(0.5 0 0)").contrastWCAG21(new Color("#fff"));
  assert.ok(Math.abs((await pair("oklch(0.5 0 0),#fff")).ratio - expected) < 0.01);
});

test("alpha is composited like the browser paints it", async () => {
  assert.equal((await pair("rgba(0,0,0,0.5),#fff")).ratio, 3.94);
});

test("rounded down: 4.4999 can't read as a passing 4.50", async () => {
  const edge = await pair("rgb(109, 109, 109),rgb(239, 239, 239)");
  assert.deepEqual([edge.ratio, edge.aa.normal], [4.49, false]);
  const r = await cli("--pairs", "rgb(109, 109, 109),rgb(239, 239, 239)");
  assert.match(r.stdout, /4\.49:1 {2}AA normal ✗/);
});

test("the comma inside parentheses doesn't split the pair", async () => {
  assert.equal((await pair("rgb(0, 0, 0),rgb(255, 255, 255)")).ratio, 21);
});

test("several --pairs, one row each", async () => {
  assert.deepEqual((await rows("--pairs", "#000,#fff", "--pairs", "#fff,#fff")).map((row: { ratio: number }) => row.ratio), [21, 1]);
});

const found = (size: string, weight: string) => ({
  found: true,
  color: "rgb(118, 118, 118)",
  effectiveBackground: "rgb(255, 255, 255)",
  font: { size, weight },
});
const measuredFile = (selectors: object): string => {
  const file = join(mkdtempSync(join(tmpdir(), "contrast-")), "measured.json");
  writeFileSync(file, JSON.stringify({ selectors }));
  return file;
};

test("--measured: large text by size or weight, missing selectors left out", async () => {
  const file = measuredFile({ big: found("24px", "400"), bold: found("19px", "700"), small: found("16px", "400"), gone: { found: false } });
  assert.deepEqual(
    (await rows("--measured", file)).map((row: { selector: string; large: boolean }) => [row.selector, row.large]),
    [["big", true], ["bold", true], ["small", false]],
  );
});

test("--measured: a row it can't measure fails that row, prints the others, exit 1", async () => {
  const normal = found("16px", "400");
  const file = measuredFile({
    hidden: { ...normal, visible: false },
    broken: { ...normal, effectiveBackground: "canvas" },
    glass: { ...normal, effectiveBackground: "rgba(0, 0, 0, 0.5)" },
    gradient: { ...normal, backgroundImage: true },
    ok: normal,
  });
  const r = await cli("--measured", file, "--json");
  assert.equal(r.status, 1);
  assert.deepEqual(
    JSON.parse(r.stdout).map((row: { selector: string; skipped?: string; error?: string; ratio?: number }) => [row.selector, row.skipped ?? row.error ?? row.ratio]),
    [
      ["hidden", "not visible"],
      ["broken", "cannot parse color: canvas"],
      ["glass", "translucent background rgba(0, 0, 0, 0.5): measure the color beneath with --pairs"],
      ["gradient", "background image or gradient under the text: measure the color beneath with --pairs"],
      ["ok", 4.54],
    ],
  );
});

test("wrong usage exits 2", async () => {
  for (const args of [[], ["--pairs", "nonsense,#fff"], ["--pairs", "#000"], ["--nope"]]) {
    const r = await cli(...args);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stderr}`);
    assert.match(r.stderr, /usage: cli\.ts contrast/);
  }
});
