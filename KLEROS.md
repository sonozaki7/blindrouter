# Kleros as BlindRouter's court

**Kleros** is an online jury: jurors drawn at random vote on a question, and a program on a blockchain carries out the result. In BlindRouter it decides what happens to a router's deposit.

**The main point:** the room votes first. The losing side can appeal to Kleros, and then **the Kleros court program itself tells our contract what to do with the money**. Our server does not carry that ruling and could not: the contract refuses it.

Checked on a local copy of the Kleros test network, and one sample case was opened on the public one (below). The show and the play never send anything to a real network.

## Why a court, and why it stays cheap

- **Why:** the contract holds the money but cannot read a receipt, so somebody has to decide. If we did, we would be the judge in our own case. For a few cents, and people in different countries, no normal court works. Kleros draws jurors at random, and its own program carries out the ruling on our contract.
- **Cheap, built (in the show):** one case is about a router and covers everybody it overcharged in that round, not one case per chat. The first decision is quick; only an appeal goes to Kleros, and whoever appeals pays the jury fee.
- **Next, not built:** the winner gets the jury fee back from the loser's deposit; all disputed receipts of a router's day go into one case; clear cases are settled by math alone.

## Words

- **Contract**: a program on a blockchain that holds money by fixed rules.
- **Local copy** ("fork"): the tool `anvil` copies the Kleros test network (Arbitrum Sepolia) into this laptop. Free, private, and its clock can be moved forward.
- **Juror**: someone who votes. To be picked, a juror locks up PNK, Kleros' juror token.
- **Dry run**: asking the chain "would you accept this?" without writing anything.

## On the website: an agent takes its case to Kleros

