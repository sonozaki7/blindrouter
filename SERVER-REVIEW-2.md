# Trip server review, round 2

This is a second read-only review of the live demo. It looks only at the code written after the first review. A **show** is one run of Ask, Night, Court, Ruling. A **tripwire** is the hidden one-time link in each chat. The **keeper** is the pretend company that keeps chats (Cedar in these probes). The probes ran on 26 Dec 2026 against a private copy of the show on port 41220. Nothing in the existing program was edited.

## (1) Verdict

The three fixes from the first review do the job they were written for. Night waits until chats finish sealing. If the keeper’s program is stopped, the restarted program still opens the links it had kept. A double tap of Space on the big screen counts once. A careful presenter can run the happy path. The new code is **not yet safe to demo without care**, because two new mistakes can spoil a live round: one tap of R, then Space, then one more R throws the Night round away; and a phone whose question fails after more than 8 seconds never sees “That did not go through…”. Start over also leaves that fail line on the phone, and a second fail in the next show stays silent.

## (2) Confirmed problems

Worst first.

### 1. R, then Space, then one R throws the Night round away

**What a person does.** Someone has asked a question. The presenter taps R by mistake, sees “Start over and lose this round? Press R again.”, then taps Space to carry on. Night starts. Within 3 seconds the presenter taps R once more, perhaps because the screen still says to press R again.

**What goes wrong.** Space does start Night, but the “press R again” line stays on the screen. The 3 second confirm window is still open. One tap of R then starts a new show at once. The Night round is gone. In the probe, show 28 went from Night with 1 chat to a fresh Ask with 0 chats.

**Where.** `public/screen.html` lines 206 (`go` does not cancel the confirm), 212–215 (`again` keeps `sureUntil` across steps), and 306 (the confirm line wins over the real note).

**Probe.** `review/q09-screen-keys.js` printed, after R once then Space: `screenNote: "Start over and lose this round? Press R again."` with `step: "night"`. `review/q13-r-then-space-then-r.js` then printed `"wiped": true`, show 28 → 29, `asked: 0`.

**Smallest fix.** Cancel the confirm when the show moves on:

```javascript
  function go() { var now = Date.now(); if (now - lastGo < 900) return; lastGo = now; sureUntil = 0; room.send({ t: 'next' }); }
```

And in `again()`, treat a step change as a fresh first press:

```javascript
    var risky = now && now.asked > 0 && now.step !== 'ruled';
    if (risky && (Date.now() > sureUntil || again.step !== now.step)) { again.step = now.step; sureUntil = Date.now() + 3000; $('note').textContent = 'Start over and lose this round? Press R again.'; setTimeout(function () { if (now && Date.now() >= sureUntil) $('note').textContent = now.note || ''; }, 3100); return; }
```

### 2. A slow fail never shows “That did not go through”

**What a person does.** Cedar’s program is frozen (it is alive but does not answer). The person asks Cedar. The phone says “Sealing your chat” for about 22 seconds.

**What goes wrong.** The server does mark the question as failed, and `mine` holds `{ failed: 1 }`. The phone then shows the ask form again with **no** fail line. The person is not told to tap again. The same phone can ask again, and Alder and Birch still answer in under a second. If the fail happens in under 8 seconds (Cedar stopped and restarted), the fail line **does** appear.

The cause is the order of two checks. After 8 seconds the phone first decides “the question did not arrive” and sets `sent = false`. The new fail check then requires `sent` to still be true, so it never runs. A frozen company takes about 22 seconds to fail (the proof program waits 10 seconds, then the plain request waits 6 seconds), so this is the hang the fail line was added for.

**Where.** `public/phone.html` lines 178–179. `server.js` `deliver()` lines 196 and 205 set the 10 s and 6 s limits; `ask()` lines 282–301 set `S.failed`.

**Probe.** `review/q07-sigstop-fail.js` printed `failMs: 22103`, `failMine: { failed: 1 }`, other companies armed in 667 ms. `review/q14-phone-fail-timeline.js` printed sealing at 4 ms, then at 22401 ms the form with no fail line. `review/q15-fast-fail-ui.js` printed `sawOops: true` at 1446 ms.

**Smallest fix.** Honour the fail before the 8 second “did not arrive” rule:

```javascript
    if (sent && !chat && mine.failed && mine.failed !== failSeen) { failSeen = mine.failed; sent = false; oops = true; }
    else if (sent && !chat && Date.now() - sentAt > 8000) sent = false;
```

### 3. Start over leaves the fail line, and a second fail in the next show is silent

**What a person does.** A question fails quickly, the phone shows “That did not go through…”. The presenter starts over. The same phone asks in the new show and that question fails too.

