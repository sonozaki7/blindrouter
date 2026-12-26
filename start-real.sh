#!/bin/bash
# start-real.sh: starts the show with the REAL DeepSeek behind one router, and leaves it running in the background.
# The account key must come in as the variable DEEPSEEK_API_KEY, from the password vault and never typed or pasted here (see BUILD-STATUS.md).
# The key is handed on inside the environment only: it is never printed and never written to a file.
#   REAL=Alder        which router (default Alder)       PORT=41160 the show's port      LAN=1 phones on the same Wi-Fi can join
#   ./start-real.sh stop      stops it again
export PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin"   # the vault tool starts us with a bare PATH
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-41160}"; LOG="/tmp/blindrouter-$PORT.log"; PIDF="/tmp/blindrouter-$PORT.pid"
NODE="$(command -v node || ls -d "$HOME"/.nvm/versions/node/v22*/bin/node /opt/homebrew/bin/node 2>/dev/null | head -1)"
export PATH="$HOME/.foundry/bin:$(dirname "$NODE"):$PATH"
if [ "${1:-}" = stop ]; then
  [ -s "$PIDF" ] && kill "$(cat "$PIDF")" 2>/dev/null && echo "Stopped." || echo "It was not running."
  rm -f "$PIDF"; exit 0
fi
if nc -z 127.0.0.1 "$PORT" 2>/dev/null; then echo "Something already uses port $PORT. Stop it first: PORT=$PORT ./start-real.sh stop"; exit 1; fi
[ -n "$DEEPSEEK_API_KEY" ] || echo "No account key came in, so the show starts with its pretend AI companies only."
REAL="${REAL:-Alder}" PORT="$PORT" nohup "$NODE" server.js ${LAN:+--lan} > "$LOG" 2>&1 < /dev/null &
echo $! > "$PIDF"; disown
for i in $(seq 1 60); do grep -q "is ready" "$LOG" && break; kill -0 "$(cat "$PIDF")" 2>/dev/null || break; sleep 0.5; done
cat "$LOG"
grep -q "is ready" "$LOG" || { echo "It did NOT start. The log is $LOG"; exit 1; }
