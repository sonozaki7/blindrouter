# Kleros as Trip's court

**The main point:** Trip now has two looks at a case. The room votes first (as before). The losing side can appeal to Kleros, and then **the Kleros court program itself tells Trip's contract what to do with the router's deposit**. The server does not carry that ruling and could not: the contract refuses it.

A router is the middle service a person hands a chat to. Real-life example: OpenRouter. In the show the routers are Alder, Birch and Cedar. Each router locks a deposit in the contract. The AI company behind the router is the one party that must read the chat. If that AI company keeps a chat and uses it, the jury can rule that the router broke its promise. The money that moves is the router's deposit.

Checked on a local copy of the Kleros test network. Not yet done for real: that needs a test wallet, which only the owner may create (steps below). On stage the room's vote is still the default.

## Words used here

- **Kleros**: the sponsor's online jury. Random jurors vote on a question; a program on a blockchain carries out the result.
- **Contract / program**: code that lives on a blockchain and holds money by fixed rules.
- **Router**: the middle service. It cannot read the chat. It pledged a promise and a key, and it locked the deposit.
- **AI company behind the router**: the party that opens the locked box, writes the answer, and must read the words.
- **Test network** (Arbitrum Sepolia): a practice blockchain with free play money. Kleros runs a full test court there.
- **Local copy** (a "fork"): the tool `anvil` copies the test network into this laptop. Free, private, and its clock can be moved forward.
- **Juror**: someone who votes. To be picked, a juror locks up ("stakes") PNK, Kleros' juror token.
- **Appeal**: asking a second court to look again.
- **Wallet**: the app or key that holds a blockchain account and signs each action ("transaction").
- **Dry run**: asking the chain "would you accept this?" without writing anything.

## Run it

    node kleros-play.mjs                 # about 60 s, 26 steps, every step PASS. The Kleros jury agrees with the room: half the router's deposit is burned, half is paid out
    RULING=2 node kleros-play.mjs        # the Kleros jury overturns the room: the deposit stays with the router
    ROOM=2 node kleros-play.mjs          # the room says "kept", the people appeal, Kleros overturns it: they are paid
    RULING=0 node kleros-play.mjs        # the jury refuses to decide: the room's answer stands (about 25 s)
    JURY=standin node kleros-play.mjs    # faster (about 25 s): we deliver the ruling in place of the Kleros court program

    WATCH=1 node kleros-play.mjs         # see it yourself in the browser: http://127.0.0.1:41170
                                         # P = pretend phones, Space = next. After the room's vote, Space sends the appeal (about 15 s).
                                         # Then type 1, 2 or 0 in the terminal: the jury rules and the big screen shows it.

    COURT=./kleros-court.mjs node server.js     # the same show on the normal address 41160, without the helper that plays the jury

It needs the internet once per run, to copy the test network (read only, no account). The normal show (`node server.js`) is unchanged and needs no internet: there the room's vote decides.

## How it works

The jury question is: "Did Birch break its promise that nobody keeps your chat?" (or Alder, or Cedar: the router named in the case). The promise on the chain is: "Nobody keeps your chat. We cannot read it, and the AI company we send it to forgets it when the answer is sent."

| Step | Who does it | What happens on the chain |
|---|---|---|
| 1. The room votes | the phones, carried by the server | The answer is only **written down** in `chain/src/TripCourt.sol`. No money moves. |
| 2. The losing side appeals | the router if the room said "broke"; else the people whose chats were read | The jury fee is paid and a case is opened on the **real Kleros court program**. The question, the two answers and the evidence are stored there. No chat text is in it. |
| 3. The Kleros jury votes | a juror drawn at random by Kleros | Normal Kleros: evidence time, vote, appeal time. |
| 4. The ruling is carried out | anyone presses "execute" on Kleros | The Kleros court program calls `TripCourt`, which tells `Trip` the answer. Answer 1: half the router's deposit is burned (destroyed) and half is split among the people who proved a tripwire. Answer 2: the deposit stays with the router. The ruling itself pays nobody; anyone then hands out the shares. |

