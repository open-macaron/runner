#!/usr/bin/env bash
# Run by pr-check (.github/workflows/pr-check.yaml) from this folder: the agent's tools resolve (links to the
# shared tools/), then the shared tools' self-tests, against a fake page in headless Chromium. Nothing of
# Podman Desktop is built or started.
set -euo pipefail
for f in tools/*; do [[ -e "$f" ]] || { echo "broken link: $f" >&2; exit 1; }; done
cd ../../tools
node --version
npm ci --no-fund --no-audit
# System libraries too on CI (passwordless sudo there); locally only the browser.
if [[ -n "${CI:-}" ]]; then npx playwright install --with-deps --only-shell chromium
else npx playwright install --only-shell chromium; fi
npm test
