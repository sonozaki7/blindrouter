# Trip zkTLS: delivery proofs in the show

zkTLS = a way to prove to others what was sent over an encrypted web connection, showing only the part you choose.

zkTLS is a delivery receipt. It proves what was delivered to which server, without showing the contents. It does not prove privacy. It does not prove the chat was deleted. No proof can show that somebody did not keep a copy. The lock on the person's side is what keeps the chat private from the router. A router is the middle service a person hands a chat to. Real-life example: OpenRouter.

Every chat in the show is sent through TLSNotary (real two-party computation over TLS 1.2). Your app locks the chat first. In the demo, the show server on the laptop plays the app for every phone. A notary signs that this locked box, with this label, reached the server that owns the certificate of the router (for example `cedar-router.test`). The label is `trip-<fingerprint in base 36>`. A fingerprint is a short code computed from the sealed chat. Base 36 writes that number with digits and letters. The proof file (about 2.6 kB) shows only the headers and that label. It does not show the tripwire. About 0.3 s per chat alone. The fingerprint of the proof file goes on the chain when the router answers. The file is made public only after its tripwire went off.

The command-line option is still spelled `--link`. In the show it now carries the label, not the tripwire link.

Without the built program in this folder, or with `ZKTLS=0`, the show still runs over plain TLS with no delivery proofs.

    ./run.sh        # about 2 seconds once built: makes a proof, checks it, tries 5 ways to cheat

The stand-alone script `run.sh` did not change. It still passes 8 checks with its own example. Last run (Sat 26 Dec 2026, afternoon Thailand time): `ALL 8 CHECKS PASSED`. The proof file is `out/trip.proof`, 2561 bytes.

## What happens

Programs run on this laptop and talk over real network sockets. The standalone `run.sh` uses ports 41180 and 41181, with its own example. The show uses 41162 to 41164 for the three routers, 41165 for the notary, and 41166 to 41168 for the three AI companies. The locked box goes to the router. The AI company behind the router never talks to the notary.

| Who | What it is | Real or stand-in |
|---|---|---|
| The router "Cedar" (`company.js` in the show; `https://cedar-router.test`) | An HTTPS server that receives a locked box and passes it to the AI company behind it. It cannot read the box. | Stand-in router, real HTTPS (TLS 1.2). In the show there are three: Alder, Birch, Cedar |
| The AI company behind Cedar (`https://cedar-ai.test`) | Opens the box with its private key, writes the answer, locks the answer again. It is the one party that must read the chat. | Stand-in AI company, real HTTPS. Not on the zkTLS path: the app talks to the router |
| Your app (`trip-zktls prove`) | Sends the locked box to the router. In the demo the show server plays the app. | **Real TLSNotary prover** |
| The notary (`trip-zktls notary`) | A second party. It holds half of the connection's key, so the app cannot send or change anything alone. It never sees the text. At the end it signs locked fingerprints of what was sent. | **Real TLSNotary notary**, but run by us on the same laptop as the show server, which plays the app |
| The jury (`trip-zktls verify`) | Reads the proof file. No network. | **Real TLSNotary check** |

The tool is TLSNotary (https://github.com/tlsnotary/tlsn), self-hosted, no account, version `0.1.0-beta.2-pre`, commit `dfd4944` of 21 Dec 2026. Our code is `trip-zktls/src/main.rs` (about 360 lines, adapted from TLSNotary's own "attestation" example).

## What the proof proves

To anyone who trusts the notary's key, the file in the show proves:

1. A TLS connection was made to the server that holds the certificate for that router, at the time shown.
2. Over that connection a `POST /v1/chat` request was sent, and its body held exactly this label.
3. The server answered `200 OK`.

It shows nothing else: the chat and the answer stay shut. The show's checks confirm that no word of the chat is in the file, and that the same file is refused for another router and for another label.

The standalone `run.sh` still uses its own example and still tries five cheats: claiming another link; claiming another host; a notary the jury does not know; one letter of the link changed inside the file; a cut file.

## What it does not prove

- **Not privacy.** The lock keeps the chat private from the router. zkTLS only receipts the delivery.
- **Not that anyone deleted the chat.** No proof can show that somebody did not keep a copy. Catching later use is the tripwire's job (somebody opens the link later). This proof is the other half: "this locked box, with this label, reached this router's server".
- **Not that the box went only to this router.** The app knows what it sent and could also send it elsewhere. In the demo the show server plays the app. Closing that needs an open-source app on the person's own device, or another party the person can check. zkTLS does not fix this.
- **Not without trusting the notary.** If the app and the notary work together they can forge a proof. Here we run both, so this shows the technique, not independence. In the real thing the notary is run by someone the router accepts (the court's side, or several notaries).
- **Not a real router.** The names use a certificate from a throw-away authority. A real router has a public certificate, and the jury would use the normal list of authorities.
- TLSNotary itself says: under active development, not for production. Speed (0.3 s) is on one laptop; over a real network it is slower and was not measured. A real router must accept TLS 1.2 or the tool's newer TLS 1.3 mode, which was not tried here.

## How it sits in the show

The show server, which plays the app, sends each locked box through `trip-zktls prove` and gets a proof file per chat. `--link` carries the label. It keeps the file. Nothing is shown while nothing happens. When the router answers, the fingerprint of the file goes on the chain. When a tripwire is opened, the case holds two proofs: the phone's zero-knowledge proof ("the opened tripwire is inside the chat sealed for this router") and this file ("that locked box, with this label, was sent to this router's server at this time"). The two meet at the sealed chat: the label is made from the same fingerprint that went on the chain.

The router can no longer say "you never sent us that box".

Still a stand-in: the notary runs on the same laptop as the show server, which plays the app; the router certificates come from a throw-away authority; the routers and the AI companies are pretend. If the notary stops, chats go over plain TLS.

## Second choice, not done

Proving what a public page said (for example a router's "we keep nothing" promise) is the same program with a GET and the normal certificate authorities. Not built: the first choice worked, and it would send requests to an outside site.

## Build from nothing

    curl -sSf https://sh.rustup.rs | sh -s -- -y --no-modify-path --profile minimal
    git clone https://github.com/tlsnotary/tlsn.git tlsn-src && git -C tlsn-src checkout dfd4944427809a046c3f0a0d0faaf45427f42ae7
    ./run.sh        # builds first (about 5 minutes), then runs

Needs Node 22, `openssl`, `python3`, `nc`. Sizes: `tlsn-src/` 0.9 GB (almost all build output), Rust 0.7 GB in `~/.rustup` and `~/.cargo`. After a successful build, `node server.js` from the `TRIP` folder should print `zkTLS: on (notary …)`.
