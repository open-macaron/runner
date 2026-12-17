// The app's themes: the preferences.appearance setting, and knowing when the renderer has applied one.
import type { Page } from "playwright";
import { APP } from "./app.ts";
import { UsageError } from "./command.ts";

// One of APP.themes (MACARON_APP_THEMES): Podman Desktop has hc-light and hc-dark, Kaiden doesn't.
export type Theme = string;

const SETTING = "preferences.appearance";
const APPLY_TIMEOUT_MS = 10_000;

// "all", or a comma-separated list of the app's themes. Spaces are trimmed ("light, dark") and repeats dropped.
export function parseThemes(value: string): Theme[] {
  const list = value.split(",").map((theme) => theme.trim());
  if (list.join() === "all") return [...APP.themes];
  const unique = [...new Set(list)];
  if (!unique.every((theme) => APP.themes.includes(theme))) {
    throw new UsageError(`--themes: "all", or a list of ${APP.themes.join(", ")} (${APP.name}'s themes)`);
  }
  return unique;
}

// The setting as stored: one of the themes, "system" (the default) or an extension's theme.
export const getTheme = (page: Page): Promise<string | undefined> =>
  page.evaluate((setting) => window.getConfigurationValue<string>(setting), SETTING);

export const setTheme = (page: Page, theme: string): Promise<void> =>
  page.evaluate(([setting, value]) => window.updateConfigurationValue(setting, value), [SETTING, theme] as const);

// Sets the theme and waits until the renderer has applied it, rather than sleeping: every color the theme
// defines (window.listColors) is the :root CSS variable, and <html> has the dark class exactly for dark
// themes. Then two frames, so the new colors are painted.
export async function applyTheme(page: Page, theme: Theme): Promise<void> {
  await setTheme(page, theme);
  const expected = await page.evaluate((id) => window.listColors(id), theme);
  await page
    .waitForFunction(
      ({ dark, expected }) => {
        const norm = (value: string): string => value.replace(/\s+/g, "").toLowerCase();
        const root = getComputedStyle(document.documentElement);
        return (
          document.documentElement.classList.contains("dark") === dark &&
          expected.every((color) => norm(root.getPropertyValue(color.cssVar)) === norm(color.value))
        );
      },
      { dark: theme.endsWith("dark"), expected },
      { timeout: APPLY_TIMEOUT_MS },
    )
    .catch(() => {
      throw new Error(`theme ${theme} was not applied within ${APPLY_TIMEOUT_MS / 1000}s`);
    });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
