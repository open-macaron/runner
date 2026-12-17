// cli.ts itself: the list of commands, --help, wrong commands, and no Podman Desktop to connect to.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const cli = (...args: string[]) =>
  spawnSync(process.execPath, [CLI, ...args], {
    // A port nothing listens on: no Podman Desktop.
    env: { ...process.env, CDP_URL: "http://127.0.0.1:1" },
    encoding: "utf8",
    timeout: 30_000,
  });

test("no command: the list, exit 2", () => {
  const r = cli();
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: cli\.ts <command>/);
  assert.match(r.stderr, /screenshot\s+save a screenshot/);
});

test("--help: the list, exit 0", () => {
  const r = cli("--help");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /screenshot\s+save a screenshot/);
});

test("unknown command: exit 2", () => {
  const r = cli("nope");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command: nope/);
});

test("<command> --help: its usage, exit 0, without connecting", () => {
  const r = cli("screenshot", "--help");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^usage: cli\.ts screenshot --out FILE\.png/);
});

test("no warning on stderr from running TypeScript directly", () => {
  const r = cli("--help");
  assert.equal(r.stderr, "");
});

test("no Podman Desktop: one line saying so, exit 1", () => {
  const r = cli("screenshot", "--out", "/tmp/pd-tools-never.png");
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), 'screenshot: no Podman Desktop on http://127.0.0.1:1: is it running? (bash "$MACARON_ENV/podman-desktop.sh")');
});
