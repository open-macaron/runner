#!/usr/bin/env bash
# Run by pr-check (.github/workflows/pr-check.yaml) from this folder. tools/ is a link to ../podman-desktop/tools,
# whose own test.sh tests the CLI. Here: the link resolves, and run.yml's copy (cp -RL) turns it into the CLI's files.
set -euo pipefail
[[ -e tools ]] || { echo "tools/ doesn't resolve: it links to $(readlink tools || echo nothing)" >&2; exit 1; }
copy="$(mktemp -d)/env"
cp -RL . "$copy"
[[ ! -L "$copy/tools" && -f "$copy/tools/src/cli.ts" && -f "$copy/tools/package-lock.json" ]] \
  || { echo "tools/ doesn't resolve to the tools CLI: $(readlink tools || echo 'not a link')" >&2; exit 1; }
echo "tools/ -> $(readlink tools): the CLI is copied with the environment"
