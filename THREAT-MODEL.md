# Trip: what is proven, what is trusted, what can still go wrong

Written for a technical judge who wants to break it. Short answers first, then the detail.
A "threat model" is a list of who could cheat, how, and what stops them.

Words used on this page, in simple form:

- **Your app**: the program on the person's own device. It locks the chat before the chat leaves. In the demo, the show server on the laptop plays the app for every phone. That is a stand-in.
- **Router**: the middle service a person hands a chat to. Real-life example: OpenRouter. In the show: Alder, Birch, Cedar (`alder-router.test` and the same for the others). It carries a locked box and cannot read one word.
- **AI company behind the router**: the party that runs the model (`alder-ai.test` and the same for Birch and Cedar). It holds the private key, opens the box, and writes the answer. It is the one party that must read the chat.
- **Notary**: the program TLSNotary. This is the zkTLS part. zkTLS is a delivery receipt: it proves what was delivered to which server, without showing the contents.
- **Watcher**: the program that sees a tripwire link opened and reports it.
- **Court**: the room's vote, then Kleros on appeal. Kleros is a public jury system.
- **Contract deployer**: whoever puts the smart contract on the chain. A smart contract is a program on a chain that holds money by fixed rules.
- **Tripwire**: a 128-bit one-time number, sent as a link that exists for one chat only.
- **Fingerprint** (hash): a short code computed from data. The data cannot be read back from it.
- **Lock** on the tripwire: the fingerprint of the tripwire. You can check a key fits. You cannot make the key from the lock.
- **Zero-knowledge proof**: a proof that a statement is true, without showing the data behind it.
- **Public key / private key**: a public key is a lock anyone can close. Only the matching private key opens it.
- **TEE**: a sealed chip. Hardware that proves which program it runs.

## The one claim

"The AI company behind this router opened a link that existed only inside one locked chat, **after** the router's promise said the chat was gone."

Trip does not prove that anyone deleted a chat. Nobody can prove that. zkTLS does not prove privacy, and it does not prove deletion. The lock on the person's side is what keeps the chat private from the router. The tripwire, the deposit and the jury catch misuse by the one party that must read the chat. They do not prevent reading. One proven open costs the router's deposit.

Who sees what: the router sees who is asking (the connection, the account), when, the label, a rough size (a multiple of 256 bytes), and which AI company. It does not see the words or the answer. The AI company sees the words. It sees only the router's connection, not who asked. So no single party holds both "who" and "what". Demo caveat: everything runs on one laptop. This split is the idea of Oblivious HTTP, which Apple uses for Private Cloud Compute.

## The chain of evidence

Every link below is a transaction on the chain (in the demo: a local test chain). `node audit.js` rebuilds all of it from the chain alone.

| # | Link | Who writes it | Why you can believe it | In this demo |
|---|---|---|---|---|
| 1 | **Promise**: a deposit of 1 test ETH behind "Nobody keeps your chat. We cannot read it, and the AI company we send it to forgets it when the answer is sent." Plus the one public key the chats are locked for. The pledge is keccak256(promise + " Locked for key " + key). keccak256 is a fingerprint function used on this chain. | the router | the money is in the contract; a check confirms a router cannot swap in a key of its own | real contract, test money |
| 2 | **Seal**: a fingerprint of (router, chat, tripwire, time) and a lock on the tripwire, before a byte is sent. No chat and no tripwire go on the chain. Then the app locks the chat for the pledged key. | your app (in the demo: the show server, which plays the app) | it is written before the router or the AI company has anything; nothing in it can be read back | real |
| 3 | **Delivery**: this locked box, with this label `trip-<fingerprint in base 36>`, reached the server that owns the certificate of the router (for example `cedar-router.test`) | a notary (zkTLS) | the notary takes part in the encrypted connection without seeing it, and signs it; the proof file shows only the headers and that label | real TLSNotary proof for every chat; notary runs on the same laptop |
| 4 | **Opened**: the tripwire address was opened after the answer | the watcher | the watcher must present the tripwire itself, and only someone who had the chat has it | real fetch over the network, one watcher on the same laptop |
| 5 | **Proof**: "that tripwire is line 2 of my sealed chat, pay this address" | anyone (the phone) | zero-knowledge proof checked by the contract; the chat is never shown | real (Groth16), made in the phone's browser |
| 6 | **Ruling**: broke the promise or not. The question is "Did Cedar break its promise that nobody keeps your chat?" | the court | the contract takes the answer only from the court's address | the room's vote; Kleros on appeal, on a local copy of its test network |
| 7 | **Payout** | anyone | half of the router's deposit is burned, the other half goes to the addresses named inside the proofs, once each | real, on the test chain |

