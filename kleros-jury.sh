#!/bin/bash
# kleros-jury.sh: the REAL jury route for one Trip appeal, on the LOCAL copy of the test network only.
# Used by:  node kleros-play.mjs     (by hand: only while WATCH=1 node kleros-play.mjs runs, its chain is on port 41181)
#   kleros-jury.sh <case number> <answer 1 or 2>
# A juror stakes PNK (Kleros' juror token), the real court program draws it at random, it votes for the answer,
# the local clock is moved past the appeal time, and the court's own ruling is carried out: the Kleros court program
# calls Trip's court contract (chain/src/TripCourt.sol), which makes the main contract (chain/src/Meter.sol) pay the deposit out or leave it.
# The steps and the local-only shortcuts (each marked LOCAL) are copied from ../BRAKE/kleros-jury.sh and ../B05/real-jury.sh, which explain them.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.foundry/bin:$PATH"
R="${KLEROS_RPC:-http://127.0.0.1:41181}"
ID="${1:?case number}"; ANSWER="${2:?answer 1 or 2}"
CORE=0xE8442307d36e9bf6aB27F1A009F95CE8E11C3479      # the court
SM=0xbAA5068F0bD1417046250A3eDe2B1F27e31383BD        # sortition module: draws jurors
RNG=0xAd5cCc93429e3A977c273cEeD106Ef16A69EAf79       # random number source (Chainlink)
PNK=0x34B944D42cAcfC8266955D07A80181D2054aa225       # juror token
DK=0x0c38f115D001d3b5bBec5e8D44f78C7B61A27D94        # classic voting rules ("dispute kit 1")
COURT="${KLEROS_COURT:-6}"                             # court 6: evidence time 5 min, open votes
case "$R" in http://127.0.0.1:*) ;; *) echo "only a chain on 127.0.0.1 is allowed, refusing"; exit 2;; esac
cast rpc web3_clientVersion -r $R | grep -qi anvil || { echo "not a local anvil chain, refusing"; exit 2; }
case "$ANSWER" in 1|2) ;; *) echo "the answer must be 1 or 2"; exit 2;; esac

ACCTS=($(cast rpc eth_accounts -r $R | tr -d '[]" ' | tr ',' ' '))
ASKER=${ACCTS[8]}; JUROR=${ACCTS[9]}                 # 8 = presses the buttons anyone may press, 9 = our juror (0 to 5 are Trip's own accounts)
tx() { cast send --unlocked -r $R --json "$@"; }                    # send from an unlocked local test account
as() { local who=$1; shift                                           # LOCAL: act as any address
  cast rpc anvil_impersonateAccount "$who" -r $R >/dev/null
  cast rpc anvil_setBalance "$who" 0x8AC7230489E80000 -r $R >/dev/null
  tx --from "$who" "$@" >/dev/null
  cast rpc anvil_stopImpersonatingAccount "$who" -r $R >/dev/null; }
warp() { cast rpc evm_increaseTime "$1" -r $R >/dev/null; cast rpc evm_mine -r $R >/dev/null; }   # LOCAL: move the clock
phase() { cast call "$SM" "phase()(uint8)" -r $R; }                 # 0 = staking, 1 = waiting for a random number, 2 = drawing
pass_phase() {                                                      # move the juror-drawing machine one step
  warp 1801                                                         # LOCAL: the 30 min it must wait between steps
  if [ "$(phase)" = 1 ]; then                                       # LOCAL: we deliver the random number instead of Chainlink
    local req coord
    req=$(cast call "$RNG" "lastRequestId()(uint256)" -r $R | awk '{print $1}')
    coord=$(cast call "$RNG" "s_vrfCoordinator()(address)" -r $R)
    as "$coord" "$RNG" "rawFulfillRandomWords(uint256,uint256[])" "$req" "[$(cast keccak "trip-$req" | cast to-dec)]"
  fi
  tx --from "$ASKER" "$SM" "passPhase()" >/dev/null; }
until_phase() { local n=0; while [ "$(phase)" != "$1" ] && [ $n -lt 4 ]; do pass_phase; n=$((n+1)); done; [ "$(phase)" = "$1" ]; }

