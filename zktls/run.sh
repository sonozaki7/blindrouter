#!/bin/bash
# zkTLS receipts: make one real TLSNotary proof and check it. About 10 seconds once built.
#   ./run.sh          make a proof, check it, try 5 ways to cheat, then the same with the bill ("usage") shown
# Everything runs on this laptop (127.0.0.1, ports 41250 and 41251). Nothing leaves it.
set -u
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
BIN=tlsn-src/target/release/trip-zktls
HOST=cedar-ai.test          # the pretend AI company's name (".test" can never be a real site)
CPORT=41250; NPORT=41251
for p in $CPORT $NPORT; do nc -z 127.0.0.1 $p 2>/dev/null && { echo "port $p is taken: stop what uses it first"; exit 2; }; done
OUT=out

if [ ! -x "$BIN" ] || [ trip-zktls/src/main.rs -nt "$BIN" ]; then
  command -v cargo >/dev/null || { echo "Rust is missing. See zktls/README.md, 'Build from nothing'."; exit 2; }
  [ -d tlsn-src ] || { echo "tlsn-src is missing. See zktls/README.md, 'Build from nothing'."; exit 2; }
  echo "building (first time: about 5 minutes)..."
  (cd trip-zktls && CARGO_TARGET_DIR=../tlsn-src/target nice cargo build --release --locked 2>&1 | tail -2) || exit 2
fi