- If nobody appeals within the appeal time (10 minutes by default, `APPEAL_SECONDS`), anyone may carry out the room's answer.
- If the Kleros jury refuses to decide, the room's answer stands.
- After an appeal, nobody but the Kleros court program can decide the case (checked with dry runs: the server's account, a second room vote and "carry out the room's answer" are all refused).

## What is real and what is a stand-in

| Part | In this build |
|---|---|
| The Kleros court program | **Real code.** The same program as on the Kleros test network, on a local copy. |
| The contract takes the ruling from Kleros | **Real.** `kleros-play.mjs` checks that the transaction that made Trip pay was a call to the Kleros court program, sent by none of Trip's own accounts. |
| The juror | Stand-in. Our own test account, drawn by the real court program (it is the only juror in court 6). |
| The waiting times | Stand-in. 5 minutes of evidence time and 12 hours of appeal time are skipped by moving the local clock. |
| The random number for the draw | Stand-in. On the local copy we deliver it in place of the outside service (Chainlink). |
| Who appeals | Scripted. The server sends the appeal for the losing side straight after the room's vote. |
| The network | A local copy. **Nothing was sent to a real network.** |

With `JURY=standin` and with `RULING=0` the jury itself is also played by us: we act as the Kleros court program's address and deliver the ruling. The play says so on screen.

## On stage

Keep the room's vote as the show (`node server.js`): it is fast and everyone takes part. Kleros is the second look. Two honest ways to show it:

1. **Locally, live (about 1 minute):** `WATCH=1 node kleros-play.mjs`, play the show, type `1`. Say: "This is the real Kleros court code on a local copy; the juror is our test account and we moved the clock past the 12 hours."
2. **On the real Kleros court, like a cooking show:** open a case today (steps below), and on stage press the last button (`./kleros-testnet.sh finish`): one real transaction, and the router's deposit moves. Show the case page on the Kleros test court site. That run has not been done.

Do not call the room's vote "Kleros", and do not say a ruling arrived live from strangers.

## The real Kleros court: steps (owner only for the wallet)

Not done by any agent: it needs a **new test wallet**, and only the owner may create one. Everything else is prepared in `kleros-testnet.sh`, which was updated to the rewritten contract and was rehearsed from start to end on a local copy (the deposit moved to the payout address).

**Time:** in court 6 a ruling takes about 12 hours 40 minutes on the real Kleros court (5 minutes evidence, vote, then 12 hours appeal time that cannot be shortened). Building ends Sunday 08:00 Thailand time, so **open the case by about Saturday 19:00**. Later than that, it will not be finished for the demo; then show way 1 above and the open case's page.

1. **Owner:** create a new wallet used only for this hackathon, with two accounts: "asker" and "juror". Never a wallet that holds real money. Keep its key in the password vault, not in a file.
2. **Owner:** get free test ETH for both accounts from an Arbitrum Sepolia faucet (a page that gives out free test money). 0.01 each is plenty. Some faucets ask for a sign-up, which is why this is the owner's step.
3. Juror account, once (takes free test PNK from Kleros' faucet and stakes 5,000 in court 6):

       REAL=yes RPC=https://sepolia-rollup.arbitrum.io/rpc JUROR=<juror address> JUROR_OPTS="<wallet options>" ./kleros-testnet.sh juror

4. Open the case (7 small transactions: Trip and its court, a deposit of 0.001 test ETH, one sealed chat with a real proof, the first answer, the appeal). It prints the case number and its page:

       REAL=yes RPC=https://sepolia-rollup.arbitrum.io/rpc ASKER=<asker address> ASKER_OPTS="<wallet options>" ./kleros-testnet.sh open

5. Wait for the draw (Kleros' own helper usually draws within about 35 minutes; `./kleros-testnet.sh draw` helps it along), then after 5 minutes vote: `./kleros-testnet.sh vote 1` (same `REAL`, `RPC`, `ASKER_OPTS` and `JUROR_OPTS` as above).
6. 12 hours later: `./kleros-testnet.sh finish`. The Kleros court carries out its ruling. After a "broke" ruling, half of the 0.001 test ETH is burned and half goes to the payout address. `./kleros-testnet.sh status` shows the stage at any time.

"Wallet options" are the usual options of the tool `cast` for signing, for example `--account trip-asker` after `cast wallet import trip-asker --interactive`. The script writes no key anywhere; it keeps only addresses and the case number in `kleros-testnet.state`.

The script refuses every chain except a local copy and (only with `REAL=yes`) the public Kleros test network. It cannot touch a main network.

## Not checked

- **Nothing was sent to the real Kleros court.** Steps 3 to 6 ran only on a local copy, where the draw and the clock were helped along.
- How the case looks on the Kleros court website. We send no rules file ("policy") for jurors; the chain accepts that, the page may look bare. (`../B05/TOMORROW.md` has the detail.)
- Whether Kleros' own helper draws the juror in time on the real Kleros court, and the Kleros faucet for test PNK, today.
- A full show with phones against the real Kleros court is not built: the server signs with the local chain's built-in test accounts only. The script runs one sample case from the command line.
- `TripCourt.sol` is about 100 lines and was reviewed by nobody else. It is for a demo, not for real money. The jury fee is not paid back to the side that wins. The main contract `Trip.sol` was reviewed by a second AI model (`CONTRACT-REVIEW.md`); no human expert reviewed it. The contract did not change in the evening rebuild.
- The appeal is sent by the server for the losing side. In the real thing each side would send its own.
- A silent court still favours the router: if the court never answers, the case can lapse as "not proven". See `THREAT-MODEL.md`.
