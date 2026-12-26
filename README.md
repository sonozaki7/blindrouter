# Trip

**One sentence:** your app locks your chat for the AI company behind a router (a middle service such as OpenRouter); the router carries a locked box and cannot read one word; if that AI company later uses a chat the router promised would be forgotten, a hidden tripwire goes off, your phone proves it without showing the chat, and a jury takes half the router's deposit (the other half is destroyed).

Built on Saturday 26 Dec 2026, inside the hackathon's 24 hours, and rebuilt the same evening so the router cannot read. (What was ready before: see the end.) The technical list of who could cheat, what stops them, and the honest limits is `THREAT-MODEL.md`.

## Why (the real story behind it)

From July to November 2026, researchers at the security firm Dragos hid one-time traps in about two million prompts: a link nobody else has ever seen. If that link is opened later, somebody kept the prompt and used it. Links were opened days and weeks later, also from requests marked "keep nothing". On 22 November OpenRouter (a service that passes your prompt on to many AI hosting companies) removed 3 providers and took 125 endpoints off its "zero data retention" list ("we keep nothing"). On 21 December it began setting such traps itself, in its own test requests, on every endpoint.

Said carefully: the three worst cases in the report were thieves who broke in, not AI companies reading chats, and OpenRouter names none of the three it removed. Exact quotes and links: `PITCH/FACTS.md`.

OpenRouter's own blog on its ":tee" mode (21 Dec 2026) says: "OpenRouter still sees your request in plaintext before we seal it ... This is encryption from OpenRouter to the provider's enclave, not end-to-end encryption from your device." A locked lane through a relay is not new: Venice E2EE, NEAR AI E2EE, AnonRouter and Apple Private Cloud Compute do versions of it, mostly with sealed chips. The safe claim is this: none of the large routers we checked (OpenRouter, LiteLLM, Portkey, Requesty, Vercel AI Gateway, Cloudflare AI Gateway) offers a lane the router itself cannot read. Smaller services do. What nobody we found has: money riding on the promise. The key is pledged next to a deposit, a tripwire only that key's holder can see, a jury, and a payout to the people affected. Pages opened 26 Dec 2026: `PITCH/SEALED-LANE-RESEARCH.md`.

Three things are still missing today, and Trip is one answer to all three:

| Today | With Trip |
|---|---|
| Only the router sets traps, in its own test requests. Your own chat carries none. Today's large routers still see the words of the chat. | Every chat of every user carries its own trap. Your app locks the chat before it leaves, so the router in Trip cannot read it. |
| A router or an AI company that is caught is taken off a list. The people whose chats were read get nothing. | The router put a deposit behind its promise. After a "broke" ruling, half the router's deposit is destroyed and half goes to the people whose chats were read. |
| The AI company says an "automated security process" opened the link (a real AI company's words, November 2026), and the router decides alone. | A jury decides. To judge, it does not need to see any chat. On appeal, Kleros can be that jury. |

## The one take that makes it different

Most projects in this corner try to **prove the AI company is honest** (prove which model ran, prove the answer came from the right server). Nobody can prove that an AI company deleted something.

Trip turns it around: **hide the chat from the router, make later misuse provable, and make it cost the router money.**

Who is who, in real life:

- **Your app** is the program on your own phone or laptop. It locks the chat before the chat leaves. In this demo the show server on the laptop plays the app for every phone. That is a stand-in. Say so openly.
- **The router** is the middle service you hand a chat to. Real-life example: OpenRouter. In the show the three routers are Alder, Birch and Cedar (`alder-router.test`, `birch-router.test`, `cedar-router.test`). Each one carries a locked box. Each one locks 1 test ETH in the smart contract (a program on a chain that holds money by fixed rules) and pledges two things on the chain: the promise text, and the one public key its chats are locked for. A public key is a lock anyone can close. Only the matching private key can open it.
- **The AI company behind each router** runs the model and writes the answer (`alder-ai.test`, `birch-ai.test`, `cedar-ai.test`). It holds the private key, opens the box, answers, and locks the answer again. It is the one party that must read the chat.
- **The notary** is the program TLSNotary. It takes part in the web connection without seeing the chat, and signs a delivery receipt.

How one chat travels:

1. Your app makes a tripwire: a 128-bit one-time number (a very large random number). As a link it looks like `http://127.0.0.1:PORT/t/<number>`. The app writes a fingerprint of (router, chat, tripwire, time) plus a lock on the tripwire to the chain. A fingerprint (hash) is a short code computed from data; the data cannot be read back from it. No chat and no tripwire go on the chain.
2. Your app locks "chat text + the tripwire link" for the public key that the router pledged. The lock uses a fresh one-time X25519 key pair per chat (X25519 is a way for two sides to agree a secret), HKDF-SHA256 (a way to turn that secret into lock keys), and AES-256-GCM (a standard lock that also shows if a box was changed). The box's label is bound in. Every box is filled up to the next 256 bytes, so the size says little. These are the same building blocks as the web standard HPKE (RFC 9180), the lock inside Oblivious HTTP (RFC 9458). Oblivious HTTP is a published rule: the person locks the request, a relay carries the locked box, and only the far side can open it. Apple uses that idea for Private Cloud Compute. The lock here is about 70 lines in `seal.js`, using Node's built-in crypto module. It is not an audited library, and it is not the exact OHTTP wire format.
3. Your app hands the box to the router over HTTPS, through the notary. The label on the box is `trip-<fingerprint in base 36>`. Base 36 writes a number with digits and letters. The delivery proof file shows only the headers and that label. The proof file does not contain the tripwire.
4. The router passes the box to the AI company behind it. The AI company opens it, answers, and locks the answer for that one chat. The router passes the locked answer back. Your app opens it. A router cannot change an answer or write one: the app refuses it.
5. Night: the AI company that kept chats opens the links in them. The watcher reports it. The contract checks. The phone (or the server, for a slow or pretend phone) makes the zero-knowledge proof. The jury rules. Half the router's deposit is split among the proven people. Half is burned.

The lock is what keeps the chat private from the router. zkTLS is a delivery receipt: it proves what was delivered to which server, without showing the contents. The tripwire, the deposit and the jury catch misuse by the one party that must read the chat. They do not prevent reading.

1. **The hidden tripwire.** Your app adds the one-time link and locks it inside the box. The router never sees it. In the demo the show server plays the app, so the phone never receives the tripwire before it goes off (tested). In the real design the app knows the tripwire, so a dishonest app or user could set it off. See the honest limits.
2. **Proof without the chat.** When the tripwire is opened, your phone makes a zero-knowledge proof (a proof that a fact is true that shows nothing else): "the tripwire that was opened is inside the chat that was sealed for this router". The jury sees that, the time, and the promise. It never sees a word of the chat. So proving a leak does not leak the chat a second time.
3. **A deposit and a jury.** The router's money is locked in the contract. The router picked the AI company and pledged its key next to its own deposit: it vouches for it. The same contract also works if the AI company posts the deposit itself. After a "broke" ruling, half the router's deposit is burned (destroyed) and half is split among the people who proved a tripwire. Why burn half: pretend users could be signed up, their tripwires opened, and a share of the deposit claimed back; the burned half can never be won back.

Where zkTLS fits (zkTLS = a way to prove to others what was sent over an encrypted web connection, showing only the part you choose): every chat in the show is sent through TLSNotary, a real two-party computation over TLS 1.2 (the encrypted web connection). A notary signs that this locked box, with this label, reached the server that owns the certificate of the router (for example `cedar-router.test`). The proof file (about 2.6 kB) shows only the headers and that label. About 0.3 s per chat alone. The fingerprint of that file (a short code computed from the file) goes on the chain when the router answers. The file is made public only after its tripwire went off. This does not prove privacy, and it does not prove the chat was deleted. No proof can show that somebody did not keep a copy. This also does not prove the box went only to that router.

Who sees what: the router sees who is asking (the connection, the account), when, the label, a rough size (a multiple of 256 bytes), and which AI company. It does not see the words or the answer. The AI company sees the words. It sees only the router's connection, not who asked. So no single party holds both "who" and "what". Demo caveat: everything runs on one laptop.

## Run it

    node server.js            # big screen: http://127.0.0.1:41160/   (Ctrl+C stops it and its test chain)
    node server.js --lan      # phones on the same Wi-Fi join by the QR code
    ./check-all.sh            # every check below in one go, one line each; the first line is the lock check
    node seal-test.js         # 14 checks of the lock on its own: the router cannot read or change a chat
    node test.js              # 44 checks: three whole shows, attempts to cheat, an AI company program stopped mid-show
    node audit.js             # rebuilds a running show's case from the chain alone; prints "CASE HOLDS: N checks"
    node contract-test.js     # 185 cases: the contract refuses every wrong or out-of-order call (see CONTRACT-REVIEW.md)
    node audit-test.js        # 19 checks: the auditor holds, and catches tampering
    ./zktls/run.sh            # one zkTLS proof made and checked, and five forgeries refused (8 checks; own example, unchanged)
    node kleros-play.mjs      # 26 steps: Kleros as the second look, on a local copy
    node fullroom.js          # 150 phones, 0 errors; about a minute

Needs Node 22 and `anvil` (the local test chain from Foundry). In a fresh copy run `npm install` once. zkTLS needs the built program in `zktls/` (see `zktls/README.md`). Without that program, or with `ZKTLS=0`, the show still runs over plain TLS with no delivery proofs.

The server takes its port and the eight after it: 41160 show, 41161 local chain, 41162 to 41164 the three routers, 41165 notary, 41166 to 41168 the three AI companies. Seven helper programs in all.

Keys on the big screen: **Space** next step, **P** six pretend phones, **R** start again (twice in the middle of a round), **T** (or a click on the line at the bottom) opens "under the hood" (`/tech.html`): the chain of evidence live, with the transaction and cost of each link, plus the locked box, its label, and the pledged keys. `KEEPER=Cedar` means the AI company behind Cedar keeps the chats (else it is random each show). `NAME=` changes the name on the pages. `JURY_SECONDS=30` closes the vote by itself. By default the AI company behind Birch opens links while it answers (`BROWSER=` with an empty value turns that off; `BROWSER=Cedar` moves it). That open is allowed.

## The show (about 60 seconds)

1. **Ask.** The big screen says: "Three AI routers. None can read your chat." Under it: "Your app locks each chat for the AI behind the router. Each router put 1 test ETH on that AI forgetting it. Scan, and ask something private." Phones type and pick. Each phone says: "Three routers. None can read what you write. Tap one to send." After sending, a phone that asked Cedar says "Cedar cannot read this chat" and "all Cedar saw:" plus the first letters of the locked box (gibberish). The three pretend routers (Alder, Birch, Cedar) and the three AI companies behind them are separate programs, reachable only over HTTPS.
2. **Night.** Press Space. The screen goes dark. It says, for example, "The routers kept all 12 locked boxes they carried and could read 0 words." If the AI behind Cedar kept the chats, the heading is "The AI behind Cedar kept your chats." One card glows red and lists the people whose chats were read, with a masked piece of each chat. The phones of those people turn red, say "The AI behind Cedar kept your chat", and make their proof by themselves (under a second in a laptop browser; not yet timed on a real phone). A card may also say "Opened N links while answering: allowed".
3. **Court.** Press Space. The heading is "Did Cedar break its promise?" The router says: "Opening a link does not prove the chat was kept. That was a safety scanner." Everyone votes. An open while answering is allowed and can never be claimed; only an open after the answer, by the chain's own clock, can.
4. **Ruling.** Press Space. The heading is "Cedar pays the people its AI read." Half the router's deposit is burned; the other half is split between the people whose chats were read. Their phones show the money: +0.5 test ETH if one person was caught, +0.25 if two were.

## What is real and what is a stand-in

| Part | In this build |
|---|---|
| The lock | **Real.** `seal.js` locks each chat for the pledged key. `seal-test.js` has 14 checks. The lock is small and unaudited, and it is not the exact OHTTP wire format. |
| The tripwire is opened | **Real.** The keeping AI company's crawler finds the link in what it stored and fetches it over the network. |
| The proof | **Real.** A Groth16 zero-knowledge proof, made in the phone's own browser (the server makes it only for pretend phones and for a phone that is too slow). |
| The contract | **Real**, on a test chain inside the laptop: every link of the evidence is a transaction (promise, seal, answered, opened, proof, ruling, payout). `chain/src/Trip.sol` did not change in the rebuild. A second AI model wrote `contract-test.js` and `CONTRACT-REVIEW.md`; no human expert reviewed it. |
| A copied proof is useless | **Real.** The proof names who gets paid; the contract refuses it with any other address (tested). |
| Delivery of the locked box | **Real** TLSNotary proof for every chat, when zkTLS is on. The proof names the router's server and the box label. Stand-in: the notary runs on the same laptop as the show server, which plays the app; the router certificates come from a throw-away authority. |
| The three routers | Stand-in. Pretend routers (`company.js`) that carry locked boxes, each a separate HTTPS program (`alder-router.test` and the same for Birch and Cedar). Every router in the demo is nosy: it keeps a copy of everything it carries. At night each router searches its copies for words and links and reports the result. |
| The three AI companies | Stand-in. Pretend AI companies (`company.js`) with scripted answers, each a separate HTTPS program (`alder-ai.test` and the same for Birch and Cedar). The AI company behind one router keeps chats, and at "night" its crawler opens the links inside them. By default the AI company behind Birch opens links while it answers (a browsing tool): that is allowed, shown on its card, and can never be claimed. |
| Your app | Stand-in in the show: the show server on the laptop plays the app for every phone. It knows the tripwire and could open it itself. The real thing: an open-source app on the person's own device, or an independent tripwire issuer. |
| The jury | Stand-in on stage: the room's vote, carried to the contract by the server. Kleros is the second look: on a local copy of the Kleros test network, the real Kleros court program rules on appeal and its ruling moves the router's deposit; the contract takes that ruling from Kleros itself (`node kleros-play.mjs`, 26 steps). See `KLEROS.md`. |
| Money | Test ETH on a chain that exists only while the program runs. |

## The hardest questions

The full list, with answers for a zkTLS expert, a Kleros person and someone who runs an AI company, is `PITCH/QUESTIONS.md`. Who could cheat: `THREAT-MODEL.md`.

- **"A smart AI company will simply not open links."** Right: a tripwire catches *use*, not storage. OpenRouter says the same of its own traps: "They can’t prove the prompts were actually deleted." Quiet storage is never caught. Only sealed chips (a TEE: hardware that proves which program it runs) or never sending the text can prevent that. Links are one kind of bait. Others: a fake password that someone later tries, a one-time phrase that later comes out of a trained model. In 2026 this already caught real AI companies.
- **"Why would a router put down a deposit?"** The router picked the AI company and pledged its key next to its own deposit, so it vouches for that AI company. A person can ask for that deposit before they trust the router with a private chat. A router that refuses says something too.
- **"Who watches your app? It knows every tripwire."** Today: nobody outside this laptop. The show server plays the app, and the watcher and the notary also run here. Real answer: an open-source app on the person's own device, or an independent tripwire issuer, and a public notary. zkTLS already stops a false claim that a box was delivered. It does not stop a dishonest app from opening the tripwire itself.
- **"Opening a link is not proof of keeping."** The contract knows the difference: an open while answering is noted by its lock only, so the tripwire stays secret and cannot be claimed. Only an open after the answer plus the promised time counts, by the chain's own clock. The jury still decides whether that later open broke the promise. OpenRouter's own rule: "Once the response finishes, though, nothing should still be acting on the prompt."
- **"We were broken into; we read nothing."** The hardest one. In the largest break-in of 2026 the thief copied requests at the front door, so even a party that stored nothing leaked. The promise behind the deposit is: "Nobody keeps your chat. We cannot read it, and the AI company we send it to forgets it when the answer is sent."
- **"Can a user frame a router?"** In the demo the phone never sees the tripwire before it goes off (tested: nothing the phone receives holds it). In the real design the app knows the tripwire, so a dishonest app or user could set it off.
- **"The router still sees who asked."** Yes. It sees who, when, the label, a rough size, and which AI company. It can also refuse to carry a box. A router that cannot read cannot do prompt caching, content screening, or reformatting between AI companies. That is the price. Details: `PITCH/SEALED-LANE-RESEARCH.md`, section 4.

## Not done, not checked

- No real phone has joined; no real Wi-Fi; no tunnel; no real projector test.
- No real router and no real AI company. zkTLS is in the show, but the notary runs on this laptop, the certificates are throw-away, and the routers and AI companies are pretend. No large AI company publishes a key and opens boxes for router traffic today.
- Kleros: the second look works on a local copy (`node kleros-play.mjs`). Not yet run against the real Kleros court (that needs a test wallet only the owner may create; `kleros-testnet.sh` is prepared). The juror is our own test account and the waiting times are skipped. On stage the room's vote is still the default.
- The app is trusted. The watcher can lie about the time once a link was opened. The proof system's one-time setup was done on a laptop. Pretend users can still thin the victims' half of a burned-and-split deposit. The AI company's key is long-lived in the demo: if it leaked later, boxes a router had kept could be opened. Real thing: keys that change often. A silent court still favours the router.
- The name: a few web searches found no project called "Trip" in this field. The demo's other built-in name is taken by a tool in this very field (do not use it on stage). No trade marks checked. See `PITCH/NAME.md`.
- The pitch was not rehearsed or timed. Nobody is confirmed as a judge.
- A second AI model reviewed the contract; no human expert did. Two findings are documented design limits (`CONTRACT-REVIEW.md`). The lock code is small and unaudited.

## What to say and hand in

`PITCH/README.md` lists it all: the sentence, the 60-second show, the two-minute pitch word for word, the eight hardest questions, the hand-in text, which prize, the checked facts, the ten closest projects and the name check. Prizes entered: Privacy & Data Sovereignty (main track) with Kleros: Build the AI Economy on top. The name stays "Trip".

## What was ready before the hackathon (written on 25 Dec)

`roomkit.js`, `qr.js`, `court.js`, `public/room-client.js` (the QR room, from `../B08`), the proof circuit and its keys in `zk/` with `zk.js` (from `../B13`), `rude.js` (from `../BRAKE`). Everything else was written on 26 Dec: `server.js`, both pages, `chain/src/Trip.sol` (rewritten the same afternoon; unchanged in the evening rebuild), `test.js`, `company.js`, `public/tech.html`, `audit.js`, `audit-test.js`, `contract-test.js`, `THREAT-MODEL.md`, `CONTRACT-REVIEW.md`, the zkTLS program, and in the evening rebuild `seal.js` and `seal-test.js`. Ask the organisers whether earlier code may be used.
