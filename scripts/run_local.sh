#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
SETUP_ONLY=0
API_PID=""

usage() {
  printf 'Usage: bash scripts/run_local.sh [--setup-only]\n'
  printf '  --setup-only  Install dependencies and local models without starting servers.\n'
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi
if [[ "${1:-}" == "--setup-only" ]]; then
  SETUP_ONLY=1
elif [[ "$#" -gt 0 ]]; then
  usage >&2
  exit 2
fi

cd "$PROJECT_ROOT"

PYTHON_BIN="${PYTHON_BIN:-}"
if [[ -z "$PYTHON_BIN" ]]; then
  if command -v python3.11 >/dev/null 2>&1; then
    PYTHON_BIN="python3.11"
  elif command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="python3"
  else
    printf 'Python 3.11 or newer is required.\n' >&2
    exit 1
  fi
fi
if ! command -v "$PYTHON_BIN" >/dev/null 2>&1 ||
  ! "$PYTHON_BIN" -c 'import sys; raise SystemExit(sys.version_info < (3, 11))'; then
  printf 'Python 3.11 or newer is required. Set PYTHON_BIN to its executable.\n' >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1 ||
  ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 20 ? 1 : 0)'; then
  printf 'Node.js 20 or newer is required.\n' >&2
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  printf 'npm is required; install it with Node.js 20 or newer.\n' >&2
  exit 1
fi

if [[ ! -x ".venv311/bin/python" ]]; then
  "$PYTHON_BIN" -m venv .venv311
fi
VENV_PYTHON=".venv311/bin/python"
if ! "$VENV_PYTHON" -c 'import sys; raise SystemExit(sys.version_info < (3, 11))'; then
  printf 'The existing .venv311 uses Python older than 3.11. Recreate it before continuing.\n' >&2
  exit 1
fi

"$VENV_PYTHON" scripts/prepare_local_env.py
"$VENV_PYTHON" -m pip install -r backend/requirements.txt
npm install --prefix frontend
"$VENV_PYTHON" scripts/download_vision_model.py

if [[ "$SETUP_ONLY" -eq 1 ]]; then
  printf 'Setup complete. Start the app with: bash scripts/run_local.sh\n'
  exit 0
fi

printf 'Ensure MongoDB is running, or set DATABASE_URL in .env to your MongoDB instance.\n'
"$VENV_PYTHON" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8001 &
API_PID=$!

cleanup() {
  if [[ -n "$API_PID" ]]; then
    if kill -0 "$API_PID" 2>/dev/null; then
      kill "$API_PID" 2>/dev/null || true
    fi
    wait "$API_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

attempt=0
until "$VENV_PYTHON" -c \
  'import socket; socket.create_connection(("127.0.0.1", 8001), timeout=1).close()' \
  >/dev/null 2>&1; do
  if ! kill -0 "$API_PID" 2>/dev/null; then
    printf 'The API stopped before it became ready. Check whether port 8001 is in use.\n' >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  if [[ "$attempt" -ge 20 ]]; then
    printf 'The API did not become ready on port 8001.\n' >&2
    exit 1
  fi
  sleep 0.5
done

printf 'API:      http://localhost:8001\n'
printf 'Health:   http://localhost:8001/api/v1/health\n'
printf 'Frontend: http://localhost:5173\n'
printf 'Press Ctrl+C to stop the frontend and API.\n'

cd frontend
VITE_API_BASE_URL=http://127.0.0.1:8001 \
  npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
