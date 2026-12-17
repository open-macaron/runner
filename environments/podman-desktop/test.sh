#!/usr/bin/env bash
# Run by pr-check (.github/workflows/pr-check.yaml) from this folder: the self-tests of the agent's tools,
# against a fake page in headless Chromium. Nothing of Podman Desktop is built or started.
set -euo pipefail
cd tools
node --version
npm ci --no-fund --no-audit
# System libraries too on CI (passwordless sudo there); locally only the browser.
if [[ -n "${CI:-}" ]]; then npx playwright install --with-deps --only-shell chromium
else npx playwright install --only-shell chromium; fi
npm test
