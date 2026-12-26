#!/bin/bash
# kleros-testnet.sh: ONE real Kleros case for Trip on the Kleros TEST network (Arbitrum Sepolia; free play money only).
# Read KLEROS.md first. It needs a test wallet that only the owner may create. It never touches a main network.
#
#   ./kleros-testnet.sh open                puts Trip and its court on the chain, locks a deposit, seals one chat, proves its
#                                           tripwire, writes down the first answer, appeals: a real Kleros case. Prints its page.
#   ./kleros-testnet.sh juror               once: the juror account takes free test PNK (juror tokens) and stakes them in court 6
#   ./kleros-testnet.sh status              where the case stands
#   ./kleros-testnet.sh draw                helps the court draw the juror, if Kleros' own helper has not done it
#   ./kleros-testnet.sh vote 1              after 5 minutes: the juror votes (1 = broke its promise, 2 = kept it)
#   ./kleros-testnet.sh finish              12 hours after the vote: the court carries out its ruling, and the deposit moves
#
# Who signs (never written to a file by this script): two sets of `cast` wallet options, given when you run it.
#   ASKER_OPTS  the account that sets everything up and pays the jury fee   e.g. "--account trip-asker"
#   JUROR_OPTS  the account that judges                                     e.g. "--account trip-juror"
# Where: RPC=http://127.0.0.1:PORT (a local `anvil` copy, for rehearsal) or, only with REAL=yes, the public test network.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.foundry/bin:$PATH"
R="${RPC:-}"; STATE="${STATE:-./kleros-testnet.state}"
CORE=0xE8442307d36e9bf6aB27F1A009F95CE8E11C3479      # the Kleros court program
REG=0xe763d31Cb096B4bc7294012B78FC7F148324ebcb       # where question texts are stored
EVID=0xA88A9a25cE7f1d8b3941dA3b322Ba91D009E1397      # where evidence is posted
SM=0xbAA5068F0bD1417046250A3eDe2B1F27e31383BD        # draws jurors
PNK=0x34B944D42cAcfC8266955D07A80181D2054aa225       # juror token (test)
FAUCET=0x9f6ffc13B685A68ae359fCA128dfE776458Df464    # gives 10,000 test PNK once per address
DK=0x0c38f115D001d3b5bBec5e8D44f78C7B61A27D94        # takes the votes
COURT="${KLEROS_COURT:-6}"; BOND="${BOND:-0.001ether}"; STAKE="${STAKE_PNK:-5000}"
case "$R" in
  http://127.0.0.1:*) cast rpc web3_clientVersion -r "$R" | grep -qi anvil || { echo "not a local anvil chain, refusing"; exit 2; } ;;
  https://sepolia-rollup.arbitrum.io/rpc) [ "${REAL:-}" = yes ] || { echo "this is the real test network: add REAL=yes if the owner asked for it"; exit 2; } ;;
  *) echo "set RPC to a local anvil copy (http://127.0.0.1:PORT) or, with REAL=yes, to https://sepolia-rollup.arbitrum.io/rpc"; exit 2 ;;
esac
[ "$(cast chain-id -r "$R")" = 421614 ] || { echo "this chain is not the Kleros test network (421614), refusing"; exit 2; }
asker() { cast send -r "$R" --json ${ASKER_OPTS:?set ASKER_OPTS} "$@"; }
juror() { cast send -r "$R" --json ${JUROR_OPTS:?set JUROR_OPTS} "$@"; }
made() { jq -r .contractAddress; }
code() { jq -r .bytecode "chain/$1.json"; }
[ -f "$STATE" ] && . "$STATE"
need_case() { [ -n "${CASE:-}" ] || { echo "no case yet: run ./kleros-testnet.sh open"; exit 2; }; }
period() { cast call "$CORE" "disputes(uint256)(uint96,address,uint8,bool,uint256)" "$CASE" -r "$R" | sed -n 3p; }   # 0 evidence 1 commit 2 vote 3 appeal 4 execution

