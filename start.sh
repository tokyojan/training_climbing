#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ ! -d ".venv" ]; then
  echo "Missing .venv — please create it with Python 3.12 first."
  exit 1
fi

if [ ! -d "frontend/dist" ]; then
  echo "Building frontend dashboard..."
  npm --prefix frontend run build
fi

echo "Starting Climbing & Finger Coach at http://127.0.0.1:8000"
PYTHONPATH="$ROOT_DIR/backend" "$ROOT_DIR/.venv/bin/uvicorn" app.main:app --host 127.0.0.1 --port 8000