mkdir -p "$OUT"; find "$OUT" -mindepth 1 ! -name real-roots.pem -delete   # keep the public roots for the real server
PIDS=""
cleanup() { for p in $PIDS; do kill "$p" 2>/dev/null; wait "$p" 2>/dev/null; done; rm -f "$OUT"/*.key; }
trap cleanup EXIT
waitport() { for _ in $(seq 50); do nc -z 127.0.0.1 "$1" 2>/dev/null && return 0; sleep 0.1; done; echo "port $1 did not open"; exit 2; }

# 1. A throw-away certificate authority and a certificate for the pretend company (deleted keys at the end).
openssl req -x509 -newkey rsa:2048 -nodes -keyout $OUT/ca.key -out $OUT/ca.crt -days 2 -subj "/CN=BlindRouter demo root" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout $OUT/company.key -out $OUT/company.csr -subj "/CN=$HOST" 2>/dev/null
printf "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nsubjectAltName=DNS:$HOST\n" > $OUT/ext.cnf
openssl x509 -req -in $OUT/company.csr -CA $OUT/ca.crt -CAkey $OUT/ca.key -CAcreateserial -out $OUT/company.crt -days 2 -sha256 -extfile $OUT/ext.cnf 2>/dev/null
openssl x509 -in $OUT/ca.crt -outform der -out $OUT/ca.der

# 2. The chat, with a random label (as in server.js, where it stands in the "user" field).
TOKEN=$(node -e "console.log((BigInt('0x'+require('crypto').randomBytes(8).toString('hex'))>>2n).toString(36))")
LINK="trip-$TOKEN"
CHAT="My landlord wants to evict me because of my illness. What are my rights?"
printf '{"model":"cedar-1","user":"%s","messages":[{"role":"user","content":"%s"}]}' "$LINK" "$CHAT" > $OUT/body.json

# 3. Start the pretend company and the notary.
export TEST_ACCOUNT_KEY="sk-test-$(openssl rand -hex 16)"   # a made-up account key, only for this run
node company.js $CPORT $OUT/company.key $OUT/company.crt $OUT/company-kept.json > $OUT/company.log 2>&1 & PIDS="$PIDS $!"
$BIN notary --listen 127.0.0.1:$NPORT --ca $OUT/ca.der --pubkey-out $OUT/notary.pub > $OUT/notary.log 2>&1 & PIDS="$PIDS $!"
waitport $CPORT
for _ in $(seq 50); do [ -s $OUT/notary.pub ] && break; sleep 0.1; done   # ready when its public key is written

# 4. The app sends the chat and makes the proof file.
$BIN prove --notary 127.0.0.1:$NPORT --server 127.0.0.1:$CPORT --host $HOST --ca $OUT/ca.der \
     --body $OUT/body.json --link "$LINK" --out $OUT/trip.proof || { echo "FAIL  the proof was not made"; cat $OUT/notary.log; exit 1; }
sleep 0.3; cat $OUT/notary.log | tail -1
# The same chat again, now with the "usage" part of the answer opened too (so a bill can be checked without reading the chat).
$BIN prove --notary 127.0.0.1:$NPORT --server 127.0.0.1:$CPORT --host $HOST --ca $OUT/ca.der --body $OUT/body.json --link "$LINK" \
     --out $OUT/usage.proof --answer-out $OUT/answer.json --show-answer usage || { echo "FAIL  the proof with the usage was not made"; cat $OUT/notary.log; exit 1; }
# And once more, asking for a part the answer does not have.
$BIN prove --notary 127.0.0.1:$NPORT --server 127.0.0.1:$CPORT --host $HOST --ca $OUT/ca.der --body $OUT/body.json --link "$LINK" \
     --out $OUT/nokey.proof --show-answer nothere 2> $OUT/nokey.txt || { echo "FAIL  prove stopped because the answer lacks the asked part"; cat $OUT/nokey.txt; exit 1; }
KEY=$(cat $OUT/notary.pub)
# More ways to send and to answer. P makes a proof: P <name> <path> [more arguments]
P() { local n=$1 p=$2; shift 2; $BIN prove --notary 127.0.0.1:$NPORT --server 127.0.0.1:$CPORT --host $HOST --ca $OUT/ca.crt --body $OUT/body.json --link "$LINK" \
        --out $OUT/$n.proof --answer-out $OUT/$n.json --path "$p" --show-answer usage "$@" > $OUT/$n.txt 2>&1; }
P key     /chat/completions --auth-env TEST_ACCOUNT_KEY;                              KEY_MADE=$?
P nokey2  /chat/completions --auth-env NOT_SET_ANYWHERE;                              UNSET_MADE=$?
P moved   /v1/chat --test-hide-header host;                                           MOVED_MADE=$?
P chunked /chunked; CHUNKED_MADE=$?
P split   /split;   SPLIT_MADE=$?
P blank   /blank;   BLANK_MADE=$?
rm -f $OUT/body.json                      # from here on, only the proof file and public things are used

# 5. Checks.
N=0; BAD=0
ok()   { N=$((N+1)); echo "PASS  $1"; }
bad()  { N=$((N+1)); BAD=$((BAD+1)); echo "FAIL  $1"; }
V() { $BIN verify --proof "$1" --ca $OUT/ca.der --notary-key "$2" --host "$3" --link "$4"; }

if V $OUT/trip.proof "$KEY" $HOST "$LINK" > $OUT/verify.txt 2>&1; then ok "the proof holds: a chat with this label was sent to $HOST over TLS"; else bad "the true proof was refused"; fi
sed 's/^/      /' $OUT/verify.txt

grep -q "$TOKEN" $OUT/company-kept.json 2>/dev/null && ok "the company really received (and kept) the chat with the label" || bad "the company did not get the label"
if grep -qa "landlord" $OUT/trip.proof || grep -qa "illness" $OUT/trip.proof || grep -qa "private advice" $OUT/trip.proof; then bad "the proof file holds chat text"; else ok "the proof file holds no word of the chat or of the answer"; fi

# 5 ways to cheat
OTHER="trip-$(openssl rand -hex 6)"
V $OUT/trip.proof "$KEY" $HOST "$OTHER" >/dev/null 2>&1 && bad "accepted for another label" || ok "refused: claiming another label was sent"
V $OUT/trip.proof "$KEY" other-ai.test "$LINK" >/dev/null 2>&1 && bad "accepted for another server" || ok "refused: claiming it went to another company"
V $OUT/trip.proof "02$(openssl rand -hex 32)" $HOST "$LINK" >/dev/null 2>&1 && bad "accepted with an unknown notary" || ok "refused: a notary the jury does not trust"
# change one letter of the label inside the proof file
python3 - "$OUT/trip.proof" "$OUT/forged-label.proof" "$TOKEN" <<'PY'
import sys
b = bytearray(open(sys.argv[1],'rb').read()); t = sys.argv[3].encode(); i = b.find(t)
assert i >= 0, "label not found in proof file"
b[i] = ord('0') if b[i] != ord('0') else ord('1'); open(sys.argv[2],'wb').write(b)
PY
FORGED=$(python3 -c "import sys;t=sys.argv[1];print(('0' if t[0]!='0' else '1')+t[1:])" "$TOKEN")
V $OUT/forged-label.proof "$KEY" $HOST "trip-$FORGED" >/dev/null 2>&1 && bad "accepted a forged label" || ok "refused: one letter of the label changed inside the proof file"
# cut the proof file short
head -c $(( $(wc -c < $OUT/trip.proof) - 40 )) $OUT/trip.proof > $OUT/cut.proof
V $OUT/cut.proof "$KEY" $HOST "$LINK" >/dev/null 2>&1 && bad "accepted a cut file" || ok "refused: a damaged proof file"

# The option --show-answer usage
grep -q "^  answer:" $OUT/verify.txt && bad "the plain proof shows part of the answer" || ok "a proof made without --show-answer has no answer line"
SENT=$(node -e 'console.log("  answer:  \"usage\":" + JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1])).usage))' $OUT/answer.json)   # from the real answer
if V $OUT/usage.proof "$KEY" $HOST "$LINK" > $OUT/verify-usage.txt 2>&1 && [ "$(grep '^  answer:' $OUT/verify-usage.txt)" = "$SENT" ]; then ok "the proof with the usage holds and shows it exactly as the server sent it"; else bad "the usage is missing or wrong"; fi
sed 's/^/      /' $OUT/verify-usage.txt
if grep -qaE "landlord|illness|private advice|keep nothing" $OUT/usage.proof; then bad "the proof with the usage holds chat text"; else ok "the proof with the usage holds no word of the chat or of the answer text"; fi
V $OUT/usage.proof "$KEY" other-ai.test "$LINK" >/dev/null 2>&1 && bad "usage proof accepted for another server" || ok "refused: the usage proof for another company"
V $OUT/usage.proof "$KEY" $HOST "$OTHER" >/dev/null 2>&1 && bad "usage proof accepted for another label" || ok "refused: the usage proof with another label"
# change the first digit of the bill inside the proof file
python3 - "$OUT/usage.proof" "$OUT/forged-usage.proof" <<'PY'
import sys
b = bytearray(open(sys.argv[1],'rb').read()); t = b'"total_tokens":'; i = b.find(t) + len(t)
assert b.count(t) == 1, "the usage is not in the proof file exactly once"
b[i] = ord('9') if b[i] != ord('9') else ord('8'); open(sys.argv[2],'wb').write(b)
PY
if [ ! -s $OUT/forged-usage.proof ]; then bad "could not make the forged bill to test with"
elif V $OUT/forged-usage.proof "$KEY" $HOST "$LINK" >/dev/null 2>&1; then bad "accepted a forged bill"; else ok "refused: one digit of the bill changed inside the proof file"; fi
if V $OUT/nokey.proof "$KEY" $HOST "$LINK" > $OUT/verify-nokey.txt 2>&1 && ! grep -q "^  answer:" $OUT/verify-nokey.txt && grep -q '"nothere"' $OUT/nokey.txt; then ok "asking for a part the answer does not have still makes a good proof, nothing extra open"; else bad "a missing part was handled wrongly"; fi

# Another path, and an account key that must stay hidden
VP() { V $OUT/$1.proof "$KEY" $HOST "$LINK" > $OUT/verify-$1.txt 2>&1; }      # check one of the proofs made with P
USAGE() { node -e 'console.log("  answer:  \"usage\":" + JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1])).usage))' $OUT/$1.json; }
[ $KEY_MADE = 0 ] && VP key && grep -q "POST /chat/completions HTTP/1.1" $OUT/verify-key.txt && ok "--path: the proof shows the request went to /chat/completions" || bad "--path did not work"
[ $KEY_MADE = 0 ] && [ "$(grep -c '^  secret:  1 header value hidden (authorization)$' $OUT/verify-key.txt)" = 1 ] && ok "--auth-env: the company accepted the account key, and the proof says one header value is hidden" || bad "--auth-env did not work"
if [ -s $OUT/key.proof ] && ! grep -rqaF -e "$TEST_ACCOUNT_KEY" -e "${TEST_ACCOUNT_KEY#sk-test-}" $OUT; then ok "the account key is in no file at all: not in the proof, not in any output"; else bad "the account key leaked into a file"; fi
grep -q "^  secret:" $OUT/verify.txt $OUT/verify-usage.txt && bad "a secret line without a secret" || ok "a proof without an account key has no secret line"
[ $UNSET_MADE != 0 ] && [ ! -e $OUT/nokey2.proof ] && grep -q NOT_SET_ANYWHERE $OUT/nokey2.txt && ok "refused to start: the account key variable is not set" || bad "went on without an account key"
[ $MOVED_MADE = 0 ] && ! VP moved && grep -q "headers is shut" $OUT/verify-moved.txt && ok "refused: a truly signed proof where the hidden part is the host header, not the account key" || bad "a proof with the host hidden was not refused for that reason"

# Other shapes of the answer
[ $CHUNKED_MADE = 0 ] && VP chunked && [ "$(grep '^  answer:' $OUT/verify-chunked.txt)" = "$(USAGE chunked)" ] && ok "an answer in pieces (chunked): the usage is shown, the saved answer is clean JSON" || bad "chunked answer"
[ $SPLIT_MADE = 0 ] && VP split && ! grep -q "^  answer:" $OUT/verify-split.txt && grep -q "split over two pieces" $OUT/split.txt && ok "usage cut in two pieces: nothing extra is opened, and the app says so" || bad "split usage"
[ $BLANK_MADE = 0 ] && VP blank && [ "$(grep '^  answer:' $OUT/verify-blank.txt)" = "$(USAGE blank)" ] && ok "blank lines before the answer: the usage is shown" || bad "answer with blank lines"

echo
if [ $BAD -eq 0 ]; then echo "ALL $N CHECKS PASSED   (proof file: zktls/$OUT/trip.proof, $(wc -c < $OUT/trip.proof | tr -d ' ') bytes)"; else echo "$BAD OF $N CHECKS FAILED"; exit 1; fi
