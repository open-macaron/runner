// Podman Desktop's themes: the preferences.appearance setting, and knowing when the renderer has applied one.
import type { Page } from "playwright";
import { UsageError } from "./command.ts";

export const THEMES = ["light", "dark", "hc-light", "hc-dark"] as const;
export type Theme = (typeof THEMES)[number];

const SETTING = "preferences.appearance";
const APPLY_TIMEOUT_MS = 10_000;

const isTheme = (value: string): value is Theme => (THEMES as readonly string[]).includes(value);

// "all", or a comma-separated list. Spaces are trimmed ("light, dark") and repeats dropped.
export function parseThemes(value: string): Theme[] {
  const list = value.split(",").map((theme) => theme.trim());
  if (list.join() === "all") return [...THEMES];
  const unique = [...new Set(list)];
  if (!unique.every(isTheme)) throw new UsageError(`--themes: "all", or a list of ${THEMES.join(", ")}`);
  return unique;
}

// The setting as stored: one of THEMES, "system" (the default) or an extension's theme.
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
