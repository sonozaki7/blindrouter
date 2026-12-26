#!/bin/bash
# kleros-testnet.sh: ONE real Kleros case for Trip on the Kleros TEST network (Arbitrum Sepolia; free play money only).
# Read KLEROS.md first. It needs a test wallet with two accounts. It never touches a main network.
#
#   ./kleros-testnet.sh juror      1. the juror account takes free test PNK (juror tokens) and stakes them in court 6. Do this first.
#   ./kleros-testnet.sh open       2. puts the main contract (Meter) and its court on the chain, locks a deposit, holds money for one chat,
#                                     bills it ten times too high, objects, writes down the first answer, appeals: a real Kleros case
#   ./kleros-testnet.sh draw       3. helps the court draw the juror. Again every few minutes until it says the juror is drawn (up to an hour)
#   ./kleros-testnet.sh vote 1     4. 5 minutes after `open` or later: the juror votes (1 = overcharged, 2 = billed right)
#   ./kleros-testnet.sh finish     5. 12 hours after the vote: the court carries out its ruling, the money moves, and it prints who got what
#   ./kleros-testnet.sh status     any time: where the case stands and what comes next
#
# Every step looks at the chain first and does only what is still missing. So after an error, or a lost connection: run the same step again.
#
# Who signs (never written to a file by this script): `cast` wallet options, given when you run it. The addresses are always needed.
#   ASKER=<address> ASKER_OPTS="--account trip-asker"    sets everything up, pays the deposit, the held money, the jury fee and most of the gas
#   JUROR=<address> JUROR_OPTS="--account trip-juror"    judges
#   (or ASKER_KEY / JUROR_KEY: the private key of a TEST account, handed in by the password vault)
# Where: RPC=http://127.0.0.1:PORT (a local `anvil` copy, for rehearsal) or, only with REAL=yes, the public test network.
# STATE: the file that remembers the case. Default ./kleros-testnet.state; for a local copy /tmp/kleros-rehearsal.state.
# Needs the folder kleros-real-evidence/ (the receipt; see kleros-proof.mjs).
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.foundry/bin:$PATH"
R="${RPC:-}"
CORE=0xE8442307d36e9bf6aB27F1A009F95CE8E11C3479      # the Kleros court program
REG=0xe763d31Cb096B4bc7294012B78FC7F148324ebcb       # where question texts are stored
EVID=0xA88A9a25cE7f1d8b3941dA3b322Ba91D009E1397      # where evidence is posted
SM=0xbAA5068F0bD1417046250A3eDe2B1F27e31383BD        # draws jurors
PNK=0x34B944D42cAcfC8266955D07A80181D2054aa225       # juror token (test)
FAUCET=0x9f6ffc13B685A68ae359fCA128dfE776458Df464    # gives 10,000 test PNK once per address
DK=0x0c38f115D001d3b5bBec5e8D44f78C7B61A27D94        # takes the votes
DEAD=0x000000000000000000000000000000000000dEaD      # money sent here is burned
COURT="${KLEROS_COURT:-6}"; BOND="${BOND:-0.001ether}"; HOLD="${HOLD:-0.0001ether}"; STAKE="${STAKE_PNK:-5000}"
# Time limits, in seconds. Bill, object and appeal all happen inside `open`; six hours leave room to run `open` again after an error.
# Once the case is appealed none of the three matters. The contract closes a case without a ruling only after 4 x EXIT = 28 days.
LIMIT=21600; EXIT=604800
case "$R" in
  http://127.0.0.1:*) WHERE=local; STATE="${STATE:-/tmp/kleros-rehearsal.state}"
    cast rpc web3_clientVersion -r "$R" | grep -qi anvil || { echo "not a local anvil chain, refusing"; exit 2; } ;;
  https://sepolia-rollup.arbitrum.io/rpc) WHERE=public; STATE="${STATE:-./kleros-testnet.state}"
    [ "${REAL:-}" = yes ] || { echo "this is the real test network: add REAL=yes if the owner asked for it"; exit 2; } ;;
  *) echo "set RPC to a local anvil copy (http://127.0.0.1:PORT) or, with REAL=yes, to https://sepolia-rollup.arbitrum.io/rpc"; exit 2 ;;
