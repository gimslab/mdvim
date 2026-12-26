#!/usr/bin/env bash
set -euo pipefail

# Move to project root directory
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  echo "Usage: $0 [mdvim-args...]"
  echo "  Runs mdvim in Tauri dev mode directly from this repository."
  echo "  Example: $0 README.md"
  exit 0
fi

if [[ "$#" -gt 0 ]]; then
  exec npm run tauri dev -- -- "$@"
else
  exec npm run tauri dev
fi
