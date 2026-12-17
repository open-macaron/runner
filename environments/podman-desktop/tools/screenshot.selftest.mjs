// Self-test for screenshot.mjs against test/fake-app.html in Playwright's Chromium (a free CDP port, never 9222).
//   npx playwright install chromium && npm test
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = fileURLToPath(new URL(".", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "screenshot-selftest-"));
const profile = join(dir, "profile");
// Port 0: Chromium picks a free port and writes it to DevToolsActivePort.
const context = await chromium.launchPersistentContext(profile, {
  args: ["--remote-debugging-port=0", "--window-size=800,600"],
  viewport: null,
});
const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(`file://${join(here, "test", "fake-app.html")}`);
const viewportWidth = await page.evaluate(() => window.innerWidth);
const appearance = () => page.evaluate(() => window.getConfigurationValue("preferences.appearance"));

const run = (...args) =>
  spawnSync("node", [join(here, "screenshot.mjs"), ...args], {
    env: { ...process.env, CDP_URL: `http://127.0.0.1:${port}` },
    encoding: "utf8",
  });
const width = (file) => readFileSync(file).readUInt32BE(16);
const height = (file) => readFileSync(file).readUInt32BE(20);
// Decodes the PNG in the page and reads its middle pixel.
const centerPixel = (file) =>
  page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    return [...g.getImageData(img.width >> 1, img.height >> 1, 1, 1).data].slice(0, 3);
  }, readFileSync(file).toString("base64"));
// Reads the bottom-left pixel (page background, below the fold spacer).
const cornerPixel = (file) =>
  page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    return [...g.getImageData(0, img.height - 1, 1, 1).data].slice(0, 3);
  }, readFileSync(file).toString("base64"));
const themes = ["light", "dark", "hc-light", "hc-dark"];

const tests = {
  async "no options"() {
    const out = join(dir, "plain.png");
    const r = run("--out", out);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), `saved ${out}`);
    assert.equal(width(out), viewportWidth);
  },
  async "--scale 2"() {
    const out = join(dir, "scaled.png");
    const r = run("--out", out, "--scale", "2");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(width(out), 2 * viewportWidth);
    assert.equal(await page.evaluate(() => window.devicePixelRatio), 1);
  },
  async "--themes all"() {
    await page.evaluate(() => window.updateConfigurationValue("preferences.appearance", "dark"));
    const out = join(dir, "all.png");
    const r = run("--out", out, "--themes", "all");
    assert.equal(r.status, 0, r.stderr);
    const files = themes.map((t) => join(dir, `all-${t}.png`));
    assert.deepEqual(r.stdout.trim().split("\n"), files.map((f) => `saved ${f}`));
    const bg = { light: [255, 255, 255], dark: [17, 17, 17], "hc-light": [255, 253, 224], "hc-dark": [0, 0, 0] };
    for (const [i, t] of themes.entries()) assert.deepEqual(await cornerPixel(files[i]), bg[t], t);
    assert.equal(await appearance(), "dark");
  },
  async "--themes light,dark --selector"() {
    const out = join(dir, "box.png");
    const r = run("--out", out, "--themes", "light,dark", "--selector", "#box");
    assert.equal(r.status, 0, r.stderr);
    for (const t of ["light", "dark"]) assert.ok(width(join(dir, `box-${t}.png`)) < viewportWidth);
    assert.ok(!existsSync(join(dir, "box-hc-dark.png")));
  },
  async "theme restored when capture fails"() {
    await page.evaluate(() => window.updateConfigurationValue("preferences.appearance", "dark"));
    const r = run("--out", join(dir, "fail.png"), "--themes", "all", "--selector", "#missing");
    assert.notEqual(r.status, 0);
    assert.equal(await appearance(), "dark");
  },
  async "--scale 2 --selector"() {
    for (const id of ["#box", "#low"]) {
      const cssWidth = await page.evaluate((sel) => document.querySelector(sel).getBoundingClientRect().width, id);
      const out = join(dir, `scaled-${id.slice(1)}.png`);
      const r = run("--out", out, "--scale", "2", "--selector", id);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(width(out), 2 * cssWidth, id);
      if (id === "#low") assert.deepEqual(await centerPixel(out), [255, 0, 0], "clip must land on #low");
      assert.equal(height(out), 2 * (await page.evaluate((sel) => document.querySelector(sel).getBoundingClientRect().height, id)), id);
    }
  },
  async "--scale 2 --selector below the fold, page already scrolled"() {
    await page.evaluate(() => window.scrollTo(0, 500));
    const out = join(dir, "scrolled-low.png");
    const r = run("--out", out, "--scale", "2", "--selector", "#low");
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(await centerPixel(out), [255, 0, 0]);
  },
  async "--scale 2 --selector larger than the window fails"() {
    const r = run("--out", join(dir, "big.png"), "--scale", "2", "--selector", "body");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /larger than the window/);
    assert.equal(await page.evaluate(() => window.devicePixelRatio), 1);
  },
  async "--scale 2 --themes"() {
    const r = run("--out", join(dir, "st.png"), "--scale", "2", "--themes", "light,dark");
    assert.equal(r.status, 0, r.stderr);
    for (const t of ["light", "dark"]) assert.equal(width(join(dir, `st-${t}.png`)), 2 * viewportWidth);
    assert.equal(await page.evaluate(() => window.devicePixelRatio), 1);
  },
  async "scaled capture fails, everything restored"() {
    await page.evaluate(() => window.updateConfigurationValue("preferences.appearance", "dark"));
    const r = run("--out", join(dir, "sf.png"), "--scale", "2", "--themes", "all", "--selector", "#missing");
    assert.notEqual(r.status, 0);
    assert.equal(await appearance(), "dark");
    assert.equal(await page.evaluate(() => window.devicePixelRatio), 1);
  },
  async "--scale Infinity / 9"() {
    for (const bad of ["Infinity", "9", "0"]) assert.equal(run("--out", join(dir, "b.png"), "--scale", bad).status, 2, bad);
  },
  async "--themes with spaces and repeats"() {
    const out = join(dir, "sp.png");
    const r = run("--out", out, "--themes", " light, dark,light ");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.stdout.trim().split("\n"), ["light", "dark"].map((t) => `saved ${join(dir, `sp-${t}.png`)}`));
  },
  async "--scale / --themes need a .png --out"() {
    for (const extra of [["--scale", "2"], ["--themes", "light"]]) {
      for (const out of ["x.jpg", "x"]) {
        const r = run("--out", join(dir, out), ...extra);
        assert.equal(r.status, 2, `${out} ${extra}`);
        assert.ok(!existsSync(join(dir, out)), out);
      }
    }
  },
  async "--themes fails if the theme never applies"() {
    await page.evaluate(() => { window.__update = window.updateConfigurationValue; window.updateConfigurationValue = async () => {}; });
    const r = run("--out", join(dir, "never.png"), "--themes", "light");
    await page.evaluate(() => { window.updateConfigurationValue = window.__update; });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /theme light was not applied/);
    assert.ok(!existsSync(join(dir, "never-light.png")));
  },
  async "--themes nope"() {
    const r = run("--out", join(dir, "nope.png"), "--themes", "nope");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /usage/);
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n${error.message}`);
  }
}
await context.close();
process.exit(failed ? 1 : 0);
