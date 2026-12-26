#!/bin/bash
# kleros-real.sh: runs kleros-testnet.sh against the PUBLIC Kleros test network (Arbitrum Sepolia, free play money only)
# with the project's two test accounts: "asker" (sets everything up, pays the jury fee) and "juror" (votes).
#
# No key is stored anywhere. Both keys are worked out at run time from one seed that lives in the password vault:
#   key = sha256("blindrouter-asker:" + seed)   and   sha256("blindrouter-juror:" + seed)
# So this file must be started through the vault tool (run_with_secrets), with
#   env  SEED = the reference of that seed in the vault
#
#   kleros-real.sh addr                     the two addresses and how much test ETH each holds
#   kleros-real.sh share [amount]           the asker sends the juror a little test ETH for fees (default 0.002ether)
#   kleros-real.sh juror|open|status|draw|vote 1|finish      the same steps as kleros-testnet.sh
#   kleros-real.sh agentic <step>           the same steps for the second case, in the Agentic Commerce Court
#   kleros-real.sh --local PORT <step>      the same against a local anvil copy on 127.0.0.1:PORT (rehearsal)
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.foundry/bin:$HOME/.nvm/versions/node/v22.22.2/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"   # the vault tool starts us with a bare PATH
: "${SEED:?start this through the vault tool, with SEED set (see the top of this file)}"
key() { printf '0x%s' "$(printf '%s' "blindrouter-$1:$SEED" | /usr/bin/shasum -a 256 | cut -c1-64)"; }
AK=$(key asker); JK=$(key juror)
ASKER=$(cast wallet address --private-key "$AK"); JUROR=$(cast wallet address --private-key "$JK")
if [ "${1:-}" = agentic ]; then shift; export KLEROS_COURT=8 STAKE_PNK=19000 STATE=./kleros-agentic.state; fi   # the second case: court 8, the Agentic Commerce Court
export STAKE_PNK="${STAKE_PNK:-10000}"   # all that one faucet request gives; more stake = more chance our juror is drawn
export ASKER JUROR ASKER_OPTS="--private-key $AK" JUROR_OPTS="--private-key $JK"
if [ "${1:-}" = "--local" ]; then export RPC="http://127.0.0.1:${2:?port}"; shift 2
else export REAL=yes RPC=https://sepolia-rollup.arbitrum.io/rpc; fi
[ "$(cast chain-id -r "$RPC")" = 421614 ] || { echo "this chain is not the Kleros test network (421614), refusing"; exit 2; }
case "${1:-}" in
  addr)
    echo "asker $ASKER holds $(cast balance -e "$ASKER" -r "$RPC") test ETH"
    echo "juror $JUROR holds $(cast balance -e "$JUROR" -r "$RPC") test ETH" ;;
  share)
    cast send -r "$RPC" --private-key "$AK" "$JUROR" --value "${2:-0.002ether}" >/dev/null
    echo "juror $JUROR now holds $(cast balance -e "$JUROR" -r "$RPC") test ETH" ;;
  juror|open|status|draw|vote|finish) exec ./kleros-testnet.sh "$@" ;;
  *) sed -n 2,14p "$0"; exit 2 ;;
esac
