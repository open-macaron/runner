// Steps a command runs in the window before it captures, from a JSON file:
// [{"click": CSS} | {"waitFor": CSS} | {"eval": JS} | {"wait": ms}].
import { readFile } from "node:fs/promises";
import type { Page } from "playwright";
import { UsageError } from "./command.ts";

const STEP_TIMEOUT_MS = 10_000;

export type Step = { click: string } | { waitFor: string } | { eval: string } | { wait: number };

export async function readSteps(file: string): Promise<Step[]> {
  let steps: unknown;
  try {
    steps = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new UsageError(`--steps: cannot read ${file}: ${(error as Error).message}`);
  }
  if (!Array.isArray(steps) || !steps.every(isStep)) {
    throw new UsageError(
      `--steps: ${file} must be a list of {"click": CSS}, {"waitFor": CSS}, {"eval": JS} or {"wait": ms, up to ${STEP_TIMEOUT_MS}}, one key each`,
    );
  }
  return steps;
}

function isStep(step: unknown): step is Step {
  if (step === null || typeof step !== "object" || Object.keys(step).length !== 1) return false;
  const [kind, arg] = Object.entries(step)[0] ?? [];
  if (kind === "wait") return typeof arg === "number" && Number.isFinite(arg) && arg >= 0 && arg <= STEP_TIMEOUT_MS;
  return (kind === "click" || kind === "waitFor" || kind === "eval") && typeof arg === "string";
}

// In order, each bounded by 10 s. A failure names the step.
export async function runSteps(page: Page, steps: Step[]): Promise<void> {
  for (const [index, step] of steps.entries()) {
    const kind = Object.keys(step)[0];
    try {
      if ("click" in step) await page.locator(step.click).first().click({ timeout: STEP_TIMEOUT_MS });
      else if ("waitFor" in step) await page.waitForSelector(step.waitFor, { timeout: STEP_TIMEOUT_MS });
      else if ("eval" in step) await withTimeout(page.evaluate(step.eval));
      else await page.waitForTimeout(step.wait);
    } catch (error) {
      throw new Error(`step ${index} (${kind}) failed: ${(error as Error).message}`);
    }
  }
}

// page.evaluate has no timeout of its own.
async function withTimeout(work: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${STEP_TIMEOUT_MS} ms`)), STEP_TIMEOUT_MS);
  });
  await Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}