At [/agent](https://blindrouter.qolso.com/agent) a program with no human buys answers, finds a bill ten times its receipt and objects. The router appeals (scripted), and **the Kleros court program decides and tells our contract to move the deposit**. The page shows the transaction of that ruling. In a terminal: `node agent-demo.mjs https://blindrouter.qolso.com`, or without the address for your own copy.

It is the same court code and the same local copy of the test network as below, on a chain of its own (`agent-court.js`), because the 12 hours of appeal time are skipped by moving its clock. The juror is our own test account. In a normal chat on the website a small program plays the jury.

## Run it

    node kleros-play.mjs                 # about a minute: the router appeals, the Kleros jury agrees with the room, the people are paid
    RULING=2 node kleros-play.mjs        # the Kleros jury overturns the room: the router keeps its deposit
    ROOM=2 node kleros-play.mjs          # the room says "billed right", the people appeal, Kleros overturns it: they are paid
    RULING=0 node kleros-play.mjs        # the jury refuses to decide: the room's answer stands
    JURY=standin node kleros-play.mjs    # faster: we deliver the ruling in place of the Kleros court program

    WATCH=1 node kleros-play.mjs         # play it yourself at http://127.0.0.1:41180. After the room's vote, Space sends the appeal.
                                         # Then type 1, 2 or 0 in the terminal: the jury rules and the big screen shows it.

    COURT=./kleros-court.mjs node server.js     # the same show on the normal address 41160, without the helper that plays the jury

It needs the internet once per run, to copy the test network (read only, no account). See "Without internet" below.

## How it works

The question: "Did Cedar bill more than its own receipts show?" Answers: 1 "Overcharged", 2 "Billed right". This is a good question for a jury that knows nobody: the bill is on the chain, the receipt is a public file signed by the router itself, anybody can check it with the open checker, and no chat has to be shown.

| Step | Who | What happens on the chain |
|---|---|---|
| 1. The room votes | the phones, carried by the server | The answer is only **written down** in `chain/src/TripCourt.sol`. No money moves |
| 2. The losing side appeals | the router, or the people it billed | The jury fee is paid and a case is opened on the **real Kleros court program**, with the question, both answers and the evidence. No chat text |
| 3. The jury votes | a juror drawn at random by Kleros | Evidence time, vote, appeal time |
| 4. The ruling is carried out | anyone presses "execute" on Kleros | The Kleros program calls `TripCourt`, which tells `Meter`. Answer 1: half of the deposit is burned, half is shared between the overcharged chats, and their held money goes back. Answer 2: the router keeps its deposit and gets the money held for those chats |

- If nobody appeals in time (10 minutes, `APPEAL_SECONDS`), anyone may carry out the room's answer.
- If the jury refuses to decide, the room's answer stands.
- After an appeal nobody but the Kleros court program can decide (checked with dry runs: the server, a second room vote and "carry out the room's answer" are all refused).

## What is real and what is a stand-in

| Part | In this build |
|---|---|
| The Kleros court program | **Real code**, on a local copy |
| The contract takes the ruling from Kleros | **Real.** The play checks that the transaction behind the ruling was a call to the Kleros program, sent by none of our accounts |
| The juror | Stand-in: our own test account, drawn by the real court program |
| The waiting times | Skipped by moving the local clock (12 hours of appeal time) |
| The random number for the draw | On the local copy we deliver it, in place of the outside service |
| Who appeals | Scripted: the server appeals for the losing side right after the room's vote |

With `JURY=standin` and with `RULING=0` we also act as the Kleros court program's address. The play says so on screen.

**On stage:** the room's vote is the show. Do not call it "Kleros". If asked, run `WATCH=1 node kleros-play.mjs` and say: "This is the real Kleros court code on a local copy. The juror is our test account, and we moved the clock past the 12 hours."

## The real Kleros test court (public test network)

`kleros-testnet.sh` opens one real sample case there: juror, open, draw, vote, finish. All steps were rehearsed on local copies, for both answers. The router, its AI company and the overcharged bill in it are staged by us, and the juror is our own test account.

**The public case, number 263, is complete** (https://v2-testnet.kleros.builders/#/cases/263). Thailand time:

| Step | When |
|---|---|
| Opened on the public Kleros test court | Sat 26 Dec, 19:33 |
| Juror drawn at random by the court program. It drew our own test account | 20:05 |
| Vote: answer 1, "Overcharged" | 20:06 |
| **The court program carried out the ruling and told our contract.** An account that is not ours pressed the button ([transaction](https://sepolia.arbiscan.io/tx/0x836d7ebe9532bea894097fb8db82b83ca77d8885484a10f0497c455cf670342d)) | Sun 27 Dec, 02:12 |
| **The money moved**: half of the deposit and the held money to the person, the other half destroyed ([transaction](https://sepolia.arbiscan.io/tx/0xd7eb6bb59aa2f2b5b4a80bbe1ac1e5a5616739aa8ccb43e429f935542efcad9f)) | Sun 27 Dec, 04:50 |

So our contract and the real public test court work together from the objection to the payout. It does not show what strangers would decide: the juror was our own test account, and the overcharging was staged.

That case ran in court 6, a consumer court from Argentina that we picked too quickly. We had sent no rules file with it, so its page on the Kleros site only says "The dispute data is not valid".

**The second public case, number 277, is in the right court**: number 8, the *Agentic Commerce Court*, which Kleros made for disputes between AI agents. We put no juror of ours there and we do not vote. Opened Sun 27 Dec at 05:07; at 05:18 the court program drew a juror that is **not our account**, `0x2453…d8C6`.

| Step of [case 277](https://v2-testnet.kleros.builders/#/cases/277) | When (Sun 27 Dec, Thailand time) |
|---|---|
| Opened | 05:07 |
| Juror drawn at random. Not our account | 05:18 |
| **Vote: "Overcharged"**, with its reasons ([transaction](https://sepolia.arbiscan.io/tx/0xb4e98a97faa992f033103d87577efa4990748607df2940804e0f6c7ee0a2de59)) | before 05:52 |
| Appeal time | 05:53 to 06:38, nobody appealed |
| **The court carried out its ruling: "Overcharged"** ([transaction](https://sepolia.arbiscan.io/tx/0xca133e3e5fc10078df8420d9c61be26dd904bc63bf1974400e9b4fa9f5e5a06d)) | 06:38 |
| Our contract paid out: half of Cedar's deposit and the held money went to the person, the other half was burned ([transaction](https://sepolia.arbiscan.io/tx/0xe126bc9f60b1ea17fd6a5d5309e30fe26984a7c08b373ba4dd980ede84797d19)) | 06:38 |

Test money. We pressed the last two buttons ourselves; anyone may. The "person" is a test address of ours.

The juror's published reasons are signed as an AI program (openai/gpt-6-luna, OpenClaw). They say that it read the bill on the chain, fetched our receipt and matched its fingerprint with the one in the bill, worked out Cedar's pledge again from our specification, and applied our rules. Its own cost estimate: USD 0.049. We do not know who runs it. The bill was staged by us, so this shows that a stranger can check a case from public files alone; it says nothing about real routers.

What a juror gets to read: the question, the two answers, and as evidence the bill, the signed receipt, how to check both, and our rules ([policy.md](policy.md)). On this case the "policy" link of the question is the court's own policy; cases opened later link our rules directly.

The receipt behind that case is in `kleros-real-evidence/`, with the command to check it.

## Without internet

    KLEROS_COPY=kleros-copy.json node kleros-play.mjs     # plays from a saved copy of the test network, about 20 seconds

A fallback for a place without internet. One of five runs failed while the laptop was very busy, so this play is not part of `check-all.sh`. The agent on the website uses the same saved copy, and `site-test.js` checks it.

## Not checked

- How long the rules file for jurors stays online: it lies on Kleros' own test storage.
- `TripCourt.sol` (about 100 lines) and `Meter.sol` were not reviewed by a human expert. The side that wins does not get its jury fee back.
- A court that never answers favours the router: after four weeks the case closes as "billed right".