# LOCAL: the local copy lacks Arbitrum's built-in helper contract "ArbSys" (address 0x64); a 9-byte stand-in returns the block number.
cast rpc anvil_setCode 0x0000000000000000000000000000000000000064 0x4360005260206000f3 -r $R >/dev/null
until_phase 0                                                       # stakes only count at once in the "staking" step

AMOUNT="${STAKE_PNK:-5000}000000000000000000"
cast rpc anvil_dealERC20 "$JUROR" "$PNK" "$(cast to-hex $AMOUNT)" -r $R >/dev/null     # LOCAL: free test PNK for the juror
tx --from "$JUROR" "$PNK" "approve(address,uint256)" "$CORE" "$AMOUNT" >/dev/null
tx --from "$JUROR" "$CORE" "setStake(uint96,uint256)" "$COURT" "$AMOUNT" >/dev/null
echo "a. juror $JUROR staked ${STAKE_PNK:-5000} test PNK in court $COURT"

until_phase 2                                                       # staking -> random number -> drawing
DRAWN=$(tx --from "$ASKER" "$CORE" "draw(uint256,uint256)" "$ID" 10 | jq -r '.logs[] | select(.topics[0]=="'$(cast keccak "Draw(address,uint256,uint256,uint256)")'") | .topics[1]' | head -1)
VOTER="0x${DRAWN:26}"
echo "b. the court drew a juror at random for case $ID: $VOTER"
if [ "$(echo "$VOTER" | tr 'A-F' 'a-f')" = "$(echo "$JUROR" | tr 'A-F' 'a-f')" ]; then OURS=1; else OURS=0; echo "   (a stranger. LOCAL shortcut: we act as that address)"; fi
vote_as() { if [ "$OURS" = 1 ]; then tx --from "$JUROR" "$@" >/dev/null; else as "$VOTER" "$@"; fi; }

TIMES=($(cast call "$CORE" "getTimesPerPeriod(uint96)(uint256[4])" "$COURT" -r $R | sed -E 's/ \[[^]]*\]//g' | tr -d '[],'))   # seconds: evidence commit vote appeal
HIDDEN=$(cast call "$CORE" "courts(uint256)(uint96,bool,uint256,uint256,uint256,uint256,bool)" "$COURT" -r $R | sed -n 2p)   # true = secret votes
warp $((TIMES[0] + 1))                                              # LOCAL: the evidence time passes
tx --from "$ASKER" "$CORE" "passPeriod(uint256)" "$ID" >/dev/null   # evidence -> commit (secret votes) or vote
SALT=777; REASON="Read the promise, the bills, what the receipts show and what the router says."
if [ "$HIDDEN" = true ]; then
  SEAL=$(cast call "$DK" "hashVote(uint256,uint256,string)(bytes32)" "$ANSWER" "$SALT" "$REASON" -r $R)
  vote_as "$DK" "castCommit(uint256,uint256[],bytes32)" "$ID" "[0]" "$SEAL"
  tx --from "$ASKER" "$CORE" "passPeriod(uint256)" "$ID" >/dev/null # commit -> vote
fi
vote_as "$DK" "castVote(uint256,uint256[],uint256,uint256,string)" "$ID" "[0]" "$ANSWER" "$SALT" "$REASON"
tx --from "$ASKER" "$CORE" "passPeriod(uint256)" "$ID" >/dev/null   # vote -> appeal (allowed early: every juror has voted)
echo "c. the juror voted for answer $ANSWER; the court's current ruling: $(cast call "$CORE" "currentRuling(uint256)(uint256,bool,bool)" "$ID" -r $R | head -1)"

warp $((TIMES[3] + 1))                                              # LOCAL: the appeal time (${TIMES[3]} seconds on the test network)
tx --from "$ASKER" "$CORE" "passPeriod(uint256)" "$ID" >/dev/null   # appeal -> execution
tx --from "$ASKER" "$CORE" "executeRuling(uint256)" "$ID" >/dev/null   # anyone may press it: Kleros tells Trip's court contract
echo "d. appeal time over (${TIMES[3]} seconds on the test network; here the local clock was moved), ruling carried out by the court itself"
