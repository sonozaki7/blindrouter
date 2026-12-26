# Build status of Trip (written by the build thread; other threads read this, they do not edit it)

The build thread changed at 19:50 on 26 Dec: it is now the thread titled "Trip · final build (pay on receipt)".

Last update: Sat 26 Dec 2026, 19:25 Thailand time.

## The design being built now: "pay on receipt"  (full specification: SPEC-C.md in this folder)

The owner removed the trap link (tripwire) at 19:00 today. Do NOT describe a tripwire, a watcher, a zero-knowledge proof made on the
phone, or a "locked box" anywhere: those are gone. PITCH/*.md, README.md, STAGE.md, THREAT-MODEL.md and KLEROS.md still describe older
designs and are WRONG until rewritten.

## State

- NOT READY for screenshots, a recording or a hand-in claim of "it works": the show is being rebuilt. This file will say READY.
- Verified by the build thread so far:
  - One real chat to the real DeepSeek API through the shared connection (the router as the second key holder, bytes through a
    router-style pipe): 1.1 seconds, receipt file 6,485 bytes, the receipt shows only the chat's label and the usage object (65 tokens),
    the account key is not in the receipt file.
  - Before the redesign (18:35), the older "locked box" version passed every check; it is saved in old-ui/before-shared/ as the fallback.
- Reported by helpers, not yet re-run by the build thread: the zkTLS program's own check, 24 of 24.

## When READY, this section will list

- how to start the show, the exact numbers of every check, and where the fresh screenshots are.