esac
[ "$(cast chain-id -r "$R")" = 421614 ] || { echo "this chain is not the Kleros test network (421614), refusing"; exit 2; }
TC=; T=; PAYTO=; CHAT=; CASE=; EVIDENCE_SENT=; CASE_WHERE=; BILL_TX=
[ -f "$STATE" ] && . "$STATE"
[ -z "$CASE_WHERE" ] || [ "$CASE_WHERE" = "$WHERE" ] || { echo "$STATE belongs to a case on the $CASE_WHERE network, not this one. Set STATE to another file."; exit 2; }
keep() { echo "$1=$2" >> "$STATE"; }

# ---- sending. A transaction that the chain refused counts as an error.
sent() { local out; out=$(cat); [ "$(echo "$out" | jq -r .status)" = 0x1 ] || { echo "the chain refused a transaction: $(echo "$out" | jq -r .transactionHash)" >&2; return 1; }
  [ -z "${GASLOG:-}" ] || echo "$1 $(echo "$out" | jq -r .gasUsed | cast to-dec)" >> "$GASLOG"; echo "$out"; }
asker() { if [ -n "${ASKER_KEY:-}" ]; then cast send -r "$R" --json --private-key "$ASKER_KEY" "$@"; else cast send -r "$R" --json ${ASKER_OPTS:?set ASKER_OPTS or ASKER_KEY} "$@"; fi | sent asker; }
juror() { if [ -n "${JUROR_KEY:-}" ]; then cast send -r "$R" --json --private-key "$JUROR_KEY" "$@"; else cast send -r "$R" --json ${JUROR_OPTS:?set JUROR_OPTS or JUROR_KEY} "$@"; fi | sent juror; }

# ---- reading. Each prints one plain value, or nothing when it cannot be read.
ask() { local n=$1; shift; { cast call -r "$R" "$@" 2>/dev/null || true; } | sed -n "${n}p" | awk '{print $1}'; }
router() { ask "$1" "$T" "providers(uint8)(address,uint256,bytes32,uint8,uint32,uint32,uint256,uint64,uint64,uint64,uint256,uint256,uint256)" 1; }   # 2 = the deposit, 4 = 0 none, 1 good, 2 in court, 3 overcharged
tab() { ask "$1" "$T" "tabs(bytes32)(address,uint8,uint32,uint8,uint64,uint64,uint32,uint256,bytes32)" "$CHAT"; }     # 4 = 0 none, 1 open, 2 billed, 3 objected, 4 router paid, 5 given back
look() { ask "$1" "$TC" "cases(uint8)(uint8,uint64,bool,bool,uint8,uint8,uint256,address)" 1; }                       # 1 = first answer, 3 = appealed, 5 = final answer, 7 = the Kleros case number
bound() { ask 1 "$TC" "trip()(address)"; }
dispute() { ask "$1" "$CORE" "disputes(uint256)(uint96,address,uint8,bool,uint256)" "$CASE"; }                        # 3 = stage: 0 evidence 1 commit 2 vote 3 appeal 4 execution; 4 = ruling carried out; 5 = since when
voter() { ask "$1" "$DK" "getVoteInfo(uint256,uint256,uint256)(address,bytes32,uint256,bool)" "$CASE" 0 0; }          # 1 = the drawn juror, 4 = has voted
phase() { ask 1 "$SM" "phase()(uint8)"; }                                                                             # 0 staking, 1 waiting for a random number, 2 drawing
stake_in() { ask 3 "$SM" "getJurorBalance(address,uint96)(uint256,uint256,uint256,uint256)" "$2" "$1"; }
stake() { ask 3 "$SM" "getJurorBalance(address,uint96)(uint256,uint256,uint256,uint256)" "$1" "$COURT"; }
holds() { cast balance -e "$1" -r "$R"; }
small() { echo "$1" | tr 'A-F' 'a-f'; }
is() { [ "$(small "$("${@:2}")")" = "$(small "$1")" ]; }
wait_for() { local i; for i in $(seq 30); do is "$@" && return 0; sleep 1; done; echo "the chain does not show the last step yet. Run the same command again." >&2; return 1; }   # a public network needs a moment
need_case() { [ -n "$CASE" ] || { echo "no case yet: run ./kleros-testnet.sh open"; exit 2; }; }
drawn() { case "$(voter 1)" in ''|0x0000000000000000000000000000000000000000) return 1 ;; esac; }
page() { echo "https://v2-testnet.kleros.builders/#/cases/$CASE"; }