The lock uses a fresh one-time X25519 key pair per chat (X25519 is a way for two sides to agree a secret), HKDF-SHA256 (a way to turn that secret into lock keys), and AES-256-GCM (a standard lock that also shows if a box was changed), with the box's label bound in, and fills every box up to the next 256 bytes. These are the same building blocks as HPKE (RFC 9180), the lock inside Oblivious HTTP (RFC 9458). It is about 70 lines in `seal.js`. It is not an audited library and not the exact OHTTP wire format.

## Who could cheat, and what stops them

For every party: what it can see, what it could do wrong, and what stops or catches it. If nothing does, this page says so.

### Your app
**What it can see.** The chat text, the tripwire, the pledged public key, the locked box, and the answer. In the demo the show server plays the app, so it sees every phone's chat and every tripwire. The phone itself never receives the tripwire before it goes off (tested).

**What it could do wrong.** Open the tripwire itself and frame a router. Send the chat somewhere else as well as to the router. Hand the phone a false story about what was locked.

**What stops or catches it.** zkTLS stops a false claim that a box was delivered, and stops naming the wrong router. It does not stop the app from opening the tripwire itself. In the demo, nothing outside this laptop watches the app: the show server, the watcher and the notary all run here. The honest limit: the app knows the tripwire, so a dishonest app or user could set it off. Real thing: an open-source app on the person's own device, or an independent tripwire issuer.

### The router
**What it can see.** Who is asking, when, the label, a rough size, and which AI company. It can keep a copy of every locked box. It cannot see the words or the answer.

**What it could do wrong.** Keep copies of boxes. Refuse to carry a box. Try to change an answer or write one. Try to swap in a key of its own. Take its deposit back just before it is caught. Sign up pretend users and try to claim its own deposit back. Wait out the exit delay, take the deposit, and only then have the chats used. Stay silent and hope the court never rules.

**What stops or catches it.** It cannot read a box: only the holder of the pledged private key can open it. A router cannot change an answer or write one: the app refuses it (tested in `seal-test.js`). The pledge on the chain binds the promise to that one key. `leave` starts a wait: the time promised, then an exit delay (a week in the demo). The wait counts from the later of two moments: when it said it is leaving, and when its newest chat was answered. No new chats are accepted, old tripwires can still go off, open claims block the withdrawal. Half of a forfeited deposit is burned. Whatever the router claims with pretend users, that half is gone. Not fixed: pretend claims thin the half that real people share. A fee per sealed chat would make that cost money; the demo has none. `rule` has no loop and pays nobody. `pay` hands out shares a few at a time.

**What nothing stops.** The router still sees who, when and a rough size, and it can refuse to carry a box. A router that cannot read cannot do prompt caching, content screening, or reformatting between AI companies. That is the price. Details: `PITCH/SEALED-LANE-RESEARCH.md`, section 4. If the AI company's long-lived key leaked later, boxes a router had kept could be opened. Waiting out the exit delay and only then using kept chats is not caught. The deposit protects for as long as it is locked. Choose the delay long. A silent court favours the router (see The court).

### The AI company behind the router
**What it can see.** The words of the chat, because it must open the box to answer. It sees only the router's connection, not who asked.

**What it could do wrong.** Keep the chat. Open links later. Strip links out before storing chats. Say "we never received that chat". Say "our safety scanner opened it while we were answering". Say "we were broken into; we read nothing". Keep the chat and never open a link.

| It says or does | What stops it |
|---|---|
| "We never received that chat." | The zkTLS proof: a notary signed that the locked box with this label went to the router's server. The AI company sits behind that router. The file's fingerprint was on the chain when the router answered. |
| "Our safety scanner opened it while we were answering." | Allowed, and the contract knows the difference. A link opened before `answered` is only noted (by its lock, so the tripwire stays secret). Only an open **after** the answer plus the promised time counts. The times are the chain's own clock. |
| Blocks the ruling or the payout. | The deposit is the router's. `rule` and `pay` still work as above. The AI company cannot take a deposit it did not post. The same contract also works if the AI company posts the deposit itself; in this show the router posts it. |
| **Keeps the chat and never opens a link.** | **Nothing catches it.** Quiet storage is never caught. Only sealed chips (a TEE) or never sending the text can prevent that. |
| Strips links out before storing chats. | Not caught by link tripwires. Other bait is: a fake key, a fake e-mail address, a fake phone number. Anything whose *use* can be seen works the same way with the same contract. |
| Must publish a key and open boxes. | No large AI company does that for router traffic today. That is a limit of adoption, not a catch. |

