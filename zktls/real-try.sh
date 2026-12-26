#!/bin/bash
# One real chat to DeepSeek through the shared connection. The key comes in as the variable DEEPSEEK_KEY and is never printed.
mkdir -p "/Users/so/.t3/scratch/2026-12-24-https-luma-com-oidh4wlb-think-cf9d2a98/fleet/TRIP/zktls/out/real" && cd "/Users/so/.t3/scratch/2026-12-24-https-luma-com-oidh4wlb-think-cf9d2a98/fleet/TRIP/zktls/out/real" || exit 1
BIN="/Users/so/.t3/scratch/2026-12-24-https-luma-com-oidh4wlb-think-cf9d2a98/fleet/TRIP/zktls/tlsn-src/target/release/trip-zktls"; CA="/Users/so/.t3/scratch/2026-12-24-https-luma-com-oidh4wlb-think-cf9d2a98/fleet/TRIP/zktls/out/real-roots.pem"
rm -f n.pub x.proof x.json
"$BIN" notary --listen 127.0.0.1:41391 --ca "$CA" --pubkey-out n.pub >/dev/null 2>&1 &
NP=$!
for i in $(seq 1 60); do [ -s n.pub ] && break; sleep 0.05; done
# a plain TCP pipe, like the router's tunnel in the show
/Users/so/.nvm/versions/node/v22.22.2/bin/node -e "require('net').createServer(c=>{const u=require('net').connect(443,'api.deepseek.com');c.pipe(u);u.pipe(c);c.on('error',()=>u.destroy());u.on('error',()=>c.destroy());}).listen(41392,'127.0.0.1')" &
TP=$!
sleep 0.4
printf '%s' '{"model":"deepseek-chat","max_tokens":60,"user":"trip-realtest1","messages":[{"role":"system","content":"Answer in at most two short sentences."},{"role":"user","content":"Is it rude to ask a colleague how much they earn?"}]}' > body.json
t0=$(python3 -c 'import time;print(time.time())')
"$BIN" prove --notary 127.0.0.1:41391 --server 127.0.0.1:41392 --host api.deepseek.com --path /chat/completions --ca "$CA" --body body.json --link trip-realtest1 --out x.proof --answer-out x.json --show-answer usage --auth-env DEEPSEEK_KEY 2>&1 | tail -3
t1=$(python3 -c 'import time;print(time.time())')
echo "seconds: $(python3 -c "print(round($t1-$t0,2))")"
echo "--- verify:"; "$BIN" verify --proof x.proof --ca "$CA" --notary-key "$(cat n.pub)" --host api.deepseek.com --link trip-realtest1 2>&1 | tail -14
echo "--- answer:"; python3 -c "import json;d=json.load(open('x.json'));print(d['choices'][0]['message']['content']);print(d['usage']['total_tokens'],'tokens')" 2>&1
echo "--- key in proof file? $(if [ -n "$DEEPSEEK_KEY" ] && grep -a -c -F "$DEEPSEEK_KEY" x.proof >/dev/null 2>&1; then echo YES-LEAK; else echo no; fi)   proof bytes: $(wc -c < x.proof | tr -d ' ')"
kill $NP $TP 2>/dev/null; rm -f body.json