main() {            # everything stands in one function, so the script is read completely before the first step runs
case "${1:-}" in
juror)
  JU="${JUROR:?set JUROR to the address of the juror account}"; WANT="${STAKE}000000000000000000"
  if [ "$COURT" != 6 ] && ! is 0 stake_in 6 "$JU"; then juror "$CORE" "setStake(uint96,uint256)" 6 0 >/dev/null; wait_for 0 stake_in 6 "$JU"; echo "took the stake out of court 6"; fi   # our first case was there
  FREE=$(ask 1 "$PNK" "balanceOf(address)(uint256)" "$JU")
  if ! is "$WANT" stake "$JU" && [ "$(node -p "BigInt('$FREE') < BigInt('$WANT')")" = true ] && [ "$FREE" != 0 ]; then      # this court asks for more than one gift of the faucet: the asker takes its own and lends it
    is 0 ask 1 "$PNK" "balanceOf(address)(uint256)" "$ASKER" && asker "$FAUCET" "request()" >/dev/null; sleep 2
    asker "$PNK" "transfer(address,uint256)" "$JU" "$(node -p "String(BigInt('$WANT') - BigInt('$FREE'))")" >/dev/null; wait_for "$WANT" ask 1 "$PNK" "balanceOf(address)(uint256)" "$JU"; echo "the asker lent the rest of the test PNK"
  fi
  if is "$WANT" stake "$JU"; then echo "already done: juror $JU has $STAKE test PNK staked in court $COURT"; exit 0; fi
  if [ "$(ask 1 "$PNK" "balanceOf(address)(uint256)" "$JU")" = 0 ]; then juror "$FAUCET" "request()" >/dev/null; echo "took 10,000 free test PNK"; fi
  is "$WANT" ask 1 "$PNK" "allowance(address,address)(uint256)" "$JU" "$CORE" || juror "$PNK" "approve(address,uint256)" "$CORE" "$WANT" >/dev/null
  juror "$CORE" "setStake(uint96,uint256)" "$COURT" "$WANT" >/dev/null
  for i in 1 2 3 4 5; do is "$WANT" stake "$JU" && break; sleep 1; done
  if is "$WANT" stake "$JU"; then echo "juror $JU staked $STAKE test PNK in court $COURT"
  else echo "the stake of juror $JU was accepted, but the court is busy drawing (step $(phase)) and counts it only when staking opens again. Look with: ./kleros-testnet.sh status"; fi ;;
