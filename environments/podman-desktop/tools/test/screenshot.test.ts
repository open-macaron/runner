import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { type FakeApp, pixel, pngSize, startFakeApp } from "./helpers.ts";

const THEMES = ["light", "dark", "hc-light", "hc-dark"];
// The fake app's page background per theme (fake-app.html).
const BACKGROUND: Record<string, number[]> = { light: [255, 255, 255], dark: [17, 17, 17], "hc-light": [255, 253, 224], "hc-dark": [0, 0, 0] };

let app: FakeApp;
let viewportWidth: number;
const out = (name: string): string => join(app.dir, name);
const appearance = (): Promise<string | undefined> => app.page.evaluate(() => window.getConfigurationValue<string>("preferences.appearance"));
const devicePixelRatio = (): Promise<number> => app.page.evaluate(() => window.devicePixelRatio);
const cssSize = (selector: string): Promise<{ width: number; height: number }> =>
  app.page.evaluate((sel) => {
    const rect = document.querySelector(sel)?.getBoundingClientRect();
    if (rect === undefined) throw new Error(`no ${sel}`);
    return { width: rect.width, height: rect.height };
  }, selector);

before(async () => {
  app = await startFakeApp();
  viewportWidth = await app.page.evaluate(() => window.innerWidth);
});
after(() => app.close());
// Every test starts in the dark theme, scrolled to the top, with a quick fake renderer.
beforeEach(async () => {
  await app.page.evaluate(async () => {
    window.applyDelayMs = 100;
    window.scrollTo(0, 0);
    await window.updateConfigurationValue("preferences.appearance", "dark");
  });
  await app.page.waitForFunction(() => document.documentElement.classList.contains("dark"));
});

test("the whole window", async () => {
  const r = await app.cli("screenshot", "--out", out("plain.png"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `saved ${out("plain.png")}`);
  assert.equal(pngSize(out("plain.png")).width, viewportWidth);
});

test("--scale 2", async () => {
  const r = await app.cli("screenshot", "--out", out("scaled.png"), "--scale", "2");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(pngSize(out("scaled.png")).width, 2 * viewportWidth);
  assert.equal(await devicePixelRatio(), 1, "scale restored");
});

test("--scale 2 --selector, above and below the fold", async () => {
  for (const selector of ["#box", "#low"]) {
    const file = out(`scaled-${selector.slice(1)}.png`);
    const r = await app.cli("screenshot", "--out", file, "--scale", "2", "--selector", selector);
    assert.equal(r.status, 0, r.stderr);
    const css = await cssSize(selector);
    assert.deepEqual(pngSize(file), { width: 2 * css.width, height: 2 * css.height }, selector);
    if (selector === "#low") assert.deepEqual(await pixel(app.page, file, "center"), [255, 0, 0], "the clip lands on #low");
  }
});

test("--scale 2 --selector, page already scrolled", async () => {
  await app.page.evaluate(() => window.scrollTo(0, 500));
  const r = await app.cli("screenshot", "--out", out("scrolled-low.png"), "--scale", "2", "--selector", "#low");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(await pixel(app.page, out("scrolled-low.png"), "center"), [255, 0, 0]);
});

test("--scale 2 --selector larger than the window fails, scale restored", async () => {
  const r = await app.cli("screenshot", "--out", out("big.png"), "--scale", "2", "--selector", "body");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /larger than the window/);
  assert.equal(await devicePixelRatio(), 1);
});

test("--themes all: one file per theme, each in its theme, original restored", async () => {
  const r = await app.cli("screenshot", "--out", out("all.png"), "--themes", "all");
  assert.equal(r.status, 0, r.stderr);
  const files = THEMES.map((theme) => out(`all-${theme}.png`));
  assert.deepEqual(r.stdout.trim().split("\n"), files.map((file) => `saved ${file}`));
  for (const [i, theme] of THEMES.entries()) assert.deepEqual(await pixel(app.page, files[i] ?? "", "bottom-left"), BACKGROUND[theme], theme);
  assert.equal(await appearance(), "dark");
});

