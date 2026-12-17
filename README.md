# runner

Where [macaron-bot](https://github.com/open-macaron/macaron) agents run.

- `.github/workflows/run.yml` is dispatched by the macaron controller only. The job holds no secret: it exchanges its GitHub Actions OIDC token, once, for its run's capped LLM key and context (`macaron-agent bootstrap`). Its logs are public.
- Runs are on Linux unless a command names another platform the repository enables (`@macaron-bot reproduce on windows`). Every step runs in bash (Git Bash on Windows), so one environment covers every platform: platform-specific steps are under `if: runner.os == 'Windows'` (or `'Linux'`).
- `environments/` holds the composite actions that set projects up (`generic`, and families such as Podman Desktop extensions). A repository can also ship its own in `.github/macaron/env/`. See [SCALING.md](https://github.com/open-macaron/macaron/blob/main/docs/SCALING.md).
  - `generic`: the repository's Node.js version and dependencies.
  - `podman-desktop-extensions`: on `ubuntu-26.04`, the Podman Desktop release the extension targets, the extension built from its `Containerfile`, and Podman Desktop running on a virtual display with CDP on port 9222. The agent drives it through Podman Desktop's own `mcp-testing` skill (`electron-test-mcp`), takes screenshots with the tools CLI of `podman-desktop` (`tools/` links to it), and rebuilds and restarts with `podman-desktop.sh` after changing code. Tools are pinned by `tools/package-lock.json`, the skill by commit. On `windows-2025`: the runner's desktop instead of a virtual display, and Podman with a running WSL machine from `redhat-actions/podman-install`.
  - `podman-desktop-catalog`: on `ubuntu-26.04`, the catalog's dependencies, the latest Podman Desktop prerelease and the same tools as `podman-desktop-extensions`. Podman Desktop isn't started by the environment: when a change touches `static/`, the agent runs `catalog.sh`, which serves a copy of `static/` on port 3000 (README and LICENSE URLs pointed at it; icons stay on registry.podman-desktop.io, as Podman Desktop loads images over https only) and starts Podman Desktop with that catalog as `extensions.registryUrl`, CDP on port 9222. Dependency bumps never start it.
  - `podman-desktop`: Podman Desktop built from the checkout and running with CDP on port 9222, driven the same way; rebuilt and restarted with `podman-desktop.sh`. Linux: `ubuntu-26.04`, optionally a stopped QEMU machine (`"machine": "true"`). Windows: `windows-2025`, with a running WSL machine.
  - `kaiden`: [Kaiden](https://github.com/openkaiden/kaiden) built from the checkout and running with CDP on port 9222, driven with `electron-test-mcp` (Kaiden's own Playwright page objects as the selector reference), screenshots with the tools CLI of `podman-desktop` (`tools/` links to it, with Kaiden's light and dark themes), rebuilt and restarted with `kaiden.sh`. Linux: `ubuntu-26.04` set up as Kaiden's e2e job (rootless Podman 5 with pasta and its socket, crun 1.28, KVM for the OpenShell gateway, uv), optionally Ollama serving a small model (`"inference": "ollama"`, `"model"`, default `granite3.2:2b`). Windows: `windows-2025`, with a running WSL machine.

An environment can test itself with a `test.sh` next to its `action.yml`. On every pull request, [`pr-check`](.github/workflows/pr-check.yaml) runs `bash test.sh` from that folder in its own job, on `ubuntu-26.04`. The script installs what it needs (Node, packages, browsers), and its exit code is the result. It gets no secrets and a read-only token, since pull requests from forks run their own `test.sh`. Keep it to the environment's own tools: no build of the project itself.

Environments can share files through links committed in Git: `podman-desktop-extensions`, `podman-desktop-catalog` and `kaiden` link `tools/` to `../podman-desktop/tools`, the agent's tools CLI. `run.yml` copies an environment with `cp -RL`, so a link becomes the folder it points to, and on Windows it sets `core.symlinks` so Git checks links out as links. A link can only point inside this repository: environments shipped by a project (`upstream`) can't use them.

`macaron-agent` is pinned by URL and sha256; bump it in a PR after verifying the release's attestation:

```sh
gh release download agent-cli-<sha> -R open-macaron/macaron -p macaron-agent.mjs
gh attestation verify macaron-agent.mjs --owner open-macaron \
  --signer-workflow open-macaron/macaron/.github/workflows/release-agent-cli.yml --source-ref refs/heads/main
sha256sum macaron-agent.mjs
```