open)
  ME="${ASKER:?set ASKER to the address of the asker account}"
  [ -z "$CASE" ] || [ -z "$EVIDENCE_SENT" ] || { echo "the case is open already: number $CASE, see $STATE.  Page: $(page)"; exit 0; }
  EXTRA=$(cast abi-encode "f(uint256,uint256,uint256)" "$COURT" 1 1)
  FEE=$(ask 1 "$CORE" "arbitrationCost(bytes)(uint256)" "$EXTRA")
  BOND_WEI=$(cast to-wei "${BOND%ether}"); HOLD_WEI=$(cast to-wei "${HOLD%ether}"); PRICE=$((HOLD_WEI / 1000))       # the held money pays for 1000 tokens
  D=$(node "${PROOF:-kleros-proof.mjs}"); of() { echo "$D" | jq -r ".$1"; }
  if [ -z "$TC" ]; then
    NEED=$((BOND_WEI + HOLD_WEI + FEE + 1000000000000000)); HAS=$(cast balance "$ME" -r "$R")
    [ "$(node -p "BigInt('$HAS') >= BigInt('$NEED')")" = true ] || { echo "the asker $ME holds $(cast from-wei "$HAS") test ETH. Needed: $(cast from-wei "$NEED") (deposit, held money, jury fee, 0.001 for gas)"; exit 1; }
    [ -n "$CASE_WHERE" ] || keep CASE_WHERE "$WHERE"
    TC=$(asker --create "$(jq -r .bytecode chain/TripCourt.json)$(cast abi-encode "c(address,address,address,uint64)" $CORE $REG "$ME" $LIMIT | cut -c3-)" | jq -r .contractAddress); keep TC "$TC"
  fi
  echo "1. the court contract  $TC"
  if [ -z "$T" ]; then
    # The asker account plays the app and the router here.
    T=$(asker --create "$(jq -r .bytecode chain/Meter.json)$(cast abi-encode "c(address,address,uint64,uint64,uint64)" "$ME" "$TC" $LIMIT $LIMIT $EXIT | cut -c3-)" | jq -r .contractAddress); keep T "$T"
  fi
  echo "2. the main contract   $T"
  if [ -z "$PAYTO" ]; then PAYTO="${PERSON:-$(cast wallet new --json | jq -r '.[0].address')}"; keep PAYTO "$PAYTO"; fi   # a fresh empty address (its key is thrown away): the payout is easy to see
  if [ -z "$CHAT" ]; then CHAT=$(of chat); keep CHAT "$CHAT"; fi
  [ "$CHAT" = "$(of chat)" ] || { echo "the receipt in the evidence folder is not the one this case began with"; exit 1; }
  for i in $(seq 30); do [ -z "$(router 4)" ] || [ -z "$(look 1)" ] || break; sleep 1; done       # until both contracts can be read
  is "$T" bound || { asker "$TC" "bind(address)" "$T" >/dev/null; wait_for "$T" bound; }
  if is 0 router 4; then asker "$T" "pledge(uint8,bytes32,uint256)" 1 "$(of pledge)" "$PRICE" --value "$BOND_WEI" >/dev/null; wait_for 1 router 4; fi
  echo "3. the pretend router Cedar locked $BOND behind its promise"
  if is 0 tab 4; then asker "$T" "openFor(bytes32,address,uint8,uint256)" "$CHAT" "$PAYTO" 1 "$HOLD_WEI" --value "$HOLD_WEI" >/dev/null; wait_for 1 tab 4; fi
  echo "4. $HOLD is held for one chat of the person $PAYTO"
  if is 1 tab 4; then BILL_TX=$(asker "$T" "bill(bytes32,uint32,bytes32)" "$CHAT" "$(of billed)" "$(of receipt)" | jq -r .transactionHash); keep BILL_TX "$BILL_TX"; wait_for 2 tab 4; fi
  if is 2 tab 4; then asker "$T" "object(bytes32)" "$CHAT" >/dev/null; wait_for 3 tab 4; fi
  echo "5. Cedar billed $(tab 7) tokens, its receipt shows $(of tokens): objected"
  if is 1 router 4; then asker "$T" "openCase(uint8)" 1 >/dev/null; wait_for 2 router 4; fi
  if is 0 look 1; then asker "$TC" "roomRules(uint8,uint8)" 1 1 >/dev/null; wait_for 1 look 1; fi
  echo "6. first answer written down: overcharged (no money moved)"
  if is false look 3; then asker "$TC" "appeal(uint8,bytes,string)" 1 "$EXTRA" "$(of template)" --value "$FEE" >/dev/null; wait_for true look 3; fi
  if [ -z "$CASE" ]; then
    wait_for true look 3; N=$(look 7); [ -n "$N" ] || { echo "could not read the case number: run open again"; exit 1; }
    CASE=$N; keep CASE "$CASE"
  fi
  asker "$EVID" "submitEvidence(uint256,string)" "$(ask 1 "$TC" "evidenceGroup(uint256)(uint256)" "$CASE")" "$(of evidence | sed "s#CONTRACT#https://sepolia.arbiscan.io/address/$T#g; s#BILLTX#https://sepolia.arbiscan.io/tx/$BILL_TX#g")" >/dev/null; keep EVIDENCE_SENT yes
  echo "7. appealed: Kleros case $CASE is open (jury fee $(cast from-wei "$FEE") test ETH).  Page: $(page)"
  echo "Next: ./kleros-testnet.sh draw, again every few minutes until the juror is drawn; then ./kleros-testnet.sh vote 1" ;;
