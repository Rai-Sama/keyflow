#!/usr/bin/env bash
set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

PORT="${KEYFLOW_PORT:-8765}"
URL="http://127.0.0.1:${PORT}"

if [ ! -d ".venv" ]; then
    echo "[Keyflow] Creating Python virtual environment..."
    python3 -m venv .venv
fi

source .venv/bin/activate

if ! python -c "import fastapi, uvicorn" 2>/dev/null; then
    echo "[Keyflow] Installing dependencies..."
    pip install --upgrade pip -q
    pip install -r requirements.txt -q
fi

echo "[Keyflow] Starting local server at ${URL}"
echo "[Keyflow] Press Ctrl+C to stop."

# Launch browser in app mode (or default browser) after short delay
(
    sleep 1.2
    if command -v brave-browser >/dev/null 2>&1; then
        brave-browser --app="$URL" >/dev/null 2>&1 &
    elif command -v google-chrome >/dev/null 2>&1; then
        google-chrome --app="$URL" >/dev/null 2>&1 &
    elif command -v chromium >/dev/null 2>&1; then
        chromium --app="$URL" >/dev/null 2>&1 &
    elif command -v xdg-open >/dev/null 2>&1; then
        xdg-open "$URL" >/dev/null 2>&1 &
    fi
) &

exec uvicorn app.main:app --host 127.0.0.1 --port "$PORT" --log-level warning