case "${1:-}" in
open)
  [ -z "${CASE:-}" ] || { echo "a case is already open (number $CASE, see $STATE). Remove that file to open another."; exit 2; }
  ME="${ASKER:?set ASKER to the address of the asker account}"
  PAYTO="${PAYTO:-$(cast wallet new --json | jq -r '.[0].address')}"     # a fresh empty address (its key is thrown away): the payout is easy to see
  EXTRA=$(cast abi-encode "f(uint256,uint256,uint256)" "$COURT" 1 1)
  D=$(node kleros-proof.mjs "$PAYTO")
  V=$(asker --create "$(code Verifier)" | made);                                                     echo "1. proof checker   $V"
  TC=$(asker --create "$(code TripCourt)$(cast abi-encode "c(address,address,address,uint64)" $CORE $REG "$ME" 3600 | cut -c3-)" | made); echo "2. Trip's court    $TC"
  # The asker account also plays the courier and the watcher here (4th argument); 604800 = one week of exit delay.
  T=$(asker --create "$(code Trip)$(cast abi-encode "c(address,address,address,address,uint64)" "$V" "$ME" "$TC" "$ME" 604800 | cut -c3-)" | made);                 echo "3. Trip            $T"
  printf 'V=%s\nTC=%s\nT=%s\nPAYTO=%s\n' "$V" "$TC" "$T" "$PAYTO" > "$STATE"
  asker "$TC" "bind(address)" "$T" >/dev/null
  asker "$T" "pledge(uint8,bytes32,uint64)" 1 "$(cast keccak "$(echo "$D" | jq -r .promise)")" 0 --value "$BOND" >/dev/null;                     echo "4. the pretend company Alder locked $BOND behind its promise"
  asker "$T" "seal(uint256,uint8,bytes32)" "$(echo "$D" | jq -r .fingerprint)" 1 "$(echo "$D" | jq -r .lock)" >/dev/null
  asker "$T" "answered(uint256,bytes32)" "$(echo "$D" | jq -r .fingerprint)" 0x0000000000000000000000000000000000000000000000000000000000000000 >/dev/null
  sleep 3                                                    # the tripwire must be opened after the answer, by the chain's own clock
  asker "$T" "hit(uint256,string)" "$(echo "$D" | jq -r .tripwire)" "AlderCrawler/1.0" >/dev/null
  asker "$T" "claim(uint256,uint256,address,uint256[2],uint256[2][2],uint256[2])" "$(echo "$D" | jq -r .fingerprint)" "$(echo "$D" | jq -r .tripwire)" "$PAYTO" "$(echo "$D" | jq -r .a)" "$(echo "$D" | jq -r .b)" "$(echo "$D" | jq -r .c)" >/dev/null
  echo "5. one chat sealed and answered, its tripwire reported as opened, and the contract checked the proof (payout address $PAYTO)"
  asker "$T" "openCase(uint8)" 1 >/dev/null
  asker "$TC" "roomRules(uint8,uint8)" 1 1 >/dev/null;                                                echo "6. first answer written down: broke its promise (no money moved)"
  FEE=$(cast call "$CORE" "arbitrationCost(bytes)(uint256)" "$EXTRA" -r "$R" | awk '{print $1}')
  OUT=$(asker "$TC" "appeal(uint8,bytes,string)" 1 "$EXTRA" "$(echo "$D" | jq -r .template)" --value "$FEE")
  REQ=$(echo "$OUT" | jq -c '[.logs[] | select(.topics[0]=="0x8bd32f430ff060e6bd204709b3790c9807987263d3230c580dc80b5f89e27186")][0]')
  CASE=$(cast to-dec "$(echo "$REQ" | jq -r '.topics[2]')"); GROUP=$(echo "$REQ" | jq -r '.data' | cut -c1-66)
  echo "CASE=$CASE" >> "$STATE"
  asker "$EVID" "submitEvidence(uint256,string)" "$GROUP" "$(echo "$D" | jq -r .evidence)" >/dev/null
  echo "7. appealed: Kleros case $CASE is open (jury fee $FEE wei).  Page: https://v2-testnet.kleros.builders/#/cases/$CASE"
  echo "Next: ./kleros-testnet.sh status, then after 5 minutes ./kleros-testnet.sh vote 1" ;;