draw)
  need_case
  if ! drawn && ! is 2 phase; then
    if asker "$SM" "passPhase()" >/dev/null 2>&1; then sleep 2; echo "moved the juror-drawing machine one step"; else echo "the drawing machine cannot move yet (it waits up to 30 minutes for staking, then for a random number)"; fi
  fi
  if ! drawn && is 2 phase; then asker "$CORE" "draw(uint256,uint256)" "$CASE" 10 >/dev/null 2>&1 || true; sleep 2; fi
  if drawn; then echo "the juror of case $CASE is drawn: $(voter 1)"; [ -z "${JUROR:-}" ] || is "$JUROR" voter 1 || { echo "WARNING: this is not our juror account $JUROR. Only that person can vote."; exit 1; }
  else echo "no juror yet (step $(phase): 0 = staking, 1 = waiting for a random number, 2 = drawing). Run draw again in a few minutes."; fi ;;
vote)
  need_case; ANSWER="${2:?answer 1 or 2}"; JU="${JUROR:?set JUROR to the address of the juror account}"
  case "$ANSWER" in 1|2) ;; *) echo "the answer must be 1 (overcharged) or 2 (billed right)"; exit 2 ;; esac
  drawn || { echo "no juror is drawn yet: ./kleros-testnet.sh draw"; exit 1; }
  is "$JU" voter 1 || { echo "the court drew $(voter 1), not our juror $JU. Only that person can vote."; exit 1; }
  if is false voter 4; then
    HIDDEN=$(ask 2 "$CORE" "courts(uint256)(uint96,bool,uint256,uint256,uint256,uint256,bool)" "$COURT"); FIRST=2; [ "$HIDDEN" = true ] && FIRST=1       # true = the vote is sealed first and opened later
    WHY="I compared the bill on the chain with the receipt of the chat."; SALT=0; [ "$HIDDEN" = true ] && SALT=$(cast to-dec "$(cast keccak "blindrouter-$CASE-$JU")")
    if is 0 dispute 3; then asker "$CORE" "passPeriod(uint256)" "$CASE" >/dev/null 2>&1 || true; for i in 1 2 3 4 5 6; do is $FIRST dispute 3 && break; sleep 1; done; fi
    if is 1 dispute 3; then
      ZERO=0x0000000000000000000000000000000000000000000000000000000000000000
      if is $ZERO voter 2; then juror "$DK" "castCommit(uint256,uint256[],bytes32)" "$CASE" "[0]" "$(ask 1 "$DK" "hashVote(uint256,uint256,string)(bytes32)" "$ANSWER" "$SALT" "$WHY")" >/dev/null; for i in 1 2 3 4 5 6 7 8; do is $ZERO voter 2 || break; sleep 1; done; echo "the sealed vote is in"; fi
      asker "$CORE" "passPeriod(uint256)" "$CASE" >/dev/null 2>&1 || true; for i in 1 2 3 4 5 6; do is 2 dispute 3 && break; sleep 1; done
    fi
    is 2 dispute 3 || { echo "voting is not open (stage $(dispute 3): 0 = evidence, 3 = the vote is over). The evidence time is not over: try again soon."; exit 1; }
    juror "$DK" "castVote(uint256,uint256[],uint256,uint256,string)" "$CASE" "[0]" "$ANSWER" "$SALT" "$WHY" >/dev/null; wait_for true voter 4
  else echo "the juror has voted already"; fi
  if is 2 dispute 3; then asker "$CORE" "passPeriod(uint256)" "$CASE" >/dev/null 2>&1 || true; sleep 1; fi       # every juror has voted, so the vote may end early
  is 2 dispute 3 && { echo "the vote for answer $(voter 3) is in, but the stage did not move on yet: run vote again, the appeal time starts only then"; exit 1; }
  echo "the juror voted for answer $(voter 3). The appeal time runs. Then: ./kleros-testnet.sh finish" ;;
