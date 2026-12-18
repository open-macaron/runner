## Environment: Podman Desktop is running, with this extension

Podman Desktop is running (on a virtual display on Linux, on the runner's desktop on Windows), with this repository's extension installed from its `Containerfile`, built from the checkout before you started. Its window is reachable over the Chrome DevTools Protocol on port **9222**.

**Driving it: the `podman-desktop-mcp` MCP server** (Podman Desktop's own `mcp-testing` skill).
- Follow `$MACARON_ENV/skill/agent-prompt.md`: connect with `connect({ port: 9222 })`, check the title, handle the welcome dialog (click **Skip**), then work through selectors.
- The selectors for Podman Desktop's screens are in `$MACARON_ENV/skill/references/operations/` (start with `navigation.md`). For the extension's own pages (e.g. **Quadlets** in the navigation), use `snapshot` and the selectors you find there.
- That skill was written for an interactive session. Here, the start, probe and stop scripts and every `AskUserQuestion` step are already done or don't apply: Podman Desktop is up, and nobody can answer questions.

**Evidence: screenshots of what you show.**
1. Save a screenshot of the window, or of one element:
   ```sh
   node "$MACARON_ENV/tools/src/cli.ts" screenshot --out "$RUNNER_TEMP/editor.png" --selector 'CSS selector'
   ```

   Only when scale or theme matters: `--scale 2` captures at 2× pixels, `--themes all` (or `light,dark,hc-light,hc-dark` in any mix) writes one `FILE-<theme>.png` per theme and restores the original theme. Both need an `--out` ending in `.png`. To capture the same state on two builds: `--steps FILE.json` replays `click`, `waitFor`, `eval` and `wait` steps first, `--size WxH` sets the viewport in CSS pixels, and `--freeze` stops animations. `--size` needs a `.png` `--out` too. `node "$MACARON_ENV/tools/src/cli.ts" --help` lists the tools (`contrast` for WCAG ratios, `compose` for before/after images).

2. Attach it, and use the printed reference in your message or pull request body:
   ```sh
   macaron-agent attach "$RUNNER_TEMP/editor.png" --kind image --caption "What the screenshot shows"
   ```
   Keep the files out of the repository checkout.

**After you change the extension's code,** rebuild it and restart Podman Desktop before taking "after" screenshots (about a minute), then `connect` the MCP server again:
```sh
bash "$MACARON_ENV/podman-desktop.sh"
```

**Podman:**
- Linux: the runner's (rootless, `podman` CLI, systemd `--user`). To show a quadlet, create its files under `~/.config/containers/systemd/`, run `systemctl --user daemon-reload`, then refresh the Quadlets page.
- Windows: the `podman` CLI talks to a running WSL machine, `podman-machine-default`. Quadlets live inside it: `podman machine ssh` to create them under `~/.config/containers/systemd/` and run `systemctl --user daemon-reload` there. Logs: `$MACARON_ENV/podman-desktop.log`.
