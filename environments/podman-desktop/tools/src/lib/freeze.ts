// Freezes the window for a capture: no animations or transitions, and a wait for the network to go quiet.
import type { Page } from "playwright";

const QUIET_MS = 500;
const SETTLE_MAX_MS = 5000;
const FREEZE_CSS = "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important }";

export interface Freeze {
  // After the steps: re-inject (a step may have reloaded the document), then wait for the quiet period.
  settle(): Promise<void>;
  // Removes the style again.
  release(): Promise<void>;
}

export async function freeze(page: Page): Promise<Freeze> {
  // Marked, so it is injected once per document and removed by marker.
  const inject = (): Promise<void> =>
    page.evaluate((css) => {
      if (document.querySelector("style[data-macaron-freeze]")) return;
      const style = document.createElement("style");
      style.dataset.macaronFreeze = "";
      style.textContent = css;
      document.head.append(style);
    }, FREEZE_CSS);
  // Requests in flight and the time of the last request activity.
  let inflight = 0;
  let lastActivity = Date.now();
  const touch = (delta: number) => (): void => {
    inflight = Math.max(0, inflight + delta);
    lastActivity = Date.now();
  };
  page.on("request", touch(1));
  page.on("requestfinished", touch(-1));
  page.on("requestfailed", touch(-1));
  await inject();
  return {
    async settle() {
      await inject();
      // Best effort, bounded: what a step triggered has landed once nothing was active for QUIET_MS.
      const deadline = Date.now() + SETTLE_MAX_MS;
      while (Date.now() < deadline && (inflight > 0 || Date.now() - lastActivity < QUIET_MS)) await page.waitForTimeout(50);
    },
    release: () => page.evaluate(() => document.querySelectorAll("style[data-macaron-freeze]").forEach((tag) => tag.remove())),
  };
}