juror)
  JU="${JUROR:?set JUROR to the address of the juror account}"
  [ "$(cast call "$PNK" "balanceOf(address)(uint256)" "$JU" -r "$R" | awk '{print $1}')" != 0 ] || juror "$FAUCET" "request()" >/dev/null
  juror "$PNK" "approve(address,uint256)" "$CORE" "${STAKE}000000000000000000" >/dev/null
  juror "$CORE" "setStake(uint96,uint256)" "$COURT" "${STAKE}000000000000000000" >/dev/null
  echo "juror $JU staked $STAKE test PNK in court $COURT: $(cast call "$SM" "getJurorBalance(address,uint96)(uint256,uint256,uint256,uint256)" "$JU" "$COURT" -r "$R" | sed -n 3p)" ;;
status)
  need_case
  P=$(period); NAMES=(evidence commit vote appeal execution)
  echo "Kleros case $CASE: stage ${NAMES[$P]}.  Page: https://v2-testnet.kleros.builders/#/cases/$CASE"
  echo "court's ruling so far: $(cast call "$CORE" "currentRuling(uint256)(uint256,bool,bool)" "$CASE" -r "$R" | head -1)   deposit still in Trip: $(cast call "$T" "providers(uint8)(address,uint256,bytes32,uint8,uint32,uint32,uint64,uint64,uint64,uint256,uint256,uint256)" 1 -r "$R" | sed -n 2p) wei   payout address holds: $(cast balance "$PAYTO" -r "$R") wei" ;;
draw)
  need_case
  asker "$SM" "passPhase()" >/dev/null 2>&1 && echo "moved the juror-drawing machine one step (now step $(cast call "$SM" "phase()(uint8)" -r "$R"); 2 = drawing)" || echo "the drawing machine is not ready to move (step $(cast call "$SM" "phase()(uint8)" -r "$R"); it waits up to 30 minutes between steps)"
  asker "$CORE" "draw(uint256,uint256)" "$CASE" 10 >/dev/null 2>&1 && echo "asked the court to draw the juror for case $CASE" || echo "no draw now: try again in a few minutes" ;;
vote)
  need_case; ANSWER="${2:?answer 1 or 2}"
  [ "$(period)" -lt 3 ] || { echo "the vote is over already: ./kleros-testnet.sh status"; exit 1; }
  [ "$(period)" != 0 ] || asker "$CORE" "passPeriod(uint256)" "$CASE" >/dev/null 2>&1 || { echo "the 5 minutes of evidence time are not over, or no juror is drawn yet (./kleros-testnet.sh draw)"; exit 1; }
  juror "$DK" "castVote(uint256,uint256[],uint256,uint256,string)" "$CASE" "[0]" "$ANSWER" 0 "Read the promise, the two facts and what the company says." >/dev/null
  asker "$CORE" "passPeriod(uint256)" "$CASE" >/dev/null
  echo "the juror voted for answer $ANSWER. Now the appeal time runs (12 hours in court 6). Then: ./kleros-testnet.sh finish" ;;
finish)
  need_case
  [ "$(period)" -ge 3 ] || { echo "the juror has not voted yet: ./kleros-testnet.sh vote 1"; exit 1; }
  [ "$(period)" = 4 ] || asker "$CORE" "passPeriod(uint256)" "$CASE" >/dev/null 2>&1 || { echo "the appeal time (12 hours after the vote in court 6) is not over yet"; exit 1; }
  TX=$(asker "$CORE" "executeRuling(uint256)" "$CASE" | jq -r .transactionHash)
  echo "the Kleros court carried out its ruling in transaction $TX"
  asker "$T" "pay(uint8,uint256,uint256)" 1 0 10 >/dev/null 2>&1 || true      # after a "broke" ruling anyone may hand out the shares; refused (and harmless) otherwise
  echo "deposit left in Trip: $(cast call "$T" "providers(uint8)(address,uint256,bytes32,uint8,uint32,uint32,uint64,uint64,uint64,uint256,uint256,uint256)" 1 -r "$R" | sed -n 2p) wei   payout address $PAYTO holds: $(cast balance "$PAYTO" -r "$R") wei" ;;
*) sed -n 2,12p "$0"; exit 2 ;;
esac
