#!/bin/bash
# send-key.sh <ssh name>: puts the DeepSeek account key on the server and restarts the show. Start it through the password vault's tool,
# with DEEPSEEK_API_KEY set. The key travels inside the ssh connection only: never in a command line, never printed.
export PATH="$PATH:/usr/bin:/bin"; cd "$(dirname "$0")" || exit 1
[ -n "$DEEPSEEK_API_KEY" ] || { echo "no key came in"; exit 1; }
printf 'DEEPSEEK_API_KEY=%s\n' "$DEEPSEEK_API_KEY" | ssh -o BatchMode=yes -o ConnectTimeout=15 "$1" 'umask 077; cd /srv/apps/blindrouter/deploy && cat > key.env && chmod 600 key.env && docker compose up -d --force-recreate 2>&1 | tail -1; for i in $(seq 30); do docker logs blindrouter 2>&1 | grep -q "is ready" && break; sleep 1; done; docker logs blindrouter 2>&1 | grep -oE "Real AI: DeepSeek is behind.*|REAL AI IS OFF.*|BlindRouter is ready"'
