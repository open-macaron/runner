// cli.ts itself: the list of commands, --help, wrong commands, and no Podman Desktop to connect to.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runCli } from "./helpers.ts";

// A port nothing listens on: no Podman Desktop.
const cli = (...args: string[]) => runCli("http://127.0.0.1:1", args);

test("no command: the list, exit 2", async () => {
  const r = await cli();
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: cli\.ts <command>/);
  assert.match(r.stderr, /screenshot\s+save a screenshot/);
});

test("--help: the list, exit 0", async () => {
  const r = await cli("--help");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /screenshot\s+save a screenshot/);
});

test("unknown command: exit 2", async () => {
  const r = await cli("nope");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown command: nope/);
});

test("<command> --help: its usage, exit 0, without connecting", async () => {
  const r = await cli("screenshot", "--help");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^usage: cli\.ts screenshot --out FILE\.png/);
});

test("no warning on stderr from running TypeScript directly", async () => {
  const r = await cli("--help");
  assert.equal(r.stderr, "");
});

test("no Podman Desktop: one line saying so, exit 1", async () => {
  const r = await cli("screenshot", "--out", "/tmp/pd-tools-never.png");
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), 'screenshot: no Podman Desktop on http://127.0.0.1:1: is it running? (bash "$MACARON_ENV/podman-desktop.sh")');
});

test("no app, as another environment names it: its name and restart command", async () => {
  const r = await runCli("http://127.0.0.1:1", ["screenshot", "--out", "/tmp/pd-tools-never.png"], {
    MACARON_APP_NAME: "Kaiden",
    MACARON_APP_RESTART: 'bash "$MACARON_ENV/kaiden.sh"',
  });
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), 'screenshot: no Kaiden on http://127.0.0.1:1: is it running? (bash "$MACARON_ENV/kaiden.sh")');
});
