<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/blindrouter-wordmark-dark-page.svg">
    <img src="docs/logo/blindrouter-wordmark-light-page.svg" alt="BlindRouter" width="360">
  </picture>
</h1>

**BlindRouter is an AI routing service you don't have to trust. The code is open, so you can check that for yourself.**

1. **The service.** Pick a route, chat, get a receipt. The router cannot read the chat, and a padded bill is paid back.
2. **Open code is the proof.** Don't trust us: read the code and [run the checker yourself](zktls/README.md). [MIT licence](LICENSE).
3. **The plan: an open network.** Anyone can join as a router by putting down a deposit. That is why there is a deposit, and a [court](KLEROS.md).

![A whole show in 24 seconds: big screen and one phone. A person asks, Cedar bills 310 tokens where its receipt says 31, the phone objects, the room votes, the money comes back.](docs/show.gif)

*One show in 24 seconds (still parts cut out, scripted AI answers): people ask, the routers read 0 words, Cedar bills ten times too much, the phones object, the room rules, the money comes back.*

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

## The website

[blindrouter.qolso.com](https://blindrouter.qolso.com) works like the AI router you know: pick a model, chat, see the bill. Two columns are new: the router's **deposit** and its **record**. Next to every answer stand the bytes the router saw and the receipt. Pick Cedar to be cheated and paid back. **Credits** go into a contract by test card, test USDC or test ETH: all of it is test money.

## How it works

![Your app and the router each hold half the key. The router signs a receipt that shows only the token count. The contract pays against it, or a jury rules.](docs/how.svg)

A **router** passes your chat to an AI company (the best-known one is OpenRouter, which has no part in this project). A **token** is a piece of a word, the unit AI companies charge for. The receipt is made with [TLSNotary](https://github.com/tlsnotary/tlsn). The jury is the room, and [Kleros](KLEROS.md) on appeal.

## Run it

    git clone https://github.com/sonozaki7/blindrouter && cd blindrouter && npm install
    ./zktls/run.sh                # the receipt program: build it first, see zktls/README.md
    CHEAT=Cedar node server.js    # the website: http://127.0.0.1:41160/home   the show: http://127.0.0.1:41160/ then P and Space

Needs Node 22 and [Foundry](https://getfoundry.sh) (a local test chain). No account, no real money.

## Still trusted, and still a stand-in

- **The AI company reads your chat.** It must, to answer. The router still sees who asks, when and how much.
- **In this demo** one laptop plays the app and the routers, Cedar's cheating is scripted, and the money is test money. Alder can run on the real DeepSeek; the other AI companies are stand-ins.
- **On the website** the jury is a small program that compares the two numbers, the card is a test card no bank sees, and USDC is a play coin of our own. In the show the jury is the room, and Kleros on appeal.
- **The AI company's own count is taken as it is.** The receipt keeps the *router* honest. Next, not built yet: your app recounts the visible tokens on your own device; a speed limit flags hidden tokens billed faster than any AI can write; a public scoreboard of tokens per byte and regular test questions makes an inflating company stand out.
- **Not audited. TLSNotary is a beta version, and no human expert has reviewed our contracts.
- **Heavy:** about 55 MB between app and router for one chat.

## Details

| | |
|---|---|
| [DETAILS.md](DETAILS.md) | the steps, what is real and what is a stand-in, settings, all checks |
| [THREAT-MODEL.md](THREAT-MODEL.md) | who could cheat, and what stops them |
| [KLEROS.md](KLEROS.md) | the appeal to Kleros, and case 263 on its public test court |
| [zktls/README.md](zktls/README.md) | the shared connection and its receipt |
| [SPEC-C.md](SPEC-C.md) | the specification |

**Made before the hackathon** (our own kits of 25 December): `roomkit.js`, `qr.js`, `court.js`, `public/room-client.js`, `rude.js`, `kleros-kit.mts`. Everything else of ours was written on 26 and 27 December 2026, with AI coding agents. By others: TLSNotary, Kleros, Foundry, ethers.

Open source, [MIT licence](LICENSE). Code by others (TLSNotary, Kleros, Foundry, ethers, and the QR code maker of Project Nayuki in `qr.js`) keeps its own licence.