A tripwire catches an AI company that **uses** what it kept (a crawler, a training pipeline that fetches links). It does not prevent reading. The AI company must read the chat to answer it.

### The person who asked
| Tries to | What stops it |
|---|---|
| Open their own tripwire to frame the router. | In the demo they never have it. The show server, which plays the app, adds it after they press send, and hands over the proof material only after the tripwire was opened. Checked in `test.js`. In the real design the app knows the tripwire, so a dishonest app or user could set it off. Nothing in the lock stops that. |
| Claim twice, or claim a chat that went to another router. | One claim per sealed chat; the router is inside the fingerprint. |
| Copy someone else's proof. | The payout address is inside the proof. A copied proof pays the original owner. |

### A stranger (anyone on the network, anyone reading the chain)
| Tries to | What stops it |
|---|---|
| Guess a tripwire. | It is a 128-bit random number. The chain holds only its lock. |
| Learn a tripwire from the chain and open it later. | A tripwire becomes public only in the same transaction that records the breach. An early open is noted by its lock only. Delivery proof files are served only after the tripwire went off. Those files show the box label, not the tripwire. |
| Take a proof from a waiting transaction and send it first. | Same proof, same payout address: the owner is paid anyway. |
| Type a link into a chat to make the laptop fetch it. | The pretend AI companies open only tripwire addresses on this laptop (a stage rule). |
| Read a chat from a locked box on the path. | The box is locked for the pledged key. A stranger does not have that key. If the key later leaked, kept boxes could be opened. |

### The watcher (reports "the tripwire address was opened")
**What it can see.** Which tripwire address was opened, and when. It does not need the chat.

**What it could do wrong.** Report a tripwire nobody opened. Lie about when a link was opened. Stay silent.

**What stops or catches it.** It cannot report a tripwire nobody opened: it would need the key that fits the lock, and until the first open only the app and the AI company have the tripwire. Once a link was opened at least once, the watcher **can** lie about *when* it was opened. It can also stay silent. Nothing in the demo stops those two. The real thing: several independent watchers and a rule such as 2 of 3; the tripwire link can point at several hosts.

### The notary (zkTLS)
**What it can see.** It takes part in the web connection without seeing the chat. It sees that a connection happened, and it signs locked fingerprints of what was sent.

**What it could do wrong.** Work together with the app and sign a delivery that never happened. Stay down, so chats go with no delivery proof.

**What stops or catches it.** Alone, it cannot read the chat. If it works together with the app, nothing in zkTLS stops a forged delivery proof. The real thing: a public notary that many people use, or several. If the notary stops, the show continues over plain TLS, with no delivery proofs.

### The court
**What it can see.** The promise, the times, the proofs, and the jury question. It never sees a chat.

**What it could do wrong.** Vote wrong, or be bribed. Never answer. Rule after claims have closed.

**What stops or catches it.** The room's vote can be wrong or bribed. That is why the losing side can appeal to Kleros. With Kleros on, the server's own account cannot rule: the contract takes the answer only from the Kleros program (`node kleros-play.mjs`). In the demo the Kleros jury is our own test account on a local copy, and the waiting times are skipped. A court that never answers cannot freeze a deposit for ever: after four exit delays (28 days in the demo) anyone, the router included, can let the case lapse as "not proven". Said plainly: **a silent court favours the router**, and the people who proved lose that claim. We chose this because the other choice (pay out with no ruling) would let anyone drain a deposit by filing claims in front of a court that is switched off. Kleros always ends a case with an answer, so this only matters if the court itself is broken. Claims are open the whole time a case is in court. The ruling closes them: someone who proves later gets nothing from that deposit.

### The contract deployer
**What it can see.** The contract source, the deploy transaction, and every later public transaction. In this demo the laptop deploys `chain/src/Trip.sol`.

**What it could do wrong.** Deploy a different contract from the one people read. Put in a hidden rule that lets the deployer take deposits, freeze payouts, or skip the jury. Point the show at that other address.