**What goes wrong.** After Start over, the new show’s form still says “That did not go through. Tap a company to send it again.” even though nobody has asked yet. On the second fail, the server again sets `failed: 1`. The phone remembers `failSeen = 1` from the last show, so `mine.failed !== failSeen` is false. The phone sits on “Sealing your chat”, then after 8 seconds shows the form with no fail line.

**Where.** `public/phone.html` line 89 clears `sent` and `draft` on a new show, but not `failSeen` or `oops`. Line 179 compares `mine.failed` with the leftover `failSeen`.

**Probe.** `review/q16-failseen-reset.js` and `review/q17-failseen-mine.js`. After reset, q17 printed the fail line still on the form. After the second fail, `mine.failed` was 1, the phone showed “Sealing your chat”, then later the form **without** the fail line.

**Smallest fix.** On a new show, forget the last fail:

```javascript
      if (t && was && t.show !== was) { sent = false; draft = ''; proofNote = ''; failSeen = 0; oops = false; }
```

## (3) Suspected, not confirmed

1. **One broken line in the keeper’s list file wipes every saved link.** `listed()` in `company.js` line 27 wraps the whole file in one `try`. If `JSON.parse` fails on one line, it returns `[]`, and the next show cue can empty the file. A stop in the middle of a write could do that. Not triggered.
2. **Night still starts if chats are sealing after 40 seconds.** `next()` waits at most 40 seconds, then continues even if some chats are still `sending`. Sixty phones finished in about 12 seconds, so the cut-off was not hit. A late chat can still be crawled after Night, so this may be harmless.
3. **The extra delivery try is skipped if the first try took more than 3 seconds**, including time spent waiting in the proof queue. A crowd of 12 plus a keeper stop still sealed every chat (`review/q11-retry-window.js`). A slower laptop might miss the retry.
4. **A failed question still leaves a seal on the chain with no answer.** After the freeze probe, Cedar had 2 seals and 1 answer. `node audit.js` still ended with `CASE HOLDS`. A later Night did not treat that leftover seal as a catch.

## (4) Scenarios a to j

- **a. passed** (`q01-night-kill.js`): Cedar stopped during Night with 10 kept chats; all 10 caught; 10 unique names; `CASE HOLDS: 96 checks, 0 failed`.
- **b. passed** (`q02-double-kill-ask.js`): Cedar stopped twice during Ask; after Night, 4 of 4 chats caught, including one asked after the second restart.
- **c. passed** (`q03-reset-old-links.js`): after reset the list file was empty; the new show opened only the new link; the old name was not on the card.
- **d. passed** (`q04-list-privacy.js`): `Cedar.list` held only `show` and tripwire links; no chat words. The file is `Cedar.list`, not `cedar.list`.
- **e. passed** (`q05-sixty-space.js`): 60 phones, Space after 1 s; note “Sealing the last N chats…” counted down and cleared; Night waited about 11.5 s; 60 of 60 caught.
- **f. passed** (`q06-wait-interrupt.js`): a second Space during the wait was ignored; a new phone asking during the wait was caught (41 of 41); a reset during the wait left a clean Ask and a new chat sealed.
- **g. passed** (`q07-sigstop-fail.js`): fail after 22103 ms; `mine` = `{ failed: 1 }`; same phone asked again; Alder and Birch still worked; after thaw, Cedar had a seal with no answer; later `CASE HOLDS`. The phone fail line for this slow fail is problem 2.
- **h. passed** (`q08-failed-then-space.js`): with one failed chat already gone from the board, Space started Night in 3 ms, not 40 s.
- **i. failed** (`q09-screen-keys.js`, `q13-r-then-space-then-r.js`): double Space and held Space stayed on Night; R once then 4 s did not reset; R twice did reset. R once then Space started Night but left the confirm line, and one later R wiped the round (problem 1).
- **j. failed** (`q10`, `q14`–`q17`, `q12`): SIGTERM removed the temp folder `trip-…`. The fail line and `failSeen` bugs in problems 2 and 3 showed up here. The sealing note in (e) did clear.

## (5) What I could not check

- A real phone on Wi-Fi (`--lan` was not used).
- `./check-all.sh`, `node fullroom.js`, `node contract-test.js`, `node kleros-play.mjs`.
- A torn write of the list file, and the 40 second Night cut-off.
- Ctrl+C from a real keyboard; SIGTERM was used and did remove the temp folder.
- `node test.js` was run and printed `ALL 41 CHECKS PASSED`. That suite does not cover the three problems above.

Probes written for this round: `review/q01-night-kill.js` through `review/q17-failseen-mine.js`.
