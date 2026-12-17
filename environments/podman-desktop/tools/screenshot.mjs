// Saves a screenshot of the running Podman Desktop (over the Chrome DevTools Protocol, port 9222):
// the whole window, or one element. The agent then hands the file to `macaron-agent attach`.
//
//   node "$MACARON_ENV/tools/screenshot.mjs" --out /tmp/editor.png [--selector 'CSS selector']
//        [--scale 2] [--themes all|light,dark,hc-light,hc-dark]
//
// --scale N   captures at N times the pixels (device scale factor), then restores the window.
// --themes    captures once per theme into FILE-<theme>.png, then restores the original theme.
// Both write PNG, so they need an --out ending in .png.
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const USAGE = "usage: screenshot.mjs --out FILE.png [--selector CSS] [--scale N] [--themes all|light,dark,hc-light,hc-dark]";
const ALL_THEMES = ["light", "dark", "hc-light", "hc-dark"];
const THEME_TIMEOUT_MS = 10_000;

const { values } = parseArgs({
  options: { out: { type: "string" }, selector: { type: "string" }, scale: { type: "string" }, themes: { type: "string" } },
});
const scale = values.scale === undefined ? undefined : Number(values.scale);
// Tolerates spaces ("light, dark") and drops repeats, which would overwrite the same file.
const themeList = values.themes?.split(",").map((theme) => theme.trim());
const themes = themeList === undefined ? undefined : themeList.join() === "all" ? ALL_THEMES : [...new Set(themeList)];
if (
  values.out === undefined ||
  ((scale !== undefined || themes !== undefined) && !/\.png$/i.test(values.out)) ||
  (scale !== undefined && !(Number.isFinite(scale) && scale > 0 && scale <= 4)) ||
  (themes !== undefined && (themes.length === 0 || !themes.every((theme) => ALL_THEMES.includes(theme))))
) {
  console.error(USAGE);
  process.exit(2);
}

const browser = await chromium.connectOverCDP(process.env.CDP_URL ?? "http://127.0.0.1:9222");
let status = 0;
try {
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => !candidate.url().startsWith("devtools://"));
  if (page === undefined) throw new Error("no Podman Desktop window: is it running? (bash \"$MACARON_ENV/podman-desktop.sh\")");

  // One capture: Playwright's own screenshot at 1x (the original path), a CDP capture while scaled.
  const capture = async (path, cdp) => {
    if (cdp === undefined) {
      if (values.selector === undefined) await page.screenshot({ path });
      else await page.locator(values.selector).first().screenshot({ path, timeout: 10_000 });
      return;
    }
    let clip;
    if (values.selector !== undefined) {
      const locator = page.locator(values.selector).first();
      await locator.scrollIntoViewIfNeeded({ timeout: 10_000 });
      const box = await locator.boundingBox({ timeout: 10_000 });
      if (box === null) throw new Error(`${values.selector} is not visible`);
      const view = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
      if (box.width > view.w || box.height > view.h) throw new Error(`${values.selector} is larger than the window; capture it without --scale`);
      // boundingBox is viewport-relative; the CDP clip is in page coordinates.
      const { x, y } = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
      clip = { x: box.x + x, y: box.y + y, width: box.width, height: box.height, scale: 1 };
    }
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: false });
    await writeFile(path, Buffer.from(data, "base64"));
  };

  const setTheme = (theme) => page.evaluate((t) => window.updateConfigurationValue("preferences.appearance", t), theme);
  // Waits until the renderer has applied the theme rather than sleeping: every color the theme
  // defines (window.listColors) is the :root CSS variable, and <html> has the dark class exactly
  // for dark themes. Then two frames, so the new colors are painted.
  const waitForTheme = async (theme) => {
    const expected = await page.evaluate((t) => window.listColors(t), theme);
    const applied = ({ dark, expected }) => {
      const norm = (value) => value.replace(/\s+/g, "").toLowerCase();
      const root = getComputedStyle(document.documentElement);
      return (
        document.documentElement.classList.contains("dark") === dark &&
        expected.every((color) => norm(root.getPropertyValue(color.cssVar)) === norm(color.value))
      );
    };
    await page
      .waitForFunction(applied, { dark: theme.endsWith("dark"), expected }, { timeout: THEME_TIMEOUT_MS })
      .catch(() => { throw new Error(`theme ${theme} was not applied within ${THEME_TIMEOUT_MS / 1000}s`); });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const original = themes === undefined ? undefined : await page.evaluate(() => window.getConfigurationValue("preferences.appearance"));
  let cdp;
  try {
    if (scale !== undefined) {
      cdp = await page.context().newCDPSession(page);
      const { width, height } = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
    }
    if (themes === undefined) {
      await capture(values.out, cdp);
      console.log(`saved ${values.out}`);
    } else {
      for (const theme of themes) {
        await setTheme(theme);
        await waitForTheme(theme);
        const path = values.out.replace(/\.png$/i, `-${theme}.png`);
        await capture(path, cdp);
        console.log(`saved ${path}`);
      }
    }
  } finally {
    // Restore both even if the capture threw; keep the first error.
    if (original !== undefined) await setTheme(original).catch((error) => { console.error(error); status = 1; });
    if (cdp !== undefined) await cdp.send("Emulation.clearDeviceMetricsOverride").catch((error) => { console.error(error); status = 1; });
  }
} catch (error) {
  console.error(error);
  status = 1;
} finally {
  // Disconnects; Podman Desktop keeps running.
  await browser.close();
}
process.exit(status);
