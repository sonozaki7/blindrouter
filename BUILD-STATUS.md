# Build status of BlindRouter (written by the build thread; other threads read this, they do not edit it)

Last update: Sat 26 Dec 2026, 19:43 Thailand time.   State: **READY.** `./check-all.sh` ended with EVERYTHING PASSED at 19:39, in 3 min 40 s, with nothing left running.

Design: "pay on receipt" (SPEC-C.md). README.md, THREAT-MODEL.md, STAGE.md, KLEROS.md and zktls/README.md match it and may be quoted.
Gone, never mention: trap link / tripwire, watcher, zero-knowledge proof on the phone, locked box.

## The checks (run of 19:35 to 19:39)

| Check | Result |
|---|---|
| Whole shows with pretend phones that cheat (`test.js`) | 71 of 71 |
| The contract refuses wrong or out-of-order calls (`meter-test.js`) | 179 of 179 |
| An outside auditor, and lies told to it (`audit-test.js`) | 57 of 57, 36 lies caught |
| A visitor from a public web address (`public-test.js`) | 14 of 14 |
| One receipt made and checked, forgeries refused (`zktls/run.sh`) | 24 of 24 |
| A real browser presses every button | all 59 steps |
| The appeal to Kleros on a local copy (`kleros-play.mjs`) | 29 of 29 steps |
| A full room (`fullroom.js`) | 150 phones, 0 errors |
| Cut or overlapping text at 7 widths, room of 5 and 85 on one card | 0 |
| One show with the real DeepSeek, by hand at 19:41 | works; the auditor: THE CASE HOLDS, 28 ok |

The last line of kleros-play on Meter.sol: `ALL 29 STEPS PASS: the Kleros ruling decided the deposit   (50.6 s, load 7)`
Other rulings, run once by the helper: RULING=2, ROOM=2, RULING=0, all steps pass.

The real DeepSeek show: Ann's real answer came through Alder. 85 tokens on the receipt, 85 billed, 85 paid. With REAL_MAX=1 the second person who asked for Alder went to a pretend AI, as intended.

## Start commands

Recording, no internet needed, cheater always Cedar:  `CHEAT=Cedar node server.js`   then http://127.0.0.1:41160/

With the real DeepSeek behind Alder: an AI agent starts it with the vault tool `run_with_secrets`, so that nobody sees the key:

    command  ["/usr/bin/env","CHEAT=Cedar","REAL=Alder","LAN=1","/bin/bash","<HOME>/.t3/scratch/2026-12-24-https-luma-com-oidh4wlb-think-cf9d2a98/fleet/TRIP/start-real.sh"]
    env      {"DEEPSEEK_API_KEY":"pt://Personal/API - DeepSeek/password"}

`LAN=1` lets phones on the same Wi-Fi join: only at the venue. Leave it out at home. Stop: `./start-real.sh stop`. It must say `Real AI: DeepSeek behind Alder`. At most 150 real chats per start (`REAL_MAX`).

**How long each step takes** (18 people): answers about 5 s for all (a real answer 1 to 3 s). Space: bills and objections under 1 s, "Paid" on the honest phones 3 to 4 s later. Space: court at once. Space: ruling and payout at once. With 150 people at the same moment all answers took 30 to 47 s.
A second show starts with Space or R.

`<HOME>` is `/Users/so` on the M2 and `/Users/somac` on the M1. The show for Sunday runs from the M2.

## Next steps (the work moved to the M1 on 26 Dec, about 19:45)
1. On the M1: check that nothing depends on `/Users/so`, then run the checks **one at a time** (8 GB memory), not `check-all.sh`, which runs them side by side. No Rust changes: the build cache was not copied. If `zktls/run.sh` wants to build, only the file dates differ: `touch zktls/tlsn-src/target/release/trip-zktls`.
2. On stage the appeal is `node kleros-play.mjs` (real Kleros code on a local copy; the juror is our test account). The public case 263 is a bonus: https://v2-testnet.kleros.builders/#/cases/263, opened 19:33, not drawn and not voted at 19:42.
3. If case 263 gets a ruling, add it to KLEROS.md and here.
4. On the M2 before the demo: the start command above, then STAGE.md step 2 with one real phone.

## Pictures (26 Dec, 19:41, real DeepSeek show, big screen 1920x1080)
In `stage-shots/final/`: `1-ask.png`, `2-bills.png`, `3-court.png`, `4-ruled.png`, `5-under-the-hood.png`.
Phones (780x1688): `phone-1-answer.png`, `phone-2-objection.png`, `phone-3-paid.png`, `phone-4-vote.png`, `phone-5-refund.png`.
New ones: `node stage-shots/shoot.js http://127.0.0.1:41160` against a fresh show.

## Answers to SUBMIT/NEEDS.md
- 5, 6: above. 7: `NAME` works on all three pages (default BlindRouter).
- 8: tested with fake outside requests (`public-test.js`). Host buttons refused, live link works, no chat text in /api/case or /evidence, chain and other files not reachable. **Nothing is public.** Start with `PUBLIC_URL=https://...` and point the tunnel only at the show's port. Not tested through a real Cloudflare tunnel.
- 9: `REAL_MAX` real chats per start (default 150), 160 letters in and 90 tokens out, one chat per phone and show, `MAX_PEOPLE`. No limit per visitor address: people at one venue share one address.
- 10: the line is on the phone form only when `PUBLIC_URL` is set.
- 11: measured: about 55 MB from app to router per chat (55.2 with 30 letters, 57.7 with 3,000), under 1 MB back, web connection itself 2 to 5 kB. At most 4 kB out and 8 kB back per chat.

## The real case on the public Kleros test court
Run by the thread "A standout idea for Luma" with `kleros-real.sh`. The contracts are on the public test network since about 19:33. Its state is in that thread, not here. The bill, the router and the juror in it are ours.

## Not done, or could go wrong
- No real phone and no real projector tried yet (STAGE.md, step 2).
- The money contract was not reviewed by a human expert.
- The auditor's test failed 2 of 57 once, at 19:20, while another helper was rewriting `chain/TripCourt.json`. The details of that run were lost; later runs passed.
- In one earlier run on a very busy laptop all three notaries stopped after 48 receipts. Cause unknown. One possible cause is fixed, and it has not come back in the runs since. If it happens on stage: chats go on without receipts, and R starts a fresh show with new notaries.
- The offline Kleros copy (`KLEROS_COPY=kleros-copy.json`) failed 1 of 5 runs on a busy laptop: a fallback only.

## Files that existed before Saturday 26 Dec (for the disclosure)
Copied from our own kits of 25 Dec: roomkit.js, qr.js, court.js, public/room-client.js, rude.js, kleros-kit.mts. Everything else was written on 26 Dec with AI coding agents. Third-party: TLSNotary, Kleros contracts (called, not copied), Foundry, ethers.

## Git
Local only, no remote, nothing pushed. The first commit (19:08) says plainly that earlier work was not in git.
