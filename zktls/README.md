# The shared connection and its receipt (zkTLS)

**zkTLS** is a way to show others what was sent over a secure web connection, opening only the parts you choose. Here it is a **receipt**: which server, which label, how many tokens. It does not "prove privacy". What keeps the router from reading is that the connection's key is **split in two halves**, and the router holds only one.

Built with TLSNotary (https://github.com/tlsnotary/tlsn), version `0.1.0-beta.2-pre`, commit `dfd4944`. Its own README says it should not be used in production. Our program is `trip-zktls/src/main.rs`, adapted from TLSNotary's "attestation" example.

    ./run.sh        # makes real receipts, checks them, and tries to forge them. A few seconds once built

## Who does what

| Part | Program | In real life |
|---|---|---|
| Your app | `trip-zktls prove` | a program on your own device: writes the chat, reads the answer |
| The router, job 1 | `company.js … tunnel` (in the folder above) | carries the scrambled bytes to the AI company |
| The router, job 2 | `trip-zktls notary` | holds the other half of the key, signs the receipt with the router's own key |
| The AI company | a stand-in, or the real `api.deepseek.com` | an ordinary https server that changes nothing |
| Jury, auditor, anybody | `trip-zktls verify` | checks the receipt file, without a network |

## What a receipt shows

1. The connection went to the server that owns the web certificate of the named AI company, at the time shown.
2. The request held exactly this label (option `--link`; in the show it stands in the usual `user` field).
3. The server answered `200 OK`, and its answer held this `"usage"` part (option `--show-answer usage`).

Everything else is blacked out: the chat, the answer, and the value of the account key header (option `--auth-env NAME`, which reads the key from an environment variable). Sizes stay visible.

## What it does not show

- Not that nobody else read the chat. The AI company did, and it may keep it.
- Not that the AI company counted its tokens correctly.
- Nothing, if the app and the notary work together: then the whole key is in one hand and they can make a false receipt. For BlindRouter that is fine: they would have to pay the false bill themselves, because the person's money is held first.
- We read in the source of TLSNotary that the notary never gets the whole key. Nobody audited it.

## Measured on this laptop

About 0.3 s for a chat with a stand-in AI company. About 1 s for a real chat with DeepSeek. Receipts are 3 to 7 kB. Only TLS 1.2 was tried.

`real-try.sh` makes one real chat with DeepSeek without the show. It costs a small fraction of a cent. The account key comes from the password vault as an environment variable and is never printed.

## Build from nothing

    curl -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path --profile minimal
    git clone https://github.com/tlsnotary/tlsn.git tlsn-src && git -C tlsn-src checkout dfd4944427809a046c3f0a0d0faaf45427f42ae7
    ./run.sh        # builds first (about 5 minutes), then runs

Needs Node 22, `openssl`, `python3` and `nc`. `out/real-roots.pem` holds the public root certificate for DeepSeek.
