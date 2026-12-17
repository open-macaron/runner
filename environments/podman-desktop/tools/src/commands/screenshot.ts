// Saves a screenshot of Podman Desktop's window, or of one element. The agent then hands the file to
// `macaron-agent attach`.
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import type { CDPSession, Page } from "playwright";
import { withPodmanDesktop } from "../lib/app.ts";
import { type Command, UsageError } from "../lib/command.ts";
import { applyTheme, getTheme, parseThemes, setTheme, type Theme } from "../lib/theme.ts";

const LOCATOR_TIMEOUT_MS = 10_000;
const MAX_SCALE = 4;

interface Options {
  out: string;
  selector?: string;
  scale?: number;
  themes?: Theme[];
}

const screenshot: Command = {
  summary: "save a screenshot of the window, or of one element",
  usage: `screenshot --out FILE.png [--selector CSS] [--scale N] [--themes all|light,dark,hc-light,hc-dark]

  --selector CSS  only the first element that matches
  --scale N       N times the pixels (up to ${MAX_SCALE}); the window is restored afterwards
  --themes LIST   one FILE-<theme>.png per theme; the original theme is restored afterwards
  --scale and --themes write PNG, so they need an --out ending in .png.`,
  async run(args) {
    const options = parseOptions(args);
    await withPodmanDesktop((page) => capture(page, options));
  },
};
export default screenshot;

function parseOptions(args: string[]): Options {
  const { values } = (() => {
    try {
      return parseArgs({
        args,
        options: { out: { type: "string" }, selector: { type: "string" }, scale: { type: "string" }, themes: { type: "string" } },
      });
    } catch (error) {
      throw new UsageError((error as Error).message);
    }
  })();
  if (values.out === undefined) throw new UsageError("--out is required");
  const scale = values.scale === undefined ? undefined : Number(values.scale);
  if (scale !== undefined && !(Number.isFinite(scale) && scale > 0 && scale <= MAX_SCALE)) {
    throw new UsageError(`--scale: a number above 0, up to ${MAX_SCALE}`);
  }
  const themes = values.themes === undefined ? undefined : parseThemes(values.themes);
  if ((scale !== undefined || themes !== undefined) && !/\.png$/i.test(values.out)) {
    throw new UsageError("--scale and --themes write PNG: --out must end in .png");
  }
  return { out: values.out, selector: values.selector, scale, themes };
}

async function capture(page: Page, { out, selector, scale, themes }: Options): Promise<void> {
  const original = themes === undefined ? undefined : await getTheme(page);
  let cdp: CDPSession | undefined;
  let restored = true;
  const restore = async (what: string, step: () => Promise<unknown>): Promise<void> => {
    await step().catch((error: unknown) => {
      console.error(`could not restore ${what}:`, error);
      restored = false;
    });
  };
  try {
    if (scale !== undefined) {
      // Device scale factor through CDP: Electron's --force-device-scale-factor would shrink the window instead.
      cdp = await page.context().newCDPSession(page);
      const { width, height } = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
    }
    if (themes === undefined) {
      await save(page, out, selector, cdp);
    } else {
      for (const theme of themes) {
        await applyTheme(page, theme);
        await save(page, out.replace(/\.png$/i, `-${theme}.png`), selector, cdp);
      }
    }
  } finally {
    // Both, even when a capture threw; that error stays the one reported.
    if (original !== undefined) await restore("the theme", () => setTheme(page, original));
    const session = cdp;
    if (session !== undefined) await restore("the scale", () => session.send("Emulation.clearDeviceMetricsOverride"));
  }
  if (!restored) throw new Error("the window was not fully restored");
}

// Playwright's own screenshot at 1x; a CDP capture while scaled, as Playwright's would undo the scale.
async function save(page: Page, path: string, selector: string | undefined, cdp: CDPSession | undefined): Promise<void> {
  if (cdp === undefined) {
    if (selector === undefined) await page.screenshot({ path });
    else await page.locator(selector).first().screenshot({ path, timeout: LOCATOR_TIMEOUT_MS });
  } else {
    const clip = selector === undefined ? undefined : await clipOf(page, selector);
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: false });
    await writeFile(path, Buffer.from(data, "base64"));
  }
  console.log(`saved ${path}`);
}

// The element's box in page coordinates, for a CDP clip. It has to fit in the window.
async function clipOf(page: Page, selector: string): Promise<{ x: number; y: number; width: number; height: number; scale: number }> {
  const locator = page.locator(selector).first();
  await locator.scrollIntoViewIfNeeded({ timeout: LOCATOR_TIMEOUT_MS });
  const box = await locator.boundingBox({ timeout: LOCATOR_TIMEOUT_MS });
  if (box === null) throw new Error(`${selector} is not visible`);
  const view = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight, x: window.scrollX, y: window.scrollY }));
  if (box.width > view.width || box.height > view.height) throw new Error(`${selector} is larger than the window; capture it without --scale`);
  // boundingBox is relative to the viewport.
  return { x: box.x + view.x, y: box.y + view.y, width: box.width, height: box.height, scale: 1 };
}
