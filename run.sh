#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

PYTHON="${PYTHON:-.venv/bin/python}"
if [[ ! -x "$PYTHON" ]]; then
  PYTHON="python3"
fi

if [[ "${1:-}" == "dev" ]]; then
  echo "Starting Menged Signal backend on http://127.0.0.1:8000 ..."
  "$PYTHON" backend/backend_server.py &
  BACKEND_PID=$!
  trap 'kill "$BACKEND_PID" 2>/dev/null || true' EXIT
  echo "Starting Vite dev server on http://127.0.0.1:5173 ..."
  npm --prefix traffic-light-controller run dev
else
  if [[ ! -f traffic-light-controller/dist/index.html ]]; then
    echo "Building React frontend..."
    npm --prefix traffic-light-controller run build
  fi
  echo "Starting Menged Signal unified app on http://127.0.0.1:${PORT:-8000} ..."
  exec "$PYTHON" backend/backend_server.py
fi
