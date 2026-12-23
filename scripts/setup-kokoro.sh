#!/bin/sh
# Creates the private Python environment used by Blitz's local speech workers.
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
# Must match the default in lib/server/kokoro.ts.
if [ "$(uname -s)" = Darwin ]; then
  DEFAULT_DIR="$HOME/Library/Application Support/Blitz/kokoro"
else
  DEFAULT_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/blitz/kokoro"
fi
DATA_DIR=${BLITZ_KOKORO_DIR:-"$DEFAULT_DIR"}
PYTHON=${PYTHON:-python3}
# The speech package says which Python packages its workers need.
REQUIREMENTS="$ROOT_DIR/node_modules/voice-engines/requirements.txt"

if [ ! -f "$REQUIREMENTS" ]; then
  echo "Run npm install first." >&2
  exit 1
fi

if ! command -v "$PYTHON" >/dev/null 2>&1; then
  echo "Python 3.10 through 3.13 is required to install local Kokoro." >&2
  exit 1
fi

mkdir -p "$DATA_DIR"
"$PYTHON" -m venv "$DATA_DIR/venv"
"$DATA_DIR/venv/bin/python3" -m pip install --upgrade pip
"$DATA_DIR/venv/bin/python3" -m pip install -r "$REQUIREMENTS"
# Left by an in-app setup that stopped early, which this replaces.
rm -f "$DATA_DIR/speech-unfinished"

if command -v brew >/dev/null 2>&1 && ! command -v espeak-ng >/dev/null 2>&1; then
  echo "Install espeak-ng with: brew install espeak-ng" >&2
fi

echo "Kokoro Python environment installed at: $DATA_DIR/venv"
echo "Model files download on first speech request and remain in: $DATA_DIR"
