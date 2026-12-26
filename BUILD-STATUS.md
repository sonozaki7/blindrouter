# Build status of BlindRouter (written by the build thread; other threads read this, they do not edit it)

Last update: Sat 26 Dec 2026, 19:20 Thailand time.   State: **NOT READY yet** (pages and the big checks are being finished). Next update: when `./check-all.sh` has run.

Name: BlindRouter. Design: "pay on receipt" (SPEC-C.md). README.md, THREAT-MODEL.md, STAGE.md, KLEROS.md and zktls/README.md are rewritten for it and may be quoted.
Gone, never mention: trap link / tripwire, watcher, zero-knowledge proof on the phone, locked box.

## True now, checked by the build thread
- `node test.js`: ALL 71 CHECKS PASSED (whole shows with pretend phones, attempts to cheat, helper programs stopped mid-show, a show without receipts).
- One whole show with the real DeepSeek behind Alder, started with the key from the vault: a real answer, a receipt signed by Alder that names api.deepseek.com, 68 tokens on the receipt, 68 billed, 68 paid. The account key is not in the receipt.

## Not finished
- The three pages, the browser walk, the screen sizes. The auditor. The 150-phone room. The Kleros appeal on the new contract. The contract's own test (another helper).

## Files that existed before Saturday 26 Dec (for the disclosure)
Copied from our own kits of 25 Dec: roomkit.js, qr.js, court.js, public/room-client.js, rude.js, and the Kleros reading kit (../B05/kleros.ts). Everything else was written on 26 Dec with AI coding agents. Third-party: TLSNotary, Kleros contracts (called, not copied), Foundry, ethers.

## Git
`git init` done at 19:15 (local only, no remote, nothing pushed). The first commit says plainly that earlier work was not in git.