test("--themes waits for a slow renderer instead of sleeping", async () => {
  await app.page.evaluate(() => {
    window.applyDelayMs = 1500;
  });
  const r = await app.cli("screenshot", "--out", out("slow.png"), "--themes", "light");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(await pixel(app.page, out("slow-light.png"), "bottom-left"), BACKGROUND.light);
});

test("--themes fails when the theme never applies", async () => {
  await app.page.evaluate(() => {
    window.applyDelayMs = 60_000;
  });
  const r = await app.cli("screenshot", "--out", out("never.png"), "--themes", "light");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /theme light was not applied/);
  assert.ok(!existsSync(out("never-light.png")));
});

test("--themes with spaces and repeats", async () => {
  const r = await app.cli("screenshot", "--out", out("sp.png"), "--themes", " light, dark,light ");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), ["light", "dark"].map((theme) => `saved ${out(`sp-${theme}.png`)}`));
});

test("--themes --selector", async () => {
  const r = await app.cli("screenshot", "--out", out("box.png"), "--themes", "light,dark", "--selector", "#box");
  assert.equal(r.status, 0, r.stderr);
  for (const theme of ["light", "dark"]) assert.ok(pngSize(out(`box-${theme}.png`)).width < viewportWidth, theme);
  assert.ok(!existsSync(out("box-hc-dark.png")));
});

test("--scale 2 --themes", async () => {
  const r = await app.cli("screenshot", "--out", out("st.png"), "--scale", "2", "--themes", "light,dark");
  assert.equal(r.status, 0, r.stderr);
  for (const theme of ["light", "dark"]) assert.equal(pngSize(out(`st-${theme}.png`)).width, 2 * viewportWidth, theme);
  assert.equal(await devicePixelRatio(), 1);
});

test("a failed capture still restores theme and scale", async () => {
  const r = await app.cli("screenshot", "--out", out("fail.png"), "--scale", "2", "--themes", "all", "--selector", "#missing");
  assert.equal(r.status, 1);
  assert.equal(await appearance(), "dark");
  assert.equal(await devicePixelRatio(), 1);
});

// As the kaiden environment sets it up: no high-contrast themes.
const KAIDEN = { MACARON_APP_NAME: "Kaiden", MACARON_APP_RESTART: 'bash "$MACARON_ENV/kaiden.sh"', MACARON_APP_THEMES: "light,dark" };

test("MACARON_APP_THEMES: --themes all is the app's themes", async () => {
  const r = await app.cliAs(KAIDEN, "screenshot", "--out", out("kaiden.png"), "--themes", "all");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), ["light", "dark"].map((theme) => `saved ${out(`kaiden-${theme}.png`)}`));
  assert.ok(!existsSync(out("kaiden-hc-light.png")));
});

test("MACARON_APP_THEMES: a theme the app doesn't have is wrong usage", async () => {
  const r = await app.cliAs(KAIDEN, "screenshot", "--out", out("hc.png"), "--themes", "hc-dark");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--themes: "all", or a list of light, dark \(Kaiden's themes\)/);
  assert.match(r.stderr, /usage: cli\.ts screenshot .*--themes all\|light,dark\]/);
});

test("wrong usage exits 2 and writes nothing", async () => {
  const cases: string[][] = [
    [],
    ["--out", out("x.png"), "--scale", "Infinity"],
    ["--out", out("x.png"), "--scale", "9"],
    ["--out", out("x.png"), "--scale", "0"],
    ["--out", out("x.png"), "--themes", "nope"],
    ["--out", out("x.png"), "--themes", ""],
    ["--out", out("x.jpg"), "--scale", "2"],
    ["--out", out("x"), "--themes", "light"],
    ["--out", out("x.png"), "--unknown"],
  ];
  for (const args of cases) {
    const r = await app.cli("screenshot", ...args);
    assert.equal(r.status, 2, `${args.join(" ")}: ${r.stderr}`);
    assert.match(r.stderr, /usage: cli\.ts screenshot/);
  }
  assert.ok(!existsSync(out("x.png")) && !existsSync(out("x.jpg")) && !existsSync(out("x")));
});

test("a .jpg without --scale or --themes is still a JPEG", async () => {
  const r = await app.cli("screenshot", "--out", out("plain.jpg"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(out("plain.jpg")).subarray(0, 2).toString("hex"), "ffd8");
});
