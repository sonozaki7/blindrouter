#!/bin/bash
# check-all.sh: every check Trip has, one after another, with one line per check at the end.   About 7 minutes.
#   ./check-all.sh            everything
#   ./check-all.sh quick      without the two slow ones (the 150-phone room and the Kleros appeal)
# Each check starts its own copy of what it needs on its own ports and stops it again. Nothing leaves this laptop,
# except that the Kleros check reads the public Kleros test network once to make its local copy.
cd "$(dirname "$0")"
export PATH="$HOME/.foundry/bin:$HOME/.cargo/bin:$PATH"
LOG=$(mktemp -d)
RESULTS=()
BAD=0
run() {   # run "what it shows" command...
  local what="$1"; shift
  local t0=$SECONDS f="$LOG/$(echo "$1 $2" | tr -c 'a-zA-Z0-9' '_').log"
  printf '%s ...\n' "$what"
  if "$@" > "$f" 2>&1; then RESULTS+=("PASS  $(printf '%4s' $((SECONDS - t0))) s  $what: $(grep -v '^$' "$f" | tail -1 | cut -c1-90)")
  else BAD=$((BAD + 1)); RESULTS+=("FAIL  $(printf '%4s' $((SECONDS - t0))) s  $what  (see $f)"); tail -15 "$f"; fi
}
run "the lock of lane A on its own: a router cannot read or change it"  node seal-test.js
run "whole shows in both lanes, with pretend phones that try to cheat"  node test.js
run "the contract refuses every wrong or out-of-order call"            node contract-test.js
run "an outside auditor rebuilds the case from the chain alone"        node audit-test.js
run "one zkTLS proof made and checked, five forgeries refused"         ./zktls/run.sh
if [ "${1:-}" != quick ]; then
  run "a full room: 150 phones at once"                                node fullroom.js
  run "the appeal to Kleros on a local copy of its test network"       node kleros-play.mjs
fi
[ -f ../B07/gallery.js ] && run "a real browser presses every button of the show"   node ../B07/gallery.js check TRIP --walk-only
if [ "${1:-}" != quick ]; then
  run "no cut or overlapping text at 7 screen sizes, full room"        node stage-shots/widths.js big
  run "no cut or overlapping text at 7 screen sizes, room of 5"        node stage-shots/widths.js small
fi
echo
printf '%s\n' "${RESULTS[@]}"
LEFT=$(pgrep -fl "TRIP/company.js|trip-zktls notary" | grep -c . || true)
[ "$LEFT" = 0 ] || { echo "WARNING: $LEFT helper program(s) are still running: pgrep -fl 'company.js|trip-zktls'"; }
[ $BAD = 0 ] && { echo; echo "EVERYTHING PASSED"; rm -rf "$LOG"; exit 0; }
echo; echo "$BAD CHECK(S) FAILED"; exit 1
