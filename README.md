<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/blindrouter-wordmark-dark-page.svg">
    <img src="docs/logo/blindrouter-wordmark-light-page.svg" alt="BlindRouter" width="360">
  </picture>
</h1>

**BlindRouter is an AI routing service you don't have to trust. The code is open, so you can check that for yourself.**

Try it: [blindrouter.qolso.com](https://blindrouter.qolso.com)

![One show: a person asks, a router bills too much, the phone objects, the money comes back.](docs/show.gif)

*One show in 24 seconds: still parts cut out, scripted AI answers.*

## How it works

![Your app and the router each hold half the key. The router signs a receipt that shows only the token count. The contract pays against it, or a jury rules.](docs/how.svg)

1. Your app and the router hold the connection to the AI company together, with its key cut in two. The router carries the chat but cannot read it.
2. The router signs a receipt: how much you used, never what you said.
3. It is paid only against that receipt. If it bills more, it loses its deposit and you get your money back. A jury decides, and [Kleros](KLEROS.md), an online court, on appeal.

A **router** is a company that passes your chat to an AI company. A **token** is a piece of a word, the unit AI companies charge for. Alder, Birch and Cedar are example routers in the demo.

**The plan, not built yet:** an open network where anyone can join as a router by putting down a deposit.

## Why it fits its two tracks

### Kleros: Build the AI Economy

AI agents (programs that act for you) will buy from suppliers nobody has checked. With BlindRouter an agent can pay a stranger, catch a false bill and get its money back.

| The track asks for | What we built |
|---|---|
| Kleros does a real job | After an appeal, only the Kleros court program can decide what happens to the router's deposit. Our server cannot. |
| Agents that can be sued | A router puts down a deposit. If it overcharges, it loses it, and the customer is paid from it. |
| Proving failure without exposing private data | The jury compares the bill with a signed receipt. It never sees the chat. |
| A working demo | [An agent with no human](https://blindrouter.qolso.com/agent) reads its receipts, objects and gets its money back. The judge is the real Kleros program, on our own copy of its test network. |

**Tried on Kleros' public test court:** in [case 277](https://v2-testnet.kleros.builders/#/cases/277) a juror we do not control, itself an AI program, checked our receipt and voted "Overcharged". The court ruled, and our contract paid out from the deposit. It was test money, and we made the false bill ourselves. [Every step](KLEROS.md)

**Why a court at all?** Our contract cannot read a receipt, and nobody should judge their own case. One case covers everyone a router overcharged, so even a dispute over cents can stay affordable.

### Privacy & Data Sovereignty

A normal AI router can read every chat. BlindRouter lets you decide who can read yours.

| The track asks for | What we built |
|---|---|
| Privacy technology | The key to your chat is cut in two (with TLSNotary), so the router cannot read what it carries. |
| Selective disclosure (show one fact, hide the rest) | The receipt shows how many tokens you used, and nothing you wrote. |
| Control of your own data | You see who can read your chat before you choose an AI. If the AI runs in a sealed chip, a part even its owner cannot look into, [your browser checks its proof first](https://blindrouter.qolso.com/model?r=2) and sends nothing if the proof is wrong. |
| Health data sovereignty | You can ask about a blood test, and the router never sees the values. |

**Companies that can read your chat:** 2 with a normal router, 1 with BlindRouter, 0 with BlindRouter and a real sealed chip. The chip in this demo is a stand-in: our own server signs in its place.

## The same idea in other fields

These are ideas, not built. The trick is general: a middleman carries private data, cannot read it, and is paid by use against a receipt.

- **Health apps.** An app could bill by use without ever holding the medical text. The one who knows your name never sees your question.
- **Help paid by an employer.** A company pays for a legal or mental-health chatbot for its staff. It would see the bill, never the chats.
- **Any service sold by use through a reseller** (search, translation, maps). Today you take the reseller's count on trust.

## Run it

    git clone https://github.com/sonozaki7/blindrouter && cd blindrouter && npm install
    ./zktls/run.sh                # the receipt program: build it first, see zktls/README.md
    CHEAT=Cedar node server.js    # the website: http://127.0.0.1:41160/home   the show: http://127.0.0.1:41160/ then P and Space

In the show, **Space** goes to the next step. You are the jury too: in the Court step, open a pretend phone at http://127.0.0.1:41160/p?as=Ann and tap *Overcharged*. If nobody votes, the cheater keeps its deposit.

Needs Node 22, [Foundry](https://getfoundry.sh) (a local test chain) and, for the receipt program, Rust, `openssl`, `python3`, `nc` and `jq`. No account.

To run the agent: `node agent-demo.mjs https://blindrouter.qolso.com`

This is a demo with test money, not audited. The AI company still reads your chat, and on our website our own server stands in for your app. OpenRouter has no part in this project.

| | |
|---|---|
| [zktls/README.md](zktls/README.md) | Don't trust us: run the checker yourself |
| [DETAILS.md](DETAILS.md) | every step, pictures, what is real and what is a stand-in, settings, checks |
| [THREAT-MODEL.md](THREAT-MODEL.md) | who could cheat, and what stops them |
| [KLEROS.md](KLEROS.md) | the appeal, and our two cases on Kleros' public test court |
| [SPEC-C.md](SPEC-C.md) | the specification |

**Made before the hackathon** (our own kits of 25 December): `roomkit.js`, `qr.js`, `court.js`, `public/room-client.js`, `rude.js`, `kleros-kit.mts`. Everything else of ours was written on 26 and 27 December 2026, with AI coding agents. By others: TLSNotary, Kleros, Foundry, ethers.

[MIT licence](LICENSE). Code by others keeps its own.