**What stops or catches it.** Anyone can read the source and the address on the chain. `node contract-test.js` runs 185 cases: the contract refuses every wrong or out-of-order call. A second AI model wrote those tests and `CONTRACT-REVIEW.md`. No human expert reviewed the contract. Two findings are documented design limits. After a fair deploy, the rules are fixed: the deployer cannot later rewrite a live contract that has no upgrade door. Nothing cryptographic stops a dishonest deployer from shipping a different program. People must check the code and the address. The contract did not change in the evening rebuild.

### The proof system
- Groth16 needs a one-time setup, and whoever keeps its leftover secret can forge proofs. Ours was made on a laptop.
- A forged proof alone pays nothing: the contract also needs a sealed chat (from the app) and a reported open (from the watcher) for the same tripwire.
- The real thing: a public setup ceremony, or a proof system without a setup.

## The honest limits

These limits all apply.

- The app knows the tripwire, so a dishonest app or user could set it off. Real thing: an open-source app on the person's own device, or an independent tripwire issuer.
- A tripwire catches an AI company that **uses** what it kept (a crawler, a training pipeline that fetches links). Quiet storage is never caught. Only sealed chips (a TEE) or never sending the text can prevent that.
- The router still sees who, when and a rough size, and it can refuse to carry a box.
- A router that cannot read cannot do prompt caching, content screening, or reformatting between AI companies. That is the price. Details: `PITCH/SEALED-LANE-RESEARCH.md`, section 4.
- The AI company must publish a key and open boxes. No large AI company does that for router traffic today.
- The AI company's key is long-lived in the demo: if it leaked later, boxes a router had kept could be opened. Real thing: keys that change often.
- The lock code is small and unaudited. Everything runs on one laptop, on a local test chain (anvil), with test ETH.
- A silent court still favours the router (lapse rule), as before.

Why a tripwire is still useful: data is kept in order to be used. Every use is a chance to trip, the AI company cannot tell bait from real content, and one proven open costs the router's whole deposit. The same contract works for any bait whose use is visible.

OpenRouter itself wrote on 21 Dec 2026 that its own canary probes "can't prove the prompts were actually deleted". Trip does not claim that either. zkTLS does not claim it either. Trip adds what those probes lack: the router cannot read the chat, a third party can check the result, the user is paid, and the router agreed to the rules in advance.

The lock is what keeps the chat private from the router. zkTLS is a delivery receipt. It does not prove privacy. It does not prove the chat was deleted. No proof can show that somebody did not keep a copy.

## Numbers (measured on this laptop, 26 Dec 2026)

| What | Cost |
|---|---|
| zkTLS delivery proof (TLSNotary, two-party computation over TLS 1.2) | about 0.3 s alone, 0.8 s with four at once; file about 2.6 kB |
| Checking a delivery proof | 0.02 s |
| Zero-knowledge proof | about 0.2 s on the laptop; not yet timed on a real phone |
| `seal` 72k gas · `answered` 54k · `hit` 55k · `claim` about 309k · `rule` 77k, the same for 1 person and for 200 (no loop) · `pay` about 62k per person | "gas" is the unit of work on Ethereum |
| A full room: 150 phones, 150 delivery proofs, 50 caught at once | 0 errors (`node fullroom.js`) |
| The lock on its own | 14 checks (`node seal-test.js`) |
| Three whole shows | 44 checks (`node test.js`) |

## Check it yourself

| Command | What it shows |
|---|---|
| `node seal-test.js` | 14 checks: the AI company opens the box; the router cannot read or change a chat; a changed box or a wrong key is refused. |
| `node audit.js` | Rebuilds a running show's case from the chain alone: every lock, time, proof and payment, and every delivery proof. Trusts the server for nothing but file locations. |
| `node contract-test.js` | Every wrong or out-of-order call the contract must refuse, written by a second AI model than the one that wrote the contract. Its findings: `CONTRACT-REVIEW.md`. |
| `node test.js` | Three whole shows with pretend phones that try to cheat. 44 checks. |
| `zktls/run.sh` | One zkTLS proof made and checked, and five forgeries refused. 8 checks. Own example, unchanged. |
| `node kleros-play.mjs` | The appeal to Kleros on a local copy of its test network. 26 steps. |
| `node fullroom.js` | 150 phones at once. |
| Press **T** on the big screen | The same chain of evidence, live, with the transaction of each link, the locked box, its label, and the pledged keys. |
