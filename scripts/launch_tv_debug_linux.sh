#!/bin/bash
# Launch TradingView Desktop on Linux with Chrome DevTools Protocol enabled
# Usage: ./scripts/launch_tv_debug_linux.sh [port]

PORT="${1:-9222}"

# TradingView logs to stdout constantly. If that is the launching shell's pipe,
# the first write after the shell exits fails with EPIPE and crashes the app.
LOG_DIR="$HOME/.local/share/tradingview-mcp"
LOG_FILE="$LOG_DIR/launch-tv-$PORT.log"
mkdir -p "$LOG_DIR"

APP=""
LOCATIONS=(
  "/opt/TradingView/tradingview"
  "/opt/TradingView/TradingView"
  "$HOME/.local/share/TradingView/TradingView"
  "/usr/bin/tradingview"
  "/usr/local/bin/tradingview"
  "/snap/tradingview/current/tradingview"
)

for loc in "${LOCATIONS[@]}"; do
  if [ -f "$loc" ] && [ -x "$loc" ]; then
    APP="$loc"
    break
  fi
done

if [ -z "$APP" ]; then
  APP=$(which tradingview 2>/dev/null || which TradingView 2>/dev/null)
fi

FLATPAK_APP_ID=""
if [ -z "$APP" ] && command -v flatpak >/dev/null 2>&1; then
  FLATPAK_APP_ID=$(flatpak list --app --columns=application 2>/dev/null | grep -i tradingview | head -1)
fi

if [ -z "$APP" ] && [ -z "$FLATPAK_APP_ID" ]; then
  APP=$(find /opt /usr/local /snap "$HOME/.local" -path "$HOME/.local/share/flatpak" -prune -o -type f -executable \( -name "tradingview" -o -name "TradingView" \) -print 2>/dev/null | head -1)
fi

if [ -n "$FLATPAK_APP_ID" ]; then
  # The bundle's binary expects the sandbox's /app mount, so only `flatpak run` works.
  LAUNCH=(flatpak run "$FLATPAK_APP_ID")
  flatpak kill "$FLATPAK_APP_ID" 2>/dev/null
elif [ -f "$APP" ]; then
  LAUNCH=("$APP")
else
  echo "Error: TradingView not found."
  echo "Checked: /opt/TradingView, ~/.local/share/TradingView, snap, flatpak, PATH"
  echo ""
  echo "If installed elsewhere, run manually:"
  echo "  /path/to/tradingview --remote-debugging-port=$PORT"
  exit 1
fi

# Kill any existing TradingView by exact process name (pkill -f would also match
# the MCP server running from the tradingview-mcp repo)
pkill -x -i tradingview 2>/dev/null
sleep 1

echo "Found TradingView: ${LAUNCH[*]}"
echo "Launching with --remote-debugging-port=$PORT (log: $LOG_FILE) ..."
"${LAUNCH[@]}" --remote-debugging-port="$PORT" > "$LOG_FILE" 2>&1 &
TV_PID=$!
echo "PID: $TV_PID"

echo "Waiting for CDP..."
for i in $(seq 1 15); do
  if curl -s -m 2 "http://localhost:$PORT/json/version" > /dev/null 2>&1; then
    echo "CDP ready at http://localhost:$PORT"
    curl -s -m 2 "http://localhost:$PORT/json/version" | python3 -m json.tool 2>/dev/null || curl -s -m 2 "http://localhost:$PORT/json/version"
    exit 0
  fi
  sleep 1
done

echo "Warning: CDP not responding after 15s. TradingView may still be loading."
