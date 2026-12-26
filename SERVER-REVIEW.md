# Trip server review (live demo)

This is a read-only review of the show server. A **show** is one run of the four steps: Ask, Night, Court, Ruling. A **tripwire** is the hidden one-time link inside each chat. A **proof** is the phone’s mathematical showing that the opened link was in that chat, without revealing the chat. The **test chain** is a pretend blockchain that lives only on this laptop.

The probes ran against the files as they stood at 14:05 on 26 Dec 2026, with the show on port 41220. Nothing in the existing program was edited.

## Status after this review (added by the desk, 26 Dec, about 14:40)

All three confirmed problems below are fixed, and each fix was checked by running the probe that had shown the problem.

1. **Space while chats are still sealing.** Night now waits until every chat asked so far is sealed and answered (the screen says "Sealing the last N chats"), for at most 40 seconds. The company's crawler also takes in a chat that still arrives after nightfall. `p03` now prints `missed: 0`, `p17` prints 18 of 18 caught. `node test.js` has a show for it.
2. **The company that keeps chats dies.** Its crawler's list of links (links only, no chat text) is now kept in a file in the show's temporary folder, so the restarted program still opens them. `p11` now ends with the chat caught. `node test.js` has a show for it.
3. **Double press of Space.** The big screen now treats presses less than 0.9 seconds apart as one press and ignores a held key. This is done on the screen, not in the server, so a script that drives the server directly is not slowed down.

Also from the suspected list: number 2 (a tripwire opened in the gap before the server marks a chat armed) can no longer hide a caught chat. New since the review: a question that fails on the server is tried once more, and if it still fails the phone says "That did not go through. Tap a company to send it again." instead of waiting silently.

The probes that name Cedar expect the show to be started with `KEEPER=Cedar`.

## (a) Is it safe to demo?

**No, not as it stands, if a real room is still sending questions when the presenter presses Space.** The one thing most likely to go wrong on stage is this: phones take several seconds to seal a chat (60 pretend phones needed about 17 seconds). If Space is pressed while some chats are still “sending”, the company that keeps chats only opens the links it already had. The late chats stay quiet. Those phones then say the company kept its promise, which is the opposite of the story. A careful presenter who waits until every name has left “sending” can still run the happy path: two people asked, both were caught, the jury said “broke”, each received 0.25 test ETH, and 0.5 was burned.

## (b) Confirmed problems

Ranked by how likely they are to hurt a live demo.

### 1. Space while chats are still sealing leaves those people uncaught

**What a person does.** Eighteen phones ask the company that keeps chats. As soon as the first few names appear, the presenter presses Space.

**What goes wrong.** Night starts at once. The keeper’s crawler (the part that later opens hidden links) takes a snapshot of chats it already stored, then waits 1.5 seconds. Chats that finish after that snapshot are stored, but never opened. In the 18-phone probe, 4 phones turned red and 14 stayed “armed”. After Night, an armed phone says “Your tripwire is quiet” and “[company] has kept its promise so far.” The keeper card only lists people whose link opened, so the 14 names vanish from that card. The Night step then counts those quiet chats as “proofs still on the way”, which is not true: their links were never opened.

The same miss happened with 6 phones: 1 already sealed, 5 still sending, Space, then 5 stayed quiet.

**Where.** `server.js` lines 377–381 start Night as soon as one keeper chat is armed. `company.js` lines 50–52 snapshot the kept chats at the Night cue, before the 1.5 second wait. `phone.html` lines 118–121 show the false “kept its promise” message.

**Probe.** `review/p03-space-while-sending.js` printed `missed: 5` (`Late0` … `Late4`). `review/p17-crowd-space.js` printed `phoneStates: { tripped: 4, armed: 14 }`.

**Smallest fix.** Do not leave Ask until no chat is still sending. Then, in the company, take the snapshot when the crawler actually starts, not when the cue arrives.

In `server.js`, replace the Ask branch of `next()` with:

