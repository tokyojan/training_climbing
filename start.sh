#!/usr/bin/env bash
set -eu

SCRIPT_PATH="${BASH_SOURCE:-$0}"
ROOT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
cd "$ROOT_DIR"

if [ ! -d ".venv" ]; then
  echo "Missing .venv — please create it with Python 3.12 first."
  exit 1
fi

echo "Building latest frontend dashboard..."
npm --prefix frontend run build

if command -v lsof >/dev/null 2>&1; then
  EXISTING_PIDS="$(lsof -ti tcp:8000 -sTCP:LISTEN 2>/dev/null || true)"
  for pid in $EXISTING_PIDS; do
    CMD_LINE="$(ps -p "$pid" -o command= 2>/dev/null || true)"
    case "$CMD_LINE" in
      *uvicorn*app.main:app*)
        echo "Stopping existing Climbing & Finger Coach server (PID $pid) on port 8000..."
        kill "$pid" 2>/dev/null || true
        TRIES=0
        while kill -0 "$pid" 2>/dev/null && [ "$TRIES" -lt 20 ]; do
          sleep 0.1
          TRIES=$((TRIES + 1))
        done
        ;;
      *)
        echo "Port 8000 is already used by another process (PID $pid: $CMD_LINE)."
        echo "Stop that process first, then re-run start.sh."
        exit 1
        ;;
    esac
  done
fi

echo "Starting Climbing & Finger Coach at http://127.0.0.1:8000"
exec env PYTHONPATH="$ROOT_DIR/backend" "$ROOT_DIR/.venv/bin/uvicorn" app.main:app --host 127.0.0.1 --port 8000
