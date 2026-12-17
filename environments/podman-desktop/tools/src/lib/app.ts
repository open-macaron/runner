// The running Podman Desktop, over the Chrome DevTools Protocol.
import { chromium, type Page } from "playwright";

// podman-desktop.sh starts it with --remote-debugging-port=9222; CDP_URL points the tests at a fake page instead.
const CDP_URL = process.env.CDP_URL ?? "http://127.0.0.1:9222";
const NOT_RUNNING = 'is it running? (bash "$MACARON_ENV/podman-desktop.sh")';

// Connects, hands Podman Desktop's window to fn, then disconnects: Podman Desktop keeps running.
export async function withPodmanDesktop<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const browser = await chromium.connectOverCDP(CDP_URL).catch((error: unknown) => {
    throw new Error(`no Podman Desktop on ${CDP_URL}: ${NOT_RUNNING}`, { cause: error });
  });
  try {
    const page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => !candidate.url().startsWith("devtools://"));
    if (page === undefined) throw new Error(`no Podman Desktop window: ${NOT_RUNNING}`);
    return await fn(page);
  } finally {
    await browser.close();
  }
}