finish)
  need_case
  drawn && is true voter 4 || { echo "the juror has not voted yet: ./kleros-testnet.sh vote 1"; exit 1; }
  if ! is 4 dispute 3; then asker "$CORE" "passPeriod(uint256)" "$CASE" >/dev/null 2>&1 || true; for i in 1 2 3 4 5 6; do is 4 dispute 3 && break; sleep 1; done; fi
  is 4 dispute 3 || { echo "the appeal time is not over yet. See ./kleros-testnet.sh status"; exit 1; }
  if is false dispute 4; then                                # anyone may press this; Kleros' own helper may have been faster
    TX=$(asker "$CORE" "executeRuling(uint256)" "$CASE" | jq -r .transactionHash); wait_for true dispute 4; echo "the Kleros court carried out its ruling in transaction $TX"
  else echo "the Kleros court has carried out its ruling already"; fi
  # Anyone may do the last step. Overcharged: hand out the money. Billed right: the router collects the money held for the chat.
  # The gas limit is fixed: the contract refuses to send money when less than 200,000 gas is left, and an automatic guess can be too low.
  for i in 1 2 3 4 5 6; do is 2 router 4 || break; sleep 1; done
  case "$(router 4)" in
    3) if is 3 tab 4; then TX=$(asker --gas-limit 600000 "$T" "pay(uint8,uint256,uint256)" 1 0 10 | jq -r .transactionHash); wait_for 5 tab 4; echo "the money was handed out in transaction $TX"; else echo "the money was handed out already"; fi
       EACH=$(router 11); BACK=$(tab 8); REST=$(router 12)
       echo "RULING: overcharged. The router Cedar lost its deposit:"
       echo "  $(cast from-wei "$(node -p "String(BigInt('$EACH') + BigInt('$BACK') + BigInt('$REST'))")") test ETH to the person $PAYTO ($(cast from-wei "$EACH") of the deposit, $(cast from-wei "$BACK") held money back)"
       echo "  $(cast from-wei "$(node -p "String(BigInt('$EACH') + BigInt('$REST'))")") test ETH burned (sent to $DEAD, which nobody controls)" ;;
    1) if is 3 tab 4; then TX=$(asker --gas-limit 600000 "$T" "collect(bytes32)" "$CHAT" | jq -r .transactionHash); wait_for 4 tab 4; echo "the held money was collected in transaction $TX"; fi
       echo "RULING: billed right. Cedar keeps its deposit of $(cast from-wei "$(router 2)") test ETH and got the $(cast from-wei "$(tab 8)") held for the chat. The person got nothing." ;;
    *) echo "the main contract has no ruling yet: run finish again"; exit 1 ;;
  esac
  echo "now: the person holds $(holds "$PAYTO"), the main contract $T holds $(holds "$T") test ETH.  Page: $(page)" ;;
status)
  if [ -n "${JUROR:-}" ]; then echo "juror $JUROR: $(cast from-wei "$(stake "$JUROR")") test PNK staked in court $COURT, $(holds "$JUROR") test ETH"; fi
  [ -z "${ASKER:-}" ] || echo "asker $ASKER: $(holds "$ASKER") test ETH"
  need_case
  P=$(dispute 3); NAMES=(evidence commit vote appeal execution); NOW=$(cast block latest -f timestamp -r "$R"); SINCE=$(dispute 5)
  TIMES=($(cast call "$CORE" "getTimesPerPeriod(uint96)(uint256[4])" "$COURT" -r "$R" | sed -E 's/ \[[^]]*\]//g' | tr -d '[],'))
  echo "Kleros case $CASE: stage ${NAMES[$P]}, for $(((NOW - SINCE) / 60)) minutes$([ "$P" = 4 ] || echo " of $((${TIMES[$P]} / 60))").  Page: $(page)"
  if ! drawn; then NEXT="draw (the juror is not drawn yet, drawing machine at step $(phase) of 2)"
  elif is false voter 4; then NEXT="vote 1 (drawn: $(voter 1))"; [ "$P" -lt 3 ] || NEXT="nothing: the vote ended without a vote"
  elif [ "$P" = 2 ]; then NEXT="vote again, to end the vote early"
  elif [ "$P" = 3 ]; then W=$((SINCE + ${TIMES[3]} - NOW)); NEXT="finish"; [ $W -le 0 ] || NEXT="finish, in $((W / 60 + 1)) minutes"
  elif is 3 tab 4; then NEXT="finish"; else NEXT="nothing, the case is over"; fi
  echo "answer so far: $(ask 1 "$CORE" "currentRuling(uint256)(uint256,bool,bool)" "$CASE") (1 = overcharged, 2 = billed right)   deposit still locked: $(cast from-wei "$(router 2)")   the person $PAYTO holds: $(holds "$PAYTO") test ETH"
  echo "Next: $NEXT" ;;
*) sed -n 2,15p "$0"; exit 2 ;;
esac
}
main "$@"; exit
