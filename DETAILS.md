# BlindRouter: the details

The short page is `README.md`.

**Like OpenRouter, but it cannot read your chats.** The router is paid only for chats it could not read, and its own signed receipt convicts it if it pads the bill.

(OpenRouter is named here as the best-known example of a router. It has no part in this project.)

Built on Saturday 26 Dec 2026 for a 24-hour hackathon. Who could cheat, what stops them and what is still trusted: `THREAT-MODEL.md`.

## The problem

An AI router is a middle service: you send it your chat, and it passes the chat on to one of many AI companies. It is handy, and it reads everything. Even OpenRouter's private mode does: "OpenRouter still sees your request in plaintext before we seal it" (its own blog, 21 Dec 2026).

Hiding the chat from the router makes a second problem: how does a router charge by use for something it cannot see, and why should you believe its bill? BlindRouter solves both with one thing, the receipt.

## How it works

1. **Deposit.** A router locks money in a smart contract (a program on a blockchain that holds money by fixed rules), next to its promise: which AI company your chats go to, and which key it signs its receipts with.
2. **Tab.** Before a chat is sent, a little of your money is held in the contract for that one chat. The router does not get it yet.
3. **Shared connection.** Your app and the router *together* hold one secure web connection (TLS, the lock of every https site) that goes straight to the AI company. Its key is split in two halves. Your app has one half and writes the text. The router has the other half and carries the scrambled bytes. The router cannot read a word. The AI company changes nothing and sees the router's address, not yours.
4. **Receipt.** At the end the router signs a receipt. It shows which AI company, a random label, and how many tokens were used (tokens are the pieces of words AI companies charge for). Everything else is blacked out. This is zkTLS, made with the program [TLSNotary](https://github.com/tlsnotary/tlsn).
5. **Bill.** The router bills the chat against that receipt. No receipt, no pay.
6. **Objection.** Your app compares the bill with the receipt. If the bill is higher, it objects.
7. **Ruling and payout.** A jury decides (this room, and Kleros, an online jury, on appeal). If the router overcharged, half its deposit goes to the people it overcharged and half is destroyed.

Nothing in this is hidden. Knowing the design does not help a cheater.

**The plan, not built: an open network.** Anyone can join as a router by putting down a deposit. That is why there is a deposit, and a court (`KLEROS.md`).

## Who is who

| In the show | In real life |
|---|---|
| **Your app** (played by this laptop for every phone) | An open program on your own phone or laptop |
| **The routers** Alder, Birch, Cedar | A middle service such as OpenRouter |
| **The AI company** behind each router | DeepSeek, OpenAI, Anthropic and so on. In the show: scripted stand-ins, and the **real DeepSeek** behind one router when that is switched on |
| **The jury**: this room | Kleros |

## Run it

    git clone https://github.com/sonozaki7/blindrouter && cd blindrouter && npm install
    node server.js                  # big screen: http://127.0.0.1:41160/
    CHEAT=Cedar node server.js      # Cedar pads its bills (else one of the three, by chance)
    node server.js --lan            # phones on the same Wi-Fi join by QR code

Keys on the big screen: **Space** next step, **P** six pretend phones, **R** start again (twice in the middle of a round), **T** "under the hood".

Trying it alone? Pretend phones never vote. In the Court step, open `http://127.0.0.1:41160/p?as=Ann` and tap *Overcharged*, or the cheater keeps its deposit.

The website is at `http://127.0.0.1:41160/home`. No account, no real money.

Needs Node 22, `anvil` (the local test chain from [Foundry](https://getfoundry.sh)), `openssl`, and the zkTLS program built in `zktls/` (see `zktls/README.md`). In a fresh copy run `npm install` once. Without the zkTLS program, or with `ZKTLS=0`, chats are still answered and still unreadable for the router, but there are no receipts, so nobody can bill.

Real DeepSeek behind Alder: `REAL=Alder DEEPSEEK_API_KEY=... node server.js`. The key goes only to the program that opens the connection. It is never written to a file or a log, and it is blacked out in the receipt. Pretend phones never use the real AI. If the first test chat fails, that router falls back to its stand-in and says so.

Other settings: `NAME` (the name on the pages), `JURY_SECONDS=30` (the vote closes by itself), `OBJECT_SECONDS=3` (time to object), `REAL_MAX=150` (most chats to the real AI until the host presses F on the big screen), `REAL_EACH=10` (of those, per website account), `REAL_DAY=1000` (per day, whatever the host does), `MAX_PEOPLE=1000`, `COURT=./kleros-court.mjs` (appeal to Kleros, see `KLEROS.md`). The server uses its port and the twelve after it: +1 chain, +2 to +4 the routers, +6 to +8 the stand-in AI companies, +9 to +11 the routers' notaries (the programs that hold the router's half of the key), +12 the agents' own chain.

## The show (about a minute)

1. **Ask.** People scan, type something private and pick a router. The phone says "Cedar cannot read this chat".
2. **Bills.** The routers search their own copy of every byte they carried and report 0 words. Then they bill. The two honest ones are paid exactly what their receipts show. One billed ten times too much, and the phones notice by themselves.
3. **Court.** "Did Cedar pad the bill?" The room votes. The jury sees numbers and receipts, and no chat.
4. **Ruling.** Cedar pays back the people it overcharged.

<table>
<tr>
<td width="50%"><img src="stage-shots/final/2-bills.png" alt="Big screen: Cedar billed more than its receipts show"><br><b>Bills.</b> Cedar asks for ten times what its own receipts show.</td>
<td width="50%"><img src="stage-shots/final/4-ruled.png" alt="Big screen: Cedar pays back the people it overcharged"><br><b>Ruling.</b> Half of Cedar's deposit goes to the people, half is burned.</td>
</tr>
<tr>
<td align="center"><img src="stage-shots/final/phone-1-answer.png" width="230" alt="Phone: a real answer, and the note that Alder cannot read this chat"><br><b>Ask.</b> A real DeepSeek answer. The router in between saw scrambled bytes.</td>
<td align="center"><img src="stage-shots/final/phone-2-objection.png" width="230" alt="Phone: Cedar billed more than its receipt says, the app objected"><br><b>Objection.</b> Your app compares bill and receipt by itself.</td>
</tr>
</table>

The moving picture in `README.md` is one show in 24 seconds, on the big screen and one phone, with still parts cut out and scripted AI answers. In it Cedar bills 310 tokens where its receipt says 31.

## The website

[blindrouter.qolso.com](https://blindrouter.qolso.com) works like the AI router you know: pick a model, chat, see the bill. Two columns are new: the router's **deposit** and its **record**. Next to every answer stand the bytes the router saw and the receipt. Pick Cedar to be cheated and paid back. **Credits** go into a contract by test card, test USDC or test ETH: all of it is test money.

`solo.js` (server) and `public/site.html`, `site.css`, `site.js` (pages): `/home`, `/models`, `/model?r=1`, `/routers`, `/chat`, `/activity`, `/credits`, `/how`, `/agent`. Online, a visitor gets it at the front address; this laptop and the private host link get the big screen there, and `/screen` always does. It uses the same routers, notaries, receipts and contract as the show and keeps its own chats apart, so both can run at once.

- Every visitor gets a contract of their own (`chain/src/Meter.sol`) with $1.00 of test credit. 1 credit dollar is 1 test coin of the local test chain.
- Paying in: a test card (no bank, the server pays the credits in), a play USDC (a coin of our own) with the usual three wallet steps (`chain/src/CreditDesk.sol`), or test ETH counted as $1 each. The server signs for the visitor's test wallet. Paying out: the contract's own `withdraw`.
- The jury is a stand-in: a few lines of code that get the billed and the shown number and nothing else.
- `/home?fresh=1` forgets the account and the chats of this browser and starts anew.

**Who can read the chat at the AI company** (three levels, on the website: `/models` and next to every answer; the live show with phones does not check this): Alder's AI company reads your chat (with the real DeepSeek behind it, this is simply true); Cedar's *promises* not to keep it; Birch's runs in a **sealed chip** and proves it. The chip signs a statement: which program runs inside (the SHA-256 fingerprint of `company.js`, which you can compute yourself), which connection key ends inside, when, and the random number your browser picked. The browser (`public/sealed-check.js`) and the server (`sealed.js`) check it before money is held or a word is sent. *Swap the program* on `/model?r=2` shows a refusal.

What this is not: the chip is a **stand-in**. Our server signs in its place, so Birch's stand-in AI company could still read the chat. The statement is tied to the key in the AI company's certificate, and nothing yet proves that the chat's own connection used that key: the receipt names only the host. Real sealed chips are signed by their maker, and an app checks them in the same way.

We checked a real sealed chip's proof from outside, in part: `node real-attestation.mjs` (needs the internet, no account) fetches the proof that NEAR AI Cloud publishes for a model server and follows its signatures up to Intel's root key. It also prints what it does *not* check, for example whether a connection really ends inside that chip. BlindRouter itself runs a stand-in chip today.

**The agent** (`/agent`, or `node agent-demo.mjs [address]`): a buyer with no human. It is a small program with fixed rules, `public/agent.js`, the same file on the page and in the terminal. It opens its own account, reads the token count out of each signed receipt, and objects by `POST /api/object`. For such an account the website does not object by itself: a buyer who stays silent for 15 seconds pays the padded bill, and `site-test.js` checks that too. The website checks the signature on the receipt and signs for the agent's test wallet. The router then appeals (scripted), and the real Kleros court program decides on a local copy of its test network, on a chain of its own (`agent-court.js`, port `PORT + 12`, started when the first agent comes). The juror is our test account and the waiting time is skipped: see [KLEROS.md](KLEROS.md).

## What is real and what is a stand-in

| Part | In this build |
|---|---|
| Shared connection and receipt | **Real** TLSNotary, two-party computation, for every chat. Version 0.1 beta: its own README says not for production. Not audited |
| Real AI company | **Real** DeepSeek, unchanged and not asked, when switched on. Otherwise stand-ins with scripted answers |
| "The router cannot read it" | **Real and searched**: each router keeps every byte, and the test searches those bytes itself |
| The contract | **Real code** (`chain/src/Meter.sol`) on a test chain inside the laptop. No human expert reviewed it |
| The jury | Stand-in: the room's vote, carried to the chain by the server. The Kleros appeal runs the real Kleros court code on a local copy |
| The app | Stand-in: the show server plays it for every phone |
| The routers' billing | Stand-in: the show server sends each router's bills from that router's own account. The cheating is scripted |
| Money | Test money on a chain that exists only while the program runs |

## Check it yourself

    ./check-all.sh         # everything below, one line each
    node test.js           # whole shows with pretend phones, attempts to cheat, helper programs stopped mid-show
    node meter-test.js     # the contract refuses every wrong or out-of-order call
    node audit-test.js     # an outside auditor rebuilds the case from the chain alone, and catches lies
    ./zktls/run.sh         # one receipt made and checked, and forgeries refused
    node sealed-test.js    # the check of a sealed chip refuses every wrong statement (one second)
    node site-test.js      # the website: credits in and out, an honest bill, a padded bill, the agent
    node credit-test.js    # play USDC turns into credits, wrong payments are refused
    node public-test.js    # what a visitor could do if the show had a public web address
    node fullroom.js       # 150 phones at once
    node kleros-play.mjs   # the appeal to Kleros on a local copy of its test network

While a show is running, `node audit.js` checks it from outside: every pledge, receipt, bill, objection and payout.

## Honest limits

- **The AI company reads your chat.** It must, to answer. Nothing here stops it from keeping it.
- **The AI company's own count is taken as it is.** The receipt keeps the *router* honest, not the AI company. Next, not built yet:
  - your app recounts the visible tokens on your own device;
  - a speed limit flags hidden tokens billed faster than any AI can write;
  - a public scoreboard of tokens per byte and regular test questions makes an inflating company stand out.
- **The router still sees** who asks, when, how many bytes, and which AI company.
- **The account key.** This version cannot let the router add its own account key to a connection it cannot write in, so your app holds a key for the AI company. In the real thing the router would give each person a key with a spending limit.
- **The chain is public:** who paid which router how much. In the real thing, anonymous credits would hide that.
- **The contract cannot read a receipt.** Only the receipt's fingerprint is on the chain. That is why there is a jury, and an auditor anybody can run.
- **It is heavy.** One chat moves about 55 MB between your app and the router, because the key is held together. Fine for a few important chats, not for every message.
- A silent court favours the router. The full list is in `THREAT-MODEL.md`.
- No real phone and no real projector has been tried yet.

## What existed before 26 December

Copied from our own kits of 25 December: `roomkit.js`, `qr.js`, `court.js`, `public/room-client.js` (the QR room and the vote), `rude.js` (a filter for rude names), `kleros-kit.mts` (reading the Kleros court). Made by others: TLSNotary, Kleros' contracts, Foundry, ethers. Everything else was written on 26 and 27 December, with AI coding agents.

Our code has the MIT licence (`LICENSE`). Code by others (TLSNotary, Kleros, Foundry, ethers, and the QR code maker of Project Nayuki in `qr.js`) keeps its own licence.
