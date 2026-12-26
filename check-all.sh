#!/bin/bash
# check-all.sh: every check of the project, with one line per check at the end.   About 4 minutes.
#   ./check-all.sh            everything
#   ./check-all.sh one        everything, one check at a time (for a laptop with little memory; about 10 minutes)
#   ./check-all.sh quick      without the slow ones (the 150-phone room, the Kleros appeal, the screen sizes)
# Checks that do not disturb each other run side by side; the full room runs alone, because it measures time.
# Each check starts its own copy of what it needs on its own ports and stops it again. Nothing leaves this laptop, and the real AI
# company is never used. One exception: the Kleros check reads the public Kleros test network once, to make its local copy.
# Ports, so that no two checks that run side by side can meet: browser walk 41160, Kleros 41180, room and sizes 41190 to 41236, zkTLS 41250,
# contract 41301 to 41340, auditor 41440 to 41455, public address 41460 to 41511, whole shows 41520 to 41571, website 41620 to 41632, credits 41345.
cd "$(dirname "$0")"
unset REAL DEEPSEEK_API_KEY
export PATH="$HOME/.foundry/bin:$HOME/.cargo/bin:$PATH"
command -v node >/dev/null || export PATH="$(dirname "$(ls "$HOME"/.nvm/versions/node/v22*/bin/node 2>/dev/null | tail -1)"):$PATH"
ONE=; [ "${1:-}" = one ] && ONE=1
LOG=$(mktemp -d)
N=0
run() {   # run "what it shows" command...   (in the background; "together" waits for all that were started)
  local what="$1"; shift
  N=$((N + 1)); local f="$LOG/$(printf '%02d' $N)"
  printf '%s ...\n' "$what"
  ( t0=$SECONDS
    if "$@" > "$f.log" 2>&1; then echo "PASS  $(printf '%4s' $((SECONDS - t0))) s  $what: $(grep -v '^$' "$f.log" | tail -1 | cut -c1-90)" > "$f.line"
    else echo "FAIL  $(printf '%4s' $((SECONDS - t0))) s  $what  (see $f.log)" > "$f.line"; tail -15 "$f.log"; fi ) &
  [ -z "$ONE" ] || wait
}
together() { wait; }
run "whole shows with pretend phones that try to cheat"                node test.js
run "the contract refuses every wrong or out-of-order call"            node meter-test.js
run "an outside auditor rebuilds the case from the chain alone"        node audit-test.js
run "a visitor from a public web address can only join and ask"       node public-test.js
run "the website: credits, an honest bill, a padded bill"                  node site-test.js
run "the check of a sealed chip refuses every wrong statement"        node sealed-test.js
run "play USDC turns into credits, wrong payments are refused"          node credit-test.js
run "one receipt made and checked, forgeries refused (zkTLS)"          ./zktls/run.sh
together
[ -f ../B07/gallery.js ] && run "a real browser presses every button of the show"   node ../B07/gallery.js check TRIP --walk-only
if [ "${1:-}" != quick ]; then
  run "the appeal to Kleros on a local copy of its test network"       node kleros-play.mjs
  together
  run "a full room: 150 phones at once"                                node fullroom.js
  together
  run "no cut or overlapping text at 7 screen sizes, full room"        node stage-shots/widths.js big
  run "no cut or overlapping text at 7 screen sizes, room of 5"        node stage-shots/widths.js small
fi
together
echo
cat "$LOG"/*.line
BAD=$(cat "$LOG"/*.line | grep -c '^FAIL'); DONE=$(ls "$LOG"/*.line | wc -l)
LEFT=$(pgrep -fl "TRIP/company.js|trip-zktls notary|company.js (Alder|Birch|Cedar)" | grep -c . || true)
[ "$LEFT" = 0 ] || { echo "WARNING: $LEFT helper program(s) are still running: pgrep -fl 'company.js|trip-zktls'"; }
[ "$BAD" = 0 ] && [ "$DONE" -eq "$N" ] && { echo; echo "EVERYTHING PASSED"; rm -rf "$LOG"; exit 0; }
echo; echo "$BAD CHECK(S) FAILED"; exit 1