```javascript
    if (S.step === 'ask') {
      const until = Date.now() + 30000;
      while ([...S.chats.values()].some(c => c.state === 'sending') && Date.now() < until) await sleep(50);
      if (!alive(n)) return;
      if ([...S.chats.values()].some(c => c.state === 'sending')) {
        S.note = 'Some chats are still sealing. Wait a moment, then press again.';
        return;
      }
      if (!chatsOf(S.keeper).some(c => c.state === 'armed')) await addBots(2, S.keeper);
      if (!alive(n)) return;
      S.step = 'night';
      companies[S.keeper - 1].send({ cue: 'night', after: 1500 });
```

In `company.js`, replace the Night cue with:

```javascript
  if (m.cue === 'night') {
    const n = show;
    setTimeout(() => {
      if (n !== show) return;
      const mine = kept.filter(k => k.show === show), gap = Math.min(700, 6000 / Math.max(1, mine.length));
      mine.forEach((k, i) => setTimeout(() => { if (n === show) links(k.prompt).forEach(u => open(u, NAME + 'Crawler/1.0')); }, i * gap));
    }, m.after || 0);
  }
```

On stage until that lands: wait until no card still shows a grey “sending” name, then press Space.

### 2. If the keeper company dies, Night catches nobody

**What a person does.** One phone asks Cedar and gets an answer. Cedar’s program then stops (a crash, or the laptop killing a stuck child). The server starts Cedar again. The presenter presses Space.

**What goes wrong.** The new Cedar process starts with an empty memory. The chat that was already answered is gone. Night opens no links. The phone stays armed. The big screen never names a keeper. Space then says no proof has reached the contract. The show is stuck until Reset. After Reset, a new question to Cedar worked.

**Where.** `server.js` lines 157–158 restart the company and say the kept chats are gone. Line 381 still sends the Night cue. `company.js` line 49 clears `kept` on every new show cue, including the cue sent after a restart.

**Probe.** `review/p11-company-dies.js` killed Cedar (process 71988). A new Cedar appeared (74499). After Night: `keeper: null`, `tripped: 0`, chat still `armed`. After Reset, a new Cedar chat sealed.

**Smallest fix.** If the keeper restarts during a show, do not pretend Night can still work. In the restart handler, after `kid.send({ cue: 'show', ...})`, add:

```javascript
        if (started && S && p.id === S.keeper && S.step !== 'ask') {
          S.note = 'The company that keeps chats restarted and forgot this round. Press R to start again.';
          publish();
        }
```

And in `next()`, before sending the Night cue:

```javascript
      if (!companies[S.keeper - 1] || !companies[S.keeper - 1].connected) {
        S.note = 'The company that keeps chats is not running. Press R to start again.';
        return;
      }
```

### 3. Two quick Space presses at the start of Night eat the second press

**What a person does.** One chat is sealed. The presenter taps Space twice, as people do when a key feels dead.

**What goes wrong.** The first press starts Night. Night is fast, so the “one step at a time” lock is already free. The second press is treated as “leave Night”. No proof exists yet, so the screen shows “No proof has reached the contract yet.” The show does not skip the jury. It does look as if Space failed. Two quick presses later, after proofs are in, stayed on Court and did not skip the vote.

**Where.** `server.js` lines 372–386. The lock `S.moving` only lasts while one `next()` is running. Ask → Night finishes almost at once.

**Probe.** `review/p14-ws-double-next.js` sent two Next messages on the big-screen live link. Result: `step: "night"`, `note: "No proof has reached the contract yet. Give it a few seconds."` After proofs, two more Next messages left `step: "court"`.

**Smallest fix.** After a step change, ignore Next for a short time:

```javascript
  if (!S.ready || S.moving) return;
  if (S.nextAt && Date.now() - S.nextAt < 800) return;
  S.moving = true; S.note = '';
```

and at the end of a successful step, `S.nextAt = Date.now();`. Also set `S.nextAt = 0` in `newShow()`.

## (c) Suspected, not confirmed

