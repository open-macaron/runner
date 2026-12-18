## Environment: Kaiden, built from this checkout, is running

Kaiden was built from this repository's checkout (`pnpm build`) and is running with Electron in development mode (on a virtual display on Linux, on the runner's desktop on Windows). Its window is reachable over the Chrome DevTools Protocol on port **9222**.

**Driving it: the `kaiden-mcp` MCP server** (electron-test-mcp).
- Connect with `connect({ port: 9222 })` and check that the page title is `Kaiden`.
- On first start, Kaiden shows a "Get started with Kaiden" overlay: click **Skip** (the e2e tests do the same) unless the task is about it.
- Find selectors with `snapshot`. Kaiden's own Playwright page objects describe every screen and are the best reference: `tests/playwright/src/model/pages/` (navigation in `tests/playwright/src/model/navigation/navigation.ts`, shared selectors in `tests/playwright/src/model/core/types.ts`). Prefer accessible roles and labels, as they do.
- Nobody can answer questions: skip any step that asks for one.

**After changing the code:** rebuild and restart it with `bash "$MACARON_ENV/kaiden.sh"` (a few minutes), then reconnect the MCP server. Check your change in the running application before you report it.

**What's on the machine:**
- Linux (`ubuntu-26.04`): rootless Podman 5 with pasta, its socket running (`$XDG_RUNTIME_DIR/podman/podman.sock`), crun 1.28, `/dev/kvm` usable by you (the OpenShell gateway behind agent sandboxes runs VMs), `uv`/`uvx` for MCP servers.
- Windows (`windows-2025`): Podman installed with its Windows installer (user scope, in `$LOCALAPPDATA/Programs/Podman`) and a WSL machine named `podman-machine-default` running.
- No LLM provider key: never ask for one and never configure a remote provider. When `$OLLAMA_MODEL` is set, Ollama serves that model on `http://localhost:11434`: use it to try chat flows (Kaiden's Ollama extension finds it).
- Settings: `$KAIDEN_SETTINGS`. Data: `~/.local/share/kaiden` on Linux, `$KAIDEN_HOME_DIR` on Windows.

**Evidence: screenshots of what you show.**
1. Save a screenshot of the window, or of one element:
   ```sh
   node "$MACARON_ENV/tools/src/cli.ts" screenshot --out "$RUNNER_TEMP/settings.png" --selector 'CSS selector'
   ```

   Only when scale or theme matters: `--scale 2` captures at 2× pixels, `--themes all` (`light` and `dark`) writes one `FILE-<theme>.png` per theme and restores the original theme. Both need an `--out` ending in `.png`. To capture the same state on two builds: `--steps FILE.json` replays `click`, `waitFor`, `eval` and `wait` steps first, `--size WxH` sets the viewport in CSS pixels, and `--freeze` stops animations. `--size` needs a `.png` `--out` too. `node "$MACARON_ENV/tools/src/cli.ts" --help` lists the tools (`contrast` for WCAG ratios, `compose` for before/after images).

2. Attach it, and use the printed reference in your message or pull request body:
   ```sh
   macaron-agent attach "$RUNNER_TEMP/settings.png" --kind image --caption "What the screenshot shows"
   ```
   Keep the files out of the repository checkout.

Logs: `$MACARON_ENV/kaiden.log` (the application), `$MACARON_ENV/build.log`.
