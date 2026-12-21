#!/usr/bin/env sh
set -e

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
PROJECT_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"

export PIP_CACHE_DIR="$PROJECT_ROOT/.cache/pip"
export npm_config_cache="$PROJECT_ROOT/.cache/npm"
export PYTHONPYCACHEPREFIX="$PROJECT_ROOT/.cache/pycache"
mkdir -p "$PIP_CACHE_DIR" "$npm_config_cache" "$PYTHONPYCACHEPREFIX" "$PROJECT_ROOT/data/cache" "$PROJECT_ROOT/data/samples"

if [ ! -f "$PROJECT_ROOT/.env" ] && [ -f "$PROJECT_ROOT/.env.example" ]; then
  cp "$PROJECT_ROOT/.env.example" "$PROJECT_ROOT/.env"
fi

if [ ! -f "$PROJECT_ROOT/frontend/dist/index.html" ]; then
  echo "[1/2] Building frontend production bundle..."
  (cd "$PROJECT_ROOT/frontend" && npm run build)
fi

VENV_PY="$PROJECT_ROOT/backend/.venv/bin/python"
if [ ! -x "$VENV_PY" ]; then
  echo "Creating Python virtual environment in backend/.venv ..."
  python3 -m venv "$PROJECT_ROOT/backend/.venv"
  "$VENV_PY" -m pip install -r "$PROJECT_ROOT/backend/requirements.txt"
fi

echo "Starting single-process Workbench on http://127.0.0.1:8765 ..."
cd "$PROJECT_ROOT/backend"
exec "$VENV_PY" -m uvicorn app.main:app --host 127.0.0.1 --port 8765 > "$PROJECT_ROOT/.cache/backend.log" 2>&1
