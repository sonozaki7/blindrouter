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

1. Your app and the router hold one secure connection to the AI company together, with the key cut in two. The router carries the chat and cannot read it.
2. The router signs a receipt: how much you used, never what you said.
3. It is paid only against that receipt. If it bills more, it loses its deposit and you get your money back (a jury decides; [Kleros](KLEROS.md), an online jury, on appeal).

A **router** is a company that passes your chat to an AI company; a **token** is a piece of a word, the unit AI companies charge for. Alder, Birch and Cedar are example routers in the demo.

**The plan, not built yet:** an open network where anyone can join as a router by putting down a deposit.

## The same idea in other fields

Only the first has a small working demo; the others are ideas. The trick is general: a middleman carries private data, cannot read it, and is paid by use against a receipt that shows how much and never what.

- **AI agents** (programs that act for you). They start to spend money by themselves, and at thousands of small paid calls nobody reads the invoices. With a receipt per call, a program can check every bill, object by itself and be paid back from the deposit. [Watch one do it](https://blindrouter.qolso.com/agent), with the real [Kleros](KLEROS.md) court program on a local copy as the judge, or run it: `node agent-demo.mjs https://blindrouter.qolso.com`
- **Health and longevity.** Health questions are among the most private things people ask an AI, and a leak cannot be undone. A health app could bill by use without ever holding the medical text: the one who knows your name never sees your question.
- **Help paid by an employer.** A company pays for a legal or mental-health chatbot for its staff. It would see the bill, never the chats.
- **Any service sold by use through a reseller** (search, translation, speech to text, maps). Today you take the reseller's count on trust. The receipt would stop it from padding the bill.

In all of these the service at the end still reads the request. BlindRouter removes one reader, the middleman, and makes the bill checkable.

For the reader at the end there is the **sealed chip**: a computer part that even its owner cannot look into, and that signs which program runs inside. The example router Birch shows that check: your browser refuses to send a word without a good proof. The chip is a stand-in, our own server signs in its place ([try it](https://blindrouter.qolso.com/model?r=2)).

## Run it

    git clone https://github.com/sonozaki7/blindrouter && cd blindrouter && npm install
    ./zktls/run.sh                # the receipt program: build it first, see zktls/README.md
    CHEAT=Cedar node server.js    # the website: http://127.0.0.1:41160/home   the show: http://127.0.0.1:41160/ then P and Space

In the show, **Space** goes to the next step. You are the jury too: in the Court step, open a pretend phone at http://127.0.0.1:41160/p?as=Ann and tap *Overcharged*. If nobody votes, the cheater keeps its deposit.

Needs Node 22, [Foundry](https://getfoundry.sh) (a local test chain) and, for the receipt program, Rust, `openssl`, `python3`, `nc` and `jq`. No account.

Demo with test money, not audited, and the AI company still reads your chat (the sealed chip is a stand-in): more in [DETAILS.md](DETAILS.md) and [THREAT-MODEL.md](THREAT-MODEL.md). OpenRouter has no part in this project.

| | |
|---|---|
| [zktls/README.md](zktls/README.md) | Don't trust us: run the checker yourself |
| [DETAILS.md](DETAILS.md) | every step, pictures, what is real and what is a stand-in, settings, checks |
| [THREAT-MODEL.md](THREAT-MODEL.md) | who could cheat, and what stops them |
| [KLEROS.md](KLEROS.md) | the appeal, and our case 263, decided on Kleros' public test court |
| [SPEC-C.md](SPEC-C.md) | the specification |

**Made before the hackathon** (our own kits of 25 December): `roomkit.js`, `qr.js`, `court.js`, `public/room-client.js`, `rude.js`, `kleros-kit.mts`. Everything else of ours was written on 26 and 27 December 2026, with AI coding agents. By others: TLSNotary, Kleros, Foundry, ethers.

[MIT licence](LICENSE). Code by others keeps its own.
