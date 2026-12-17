// The running app (Podman Desktop, or one built on it such as Kaiden), over the Chrome DevTools Protocol.
// Each environment that links these tools says which app it runs (its action.yml writes these to GITHUB_ENV):
//   MACARON_APP_NAME     its name in messages                      default: Podman Desktop
//   MACARON_APP_RESTART  how the agent (re)starts it               default: bash "$MACARON_ENV/podman-desktop.sh"
//   MACARON_APP_THEMES   its values of preferences.appearance      default: light,dark,hc-light,hc-dark
import { chromium, type Page } from "playwright";

const list = (value: string): string[] => value.split(",").map((item) => item.trim()).filter((item) => item !== "");

export const APP = {
  name: process.env.MACARON_APP_NAME || "Podman Desktop",
  restart: process.env.MACARON_APP_RESTART || 'bash "$MACARON_ENV/podman-desktop.sh"',
  themes: list(process.env.MACARON_APP_THEMES || "light,dark,hc-light,hc-dark"),
};

// The start scripts run it with --remote-debugging-port=9222; CDP_URL points the tests at a fake page instead.
const CDP_URL = process.env.CDP_URL ?? "http://127.0.0.1:9222";
const NOT_RUNNING = `is it running? (${APP.restart})`;

// Connects, hands the app's window to fn, then disconnects: the app keeps running.
export async function withApp<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const browser = await chromium.connectOverCDP(CDP_URL).catch((error: unknown) => {
    throw new Error(`no ${APP.name} on ${CDP_URL}: ${NOT_RUNNING}`, { cause: error });
  });
  try {
    const page = browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((candidate) => !candidate.url().startsWith("devtools://"));
    if (page === undefined) throw new Error(`no ${APP.name} window: ${NOT_RUNNING}`);
    return await fn(page);
  } finally {
    await browser.close();
  }
}
