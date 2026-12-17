// Shared by the tests: test/fixtures/fake-app.html in Playwright's headless Chromium, standing in for Podman
// Desktop, and cli.ts run against it the way the agent runs it.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Page } from "playwright";

declare global {
  interface Window {
    // The fake app's delay before a theme change shows (fake-app.html).
    applyDelayMs: number;
  }
}

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const FAKE_APP = new URL("fixtures/fake-app.html", import.meta.url);

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

// cli.ts with these arguments, CDP_URL and any extra environment (MACARON_APP_*), the way the agent runs it. Asynchronous on purpose: a synchronous
// spawn would stop this process from reading Playwright's pipe to the fake app's Chromium while the CLI talks
// to that same Chromium, and a full pipe can stall both.
export function runCli(cdpUrl: string, args: string[], env: Record<string, string> = {}): Promise<CliResult> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { env: { ...process.env, ...env, CDP_URL: cdpUrl }, encoding: "utf8", timeout: 60_000 },
      (error, stdout, stderr) => {
        const status = error === null ? 0 : typeof error.code === "number" ? error.code : null;
        resolve({ status, stdout, stderr });
      },
    );
  });
}

export interface FakeApp {
  page: Page;
  // A fresh directory for the files a test writes.
  dir: string;
  // cli.ts with these arguments, connected to the fake app.
  cli(...args: string[]): Promise<CliResult>;
  // The same, as an environment for another app sets it up (MACARON_APP_*).
  cliAs(env: Record<string, string>, ...args: string[]): Promise<CliResult>;
  close(): Promise<void>;
}

export async function startFakeApp(): Promise<FakeApp> {
  const dir = mkdtempSync(join(tmpdir(), "pd-tools-test-"));
  const profile = join(dir, "profile");
  // Port 0: Chromium picks a free port and writes it to DevToolsActivePort. Never 9222, Podman Desktop's.
  const context = await chromium.launchPersistentContext(profile, {
    args: ["--remote-debugging-port=0", "--window-size=800,600"],
    viewport: null,
  });
  const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(pathToFileURL(fileURLToPath(FAKE_APP)).href);
  return {
    page,
    dir,
    cli: (...args) => runCli(`http://127.0.0.1:${port}`, args),
    cliAs: (env, ...args) => runCli(`http://127.0.0.1:${port}`, args, env),
    close: () => context.close(),
  };
}

export function pngSize(file: string): { width: number; height: number } {
  const png = readFileSync(file);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

// The RGB of one pixel of a PNG, decoded in the page.
export function pixel(page: Page, file: string, where: "center" | "bottom-left"): Promise<number[]> {
  return page.evaluate(
    async ({ b64, where }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const g = canvas.getContext("2d");
      if (g === null) throw new Error("no 2d context");
      g.drawImage(img, 0, 0);
      const [x, y] = where === "center" ? [img.width >> 1, img.height >> 1] : [0, img.height - 1];
      return [...g.getImageData(x, y, 1, 1).data].slice(0, 3);
    },
    { b64: readFileSync(file).toString("base64"), where },
  );
}