1. **Reset in the same moment as opening the Court.** `next()` uses the current contract address. A Reset starts a new contract. Twelve timed tries all ended on a fresh Ask step and a new chat sealed. The race is still possible if the timing is worse than these tries.
2. **A tripwire opened in the tiny gap after the chain marks the chat answered, before the server marks it armed.** `ask()` then writes `state = 'armed'` and could hide a real trip. Not triggered from outside.
3. **The host code** (the short code that lets a screen on another device press host keys) is 6 hex letters. A visitor who is not on this laptop was refused without the code. Guessing the code was not tried.
4. **The Court keeps every past case in memory.** Eight Resets did not break the show. A very long rehearsal might grow that list.
5. **`/api/state` is open to anyone who can reach the laptop.** It shows the same names and first three letters as the projector, not the full chat. A judge who opens that address sees what the room already sees. Full chat text of other people was not in the phone’s own messages.

## (d) Checked and fine

- A clean show paid 0.25 test ETH each to 2 people and burned 0.5 (`review/p21-happy-payout.js`).
- A proof that arrived after the Court opened, but before the ruling, was still paid (`review/p16-proof-during-court.js`).
- A proof still missing when the jury said “broke” is marked `late`. The phone says there is no share. It does not sit on “proving…” forever (`review/p05-late-proof.js`).
- The same phone asking twice, or two tabs, keeps the first chat only (`review/p07-late-join-double.js`).
- A phone that joins in Night, Court, or after the ruling can watch, and in Court can vote (`review/p07-late-join-double.js`).
- Long text is cut to 160 letters. Emoji, Japanese, and control characters survived sealing. A rude name became “Guest”. A huge message was refused. Wrong `provider` values were reassigned, not crashed (`review/p06-inputs.js`).
- A link typed into a chat was not fetched. The pretend companies only open tripwire addresses (`review/p06-inputs.js`, canary hits empty).
- Birch opening a link while answering was recorded as allowed, not as a broken promise (`review/p13-armed-overwrite.js`).
- A phone cannot press Next, Reset, or pretend-phones. A visitor whose browser is not “this laptop” got “Host only.” The host code was not in `/api/info`, the pages, or `/api/state` (`review/p02-host.js`).
- Before a tripwire opens, `/api/tech` has no sample, and a quiet delivery-proof file returns “not found”. Path tricks did not read `server.js` (`review/p01-privacy.js`, `review/p09-evidence.js`). After a trip, the under-the-hood page shows that opened tripwire, which is already public on the chain.
- The phone’s own messages held only that phone’s chat. Proof material arrived only after that phone’s tripwire opened.
- If the notary (the helper that signs delivery proofs) dies, new chats still seal, without a delivery proof (`review/p18-notary-dies.js`).
- If the test chain dies, it starts again with a fresh show (`review/p20-chain-dies.js`).
- Reset during sealing, and three Resets in a row, left a clean Ask step (`review/p04-two-next-and-reset.js`).
- Pages load. Fresh state has no `undefined` fields. One chat sealed in about 0.4 s. The phone’s 8 second retry only applies when the question never arrived; a chat already marked “sending” still shows “Sealing your chat” (`review/p08-pages.js`, `review/p15-crowd-seal.js`). Pixel overflow at 320 px was not re-measured in a browser in this review.

## Probe scripts

All of these were run: `review/p01-privacy.js`, `p02-host.js`, `p03-space-while-sending.js`, `p04-two-next-and-reset.js`, `p05-late-proof.js`, `p06-inputs.js`, `p07-late-join-double.js`, `p08-pages.js`, `p09-evidence.js`, `p10-double-space-court.js`, `p11-company-dies.js`, `p12-leaks.js`, `p13-armed-overwrite.js`, `p14-ws-double-next.js`, `p15-crowd-seal.js`, `p16-proof-during-court.js`, `p17-crowd-space.js`, `p18-notary-dies.js`, `p19-phone-proof-late.js`, `p20-chain-dies.js`, `p21-happy-payout.js`, with helpers in `review/lib.js`.
