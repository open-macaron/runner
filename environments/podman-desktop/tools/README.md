# Podman Desktop tools

What the agent runs against the live Podman Desktop, as one CLI: `node "$MACARON_ENV/tools/src/cli.ts" <command>`
(`--help` lists the commands). `action.yml` copies `src/` and installs the runtime dependencies. `AGENTS.md` tells
the agent when to use each command.

`podman-desktop-extensions`, `podman-desktop-catalog` and `kaiden` use it too: their `tools/` is a link to this folder,
and their `action.yml` sets `MACARON_APP_NAME`, `MACARON_APP_RESTART` and `MACARON_APP_THEMES` (`src/lib/app.ts`) for
their app. A change here reaches all four environments; this folder's tests run in `../test.sh`.

TypeScript, with no build step: Node 24 runs the `.ts` files directly by stripping the types. `tsc` only type-checks
(`tsconfig.json`), so use syntax Node can erase (no `enum`, `namespace` or parameter properties), and import files
by their `.ts` name.

```
src/cli.ts             the command list and exit codes: 0 done, 1 failed, 2 wrong usage
src/commands/<name>.ts one command: summary, usage and run (src/lib/command.ts)
src/lib/               shared code: the app and its CDP connection (app.ts), themes (theme.ts), what the preload exposes
src/assets/            files a command reads at run time (the Inter font for compose), copied with src/
test/<name>.test.ts    node:test against test/fixtures/fake-app.html in headless Chromium (test/helpers.ts)
```

## Adding a command

1. Write `src/commands/<name>.ts`, which default-exports a `Command`. Code another command could use goes in `src/lib/`.
2. Register it in the `commands` list of `src/cli.ts`.
3. Add `test/<name>.test.ts`. Extend the fake app rather than testing against a real Podman Desktop. Use the real
   preload API names (`src/lib/podman-desktop.d.ts`) so the fake app stays faithful.
4. Document in `AGENTS.md` when the agent should use it.

Options are opt-in: a new option must leave the command's existing behaviour unchanged. Wrong usage throws
`UsageError`. Anything the command changes in the window (theme, scale) is restored, even when it fails.

## Checking

```sh
npm ci && npx playwright install --only-shell chromium
npm run check   # tsc, then node --test
```

`../test.sh` does the same, and [`pr-check`](../../../.github/workflows/pr-check.yaml) runs it on every pull request.
