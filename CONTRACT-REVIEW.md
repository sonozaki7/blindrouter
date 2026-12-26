# Review of the Trip contract

This note is about `chain/src/Trip.sol`, the small program that holds a pretend company's test deposit. A **contract** here means a program that lives on a **chain** (a shared ledger). A **deposit** is the test money the company locks as a promise. A **tripwire** is a one-time secret number hidden as a web link in a chat. A **fingerprint** is a short code that stands for a sealed chat without showing the chat. A **lock** is a fingerprint of the tripwire, so the chain can later check that a reported tripwire is the right one. A **claim** is a person saying "that opened tripwire belongs to my chat, pay this address", backed by a **zero-knowledge proof** (a proof that a statement is true without showing the chat). The **court** is the trusted account that says whether the promise was broken. **Gas** is the fee-like cost of work on the chain. A call is **refused** when the contract stops and undoes the change, usually with a short reason such as `"only courier"`.

The tests ran only on a local test chain on this computer. Nothing was deployed to a public network. This review was updated on 26 Dec after `Trip.sol` was changed.

## (a) Result

The contract still refuses the wrong and out-of-order calls that the demo depends on. After the 26 Dec changes, a company with a 1,000-second keep promise cannot take its deposit back at +100 seconds or at +1,099 seconds, and can take it back at +1,100 seconds. A tripwire that goes off during that longer wait can still be claimed, judged, and paid. A silent court no longer freezes the deposit forever: after four exit delays anyone can close the case as "not proven". An owner that cannot receive money can send the deposit to another address. After a "broken" ruling, half the deposit is burned and only the other half is split. A company that made 8 pretend claims next to 2 real ones got back 0.4 test ETH of a 1 test ETH deposit, which is at most half. After every scenario, the money in the contract still matched the deposits still locked, plus unpaid shares, plus any burn not yet sent. One ruling with 200 people still cost the same as a ruling with 1 person.

The three earlier holes are fixed for the path the tests first found. Two holes from the leave-and-lapse changes remain. The burn stops a company from winning its whole deposit back with pretend users, but it does not stop those pretend claims from thinning the real people's half.

## (b) Real problems, worst first

### Fixed on 26 Dec: 1. A company could take its deposit back while old chats were still inside the promised keep time

**What was wrong.** Take-back waited only `exitDelay`. A company that promised 1,000 seconds could leave, wait 100 seconds, and take the money while the keep time was still running.

**What changed.** `leave` now announces `leaveAt + keepSeconds + exitDelay` (lines 209–213). `takeBackTo` refuses until that later time (line 220). `takeBack` is now just `takeBackTo` to the owner (line 215).

**Cases that now prove it.** With keep 1,000 and exit delay 100, take-back is refused at +100 seconds and at +1,099 seconds, including take-back to another address. Take-back works at +1,100 seconds and the owner receives the deposit. A tripwire that goes off after the keep time, still during the longer wait, can be claimed, judged, and paid. The leaving record names the later free time.

**What this fix does not cover.** See new problem 1 below: the wait starts at leaving, not at each chat's answer.

### Fixed on 26 Dec: 2. If the court never ruled, the deposit could stay locked with no way out

**What was wrong.** Only the court could end a case. If it never did, the company could not leave and nobody could move the deposit.

**What changed.** `openCase` now records `caseAt` (line 149). New `lapse` (lines 198–205): after `4 * exitDelay` with no ruling, anyone can close the case as "not proven". Status goes back to good, claims are dropped, the round goes up, and the contract writes `Lapsed` and a not-proven `Ruled` record.

**Cases that now prove it.** `lapse` is refused when there is no open case, and refused one second before four exit delays, including when the company owner tries. At that time anyone can call it. Afterwards the company can leave and take the deposit back. The dropped chat cannot be claimed again. `rule` after `lapse` is refused with `"no open case"`. `lapse` twice is refused. A new tripwire in the new round can still be claimed, judged, and paid. Opening a case records the open time.

**What this fix does not cover.** See new problem 2 below: the company can call `lapse` itself and keep the deposit.

### Fixed on 26 Dec: 3. If the company owner could not receive money, the deposit could stay locked after leaving

**What was wrong.** Take-back always sent the money to the owner address. If that address refused money, take-back failed and the deposit stayed locked.

**What changed.** New `takeBackTo(id, to)` (lines 217–228) lets the owner name another address. The zero address is refused. If the named address refuses money, the whole call is undone.

**Cases that now prove it.** Take-back to another address by someone who is not the owner is refused. Take-back to the zero address is refused and the deposit stays put. Take-back to an address that refuses money is refused and leaves everything unchanged. An owner program that cannot receive money can still send the deposit to another address. An owner that calls `takeBackTo` or `pay` again while receiving the money gets nothing extra. The money check still holds.

Take-back to the owner itself still fails if that owner cannot receive money. That is now only a leftover of the old path; the owner can use `takeBackTo`.

### Fixed on 26 Dec, after this review: New 1. The longer wait could be skipped by answering a chat after the company says it is leaving

**The fix (by the desk, after reading this finding).** The contract now remembers when each company's newest chat was answered (`lastAnswerAt`). The exit wait counts from the later of two moments: leaving, and that newest answer. The test that showed the gap now shows the opposite: take-back at leave + keep + exit is refused as "too early", the late-answered chat is caught and claimed, and the open claim blocks take-back. What follows is the finding as first written.

**What goes wrong.** The new wait is `leaveAt + keepSeconds + exitDelay`. The keep clock of a chat starts when that chat is marked answered, which can happen after leaving. The test sealed a chat, left, waited 200 seconds, then marked the chat answered, then jumped to leave-time plus 1,100 seconds. Take-back succeeded. The chat's own keep time still had about 100 seconds left, and would have ended after take-back. Later the tripwire could be reported, but the claim was refused with `"case closed"`.

The same gap exists if a chat is sealed and never answered before take-back. After the deposit is gone, the courier can still mark it answered, the keep clock starts, and a later claim is closed.

**Who gains or loses.** The company gets the deposit back while a chat it already had can still be inside the promised keep time. The person whose chat was kept cannot be paid.

**Exact lines.** Line 220 waits from `leaveAt`, not from each chat's `answeredAt`. Line 97 lets `answered` run after leaving, because it does not check `leaveAt`. Line 137 then refuses claims once the company has left.

**Smallest fix.** Refuse take-back while any sealed chat of that company is unanswered, or while any answered chat is still inside `answeredAt + keepSeconds`. Counting the wait from the later of leaving and the last answer would also close the tested hole.

### Kept as a stated design limit: New 2. The company can use `lapse` to escape a silent case and keep the deposit

**Decision (by the desk).** Not changed. A silent court favours the company, and THREAT-MODEL.md now says so in those words. The other choice, paying out with no ruling, would let anyone drain a deposit by filing claims in front of a court that is switched off. What follows is the finding as first written.

**What goes wrong.** `lapse` may be called by anyone, including the company owner. It always treats silence as "not proven". The test had the company itself call `lapse` after the wait; the claims were dropped and the deposit stayed with the company. After that the company can leave and take the money. If the court was slow rather than absent, people who had already proved a tripwire lose their claims.

The longer wait cannot be skipped by `lapse`: `lapse` only works while a case is open, and take-back still needs the keep-plus-exit wait and zero claims. The escape is the dropped claims, not a shorter clock.

**Who gains or loses.** The company keeps the deposit. The people who proved tripwires lose the claims they already made. A court that needs more than four exit delays cannot finish the case.

**Exact lines.** Line 198 lets anyone call `lapse`. Lines 202–204 drop the claims and set status back to good. Nothing stops the owner from being the caller.

**Smallest fix.** If silence must favour the people who proved a tripwire, make `lapse` pay them, or refuse `lapse` from the company owner. If silence must favour the company, say so in the demo text, and give the court a clear deadline shorter than the time a real case needs.

### Open design limit, left as documented: 4. A payout address that always refuses money leaves that share stuck

**What goes wrong.** After a "broken" ruling, `pay` tries to send each share. If an address refuses the money, that person stays unpaid and is not marked paid, and the others still get paid. The unpaid share stays in the contract. The winner cannot name a new address, because the payout address was chosen inside the proof.

**Who gains or loses.** The person who proved the tripwire loses their share if they named an address that cannot receive money. The other winners are not blocked.

**Exact lines.** Lines 186–193.

This was left open on purpose on 26 Dec.

### Open design limit, left as documented: 5. A claim that arrives after a "broken" ruling is shut out

**What goes wrong.** Claims stay open the whole time the case is in court. After the court rules "broken", a new claim is refused with `"case closed"`. If the ruling lands first, a person who already had a valid proof can miss the payout.

**Who gains or loses.** The late claimer loses a share. The people who claimed in time split the unburned half.

**Exact lines.** Line 137 allows claims only while the company is good or in court. Line 164 sets status to broken.

This was left open on purpose on 26 Dec.

### Burn on 26 Dec: half the deposit is destroyed after a "broken" ruling

**What it does.** After the court says the promise was broken, `rule` sets aside half the deposit to be burned (lines 165–167). The first `pay` call sends that half to `0x000000000000000000000000000000000000dEaD`, an address nobody is meant to control, and writes a `Burned` record (lines 179–183). The other half is split as before. The tests confirmed: `pay(id, 0, 0)` burns and pays nobody; later `pay` calls do not burn again; 1 wei, 3 wei, and 1 ether + 1 wei deposits leave that company's money fully gone from the contract once everyone is paid; a company with 8 pretend claims and 2 real ones got back 0.4 of 1 test ETH.

**What it does not fix.** Pretend claims still thin the victims' half. In the test, 8 pretend claims and 2 real ones meant each real person got 0.05 test ETH instead of 0.25. The company cannot recover more than half, but it can still shrink what each real person receives by adding more pretend claims. The burned half is gone even when every claim is real, so honest winners now share half the deposit, not all of it.

**Who gains or loses.** A cheating company can no longer take the whole deposit back through pretend users. Real people who proved a tripwire receive less than before, and even less if pretend claims sit next to theirs.

## (c) Design limits: what each trusted role can still do wrong on its own

These roles are trusted in the demo. The contract does not stop them from misusing that trust.

**Courier** (the account that seals chats and marks them answered). It can seal a fingerprint that does not match a real chat, or refuse to seal or to mark a chat answered. If it never marks a chat answered, the tripwire can never be reported, because `hit` requires an answer time (line 110). It can mark a chat answered after the company has said it is leaving, which starts the keep clock late (new problem 1). It cannot take the deposit, cannot report a tripwire, and cannot rule.

**Watcher** (the account that notes early openings and reports tripwires). The contract comment says nobody can report a tripwire that was never opened, because until then only the lock is known. That is true for strangers. The watcher in this demo serves the tripwire links, so it knows the secret numbers. A dishonest watcher can call `hit` after the keep time without anyone opening the link. A claim still needs a valid proof, so the watcher alone cannot steal the deposit. The watcher can also stay silent and never report a real opening, which blocks every claim. It can call `early` at any time, even after the keep time: `early` has no clock check (lines 117–124). The watcher cannot take the deposit or rule.

**Court** (the account that rules). It can rule "broken" when the company kept its promise. Half the deposit is then burned and the other half is split among whoever claimed. It can rule anything other than 1, including 0, 2, 3, or 255, which the tests treated as "not proven". If it stays silent for four exit delays, anyone can `lapse` the case as not proven. It cannot pay itself from the contract.

**Company owner.** It can lock a deposit, say it is leaving, and take the deposit back after the keep-plus-exit wait if there are no claims. It can name another address for that money. It can call `lapse` on its own silent case (new problem 2). It can still add pretend claims and take a slice of the unburned half, but not more than half of the deposit in total. It can wait out the watch window without opening any tripwire links, take the money, and only then open chats it kept. After take-back, claims are closed. It cannot seal chats, report tripwires, or rule. It cannot take the deposit while a case is in court, or while claims are pending. It cannot skip the longer wait with `takeBackTo`.

**Anyone else.** Anyone can carry a claim, open a case, call `pay`, and call `lapse` after the silence wait. A copied proof is useless, because the proof names the payout address.

**What can get stuck forever.** A winner whose payout address always refuses money (open limit 4). An owner that cannot receive money and never names another address. A company that never says it is leaving keeps its deposit locked until a successful "broken" ruling or a leave-and-wait with no claims. A silent court no longer freezes the deposit forever, but after `lapse` the claims are gone.

**Number size limits.** The number of claims in one round is stored as a 32-bit counter, so it stops at 4,294,967,295. Times and `keepSeconds` are 64-bit. Company numbers are 8-bit, and 0 is unused, so at most 255 companies. These tests did not overflow those counters. The take-back wait adds `keepSeconds` and `exitDelay` in a wider number (line 220), so a huge keep time does not wrap around in that check.

**Two messages at the same moment.** The chain picks an order. If two claims for the same chat arrive together, only one is accepted. If a "broken" ruling lands before a late claim, the late claim is refused (open limit 5). If `takeBack` lands before a claim, the claim is refused. If a case is opened before the company tries to leave, leaving is refused. If `lapse` and `rule` arrive together after the silence wait, only one can succeed: the first one closes the case.

## (d) Cases that passed

All 185 cases passed on a clean run of `node contract-test.js` (183 when this review was written; 2 were added with the fix of "New 1").

Roles and first path:
- an account that is not the courier cannot seal a chat
- the courier can seal a chat
- an account that is not the courier cannot mark a chat as answered
- the courier can mark a chat as answered
- an account that is not the watcher cannot report a tripwire
- an account that is not the watcher cannot note an early opening
- the watcher can report a tripwire after the wait
- anyone can carry a valid claim
- opening a court case with no proven claims is refused
- anyone can open a court case once a claim exists
- an account that is not the court cannot give a ruling
- the court can rule that the promise was broken
- anyone can hand out the shares after a broken-promise ruling
- an account that is not the company owner cannot say the company is leaving
- the company owner can say the company is leaving
- an account that is not the company owner cannot take the deposit back

Pledge and seal:
- company number 0 cannot make a promise
- the same company number cannot make a second promise
- a promise with no money behind it is refused
- the same chat fingerprint cannot be sealed twice
- the same tripwire lock cannot be sealed twice
- a tripwire lock of zero is refused
- a chat fingerprint of zero is refused
- a chat cannot be sealed for a company that never made a promise
- a chat cannot be sealed for company number 0
- a chat cannot be sealed after the company said it is leaving
- marking an unknown chat as answered is refused
- the same chat cannot be marked answered twice
- a chat cannot be sealed while the company is in court

Hit timing:
- a tripwire cannot be reported before the chat is answered
- a tripwire cannot be reported in the same second as the answer
- with a 60 second promise, a report after 30 seconds is refused
- with a 60 second promise, a report at exactly 60 seconds is refused
- an unknown tripwire cannot be reported
- with a 60 second promise, a report after 61 seconds is accepted
- a second report of the same tripwire is accepted
- a second report does not move the first recorded trip time
- with no wait promised, a report in the same second as the answer is still refused
- with no wait promised, a report in the next second is accepted

Early opening:
- an unknown lock cannot be noted as an early opening
- the watcher can note that a lock was opened early
- the early-opening record does not contain the tripwire itself
- a second early opening of the same lock is accepted
- a second early opening does not move the first recorded early time
- after only an early opening, a claim is refused because the tripwire was not opened after the answer
- after an early opening, a later real report still lets the claim succeed

Claims:
- a claim before any tripwire report is refused
- a valid proof cannot be used with a different payout address
- a valid proof of chat A cannot be used with the fingerprint of chat B
- the tripwire of chat A cannot be claimed with the fingerprint of chat B
- a payout address of zero is refused
- a fingerprint that was never sealed cannot be claimed
- a proof about line 1 of the chat is refused
- a proof about line 3 of the chat is refused
- a proof made in at-least mode is refused
- random empty proof numbers are refused
- a proof number equal to the field size is refused
- a proof number above the curve field size is refused
- a correct claim is accepted
- the same claim cannot be made twice
- when two claims for the same chat arrive together, only one is accepted

Court:
- opening the same court case twice is refused
- the company cannot say it is leaving while the case is in court
- a ruling with no open case is refused
- the court can rule that the promise was broken, after two claims
- a chat cannot be sealed after a broken-promise ruling
- after a broken-promise ruling, a new claim is refused because the case is closed
- a ruling of 2 is treated as not proven
- ruling 2 drops the claims in one step: the list is empty and the round number went up
- after a not-proven ruling, the same chat cannot be claimed again
- in the new round, a new tripwire can be claimed
- the new-round claim can be paid
- the new-round winner received half the deposit
- a ruling of 0 is treated as not proven
- after ruling 0, the company is cleared and keeps its deposit
- a ruling of 3 is treated as not proven
- after ruling 3, the company is cleared and keeps its deposit
- a ruling of 255 is treated as not proven
- after ruling 255, the company is cleared and keeps its deposit
- a second ruling on a closed case is refused
- a claim that arrives while the case is in court is accepted
- the late claim is counted: two people share half the deposit, and half is set aside to burn

Pay:
- payment before any ruling is refused
- payment after a not-proven ruling is refused
- a deposit that does not divide evenly burns half and keeps the leftover wei of the other half for the first person
- a payment range past the end of the list still pays the people who exist
- the leftover wei went to the first person, the others got an equal share
- after paying everyone, the burned half is gone and the contract holds only what other companies still have locked
- the three people together received exactly the half that was not burned
- 1 ether + 1 wei with 3 people leaves that deposit fully paid, with nothing of it left in the contract
- paying the same people twice does not fail
- nobody is paid twice
- a payment range that starts after it ends does nothing
- a backwards payment range pays nobody
- payment still goes through when one address refuses money and another tries to call pay again
- the address that called pay again received only its own share, nothing extra
- the address that refuses money stayed unpaid and was not marked paid
- the refusing address did not block the other people
- the unpaid refusing share can be tried again later
- a second try still leaves the refusing address unpaid
- 1 wei split among 3 people goes entirely to the first person
- after the 1 wei payout, nothing of that deposit is left waiting to burn or pay
- 3 wei among 3 people: 1 wei is burned and the other 2 wei go to the first person
- the 1 wei burn of a 3 wei deposit reached the burn address
- after paying a 3 wei deposit, nothing is left to burn
- a broken-promise ruling sets aside half the deposit to burn and half for the winner
- pay from 0 to 0 burns the half and pays nobody
- the empty payment sent the burned half to the burn address
- the empty payment paid nobody
- after the empty payment, the burn is done and the winner is still unpaid
- a second empty payment does not burn again
- calling pay again with an empty range does not burn a second time
- paying the winner after the burn still works
- the winner received the unburned half
- paying again after everyone is paid does not burn again
- the burn happens exactly once even if pay is called many times
- the winner is still paid only once
- the 8 pretend claims received 8 equal shares of the unburned half
- the 2 real people received the other 2 shares
- a company that makes 8 pretend claims next to 2 real ones gets back at most half of its deposit: 400000000000000000 wei
- pretend shares, real shares and the burned half add up to the whole deposit

Leave and take back:
- the leaving record names the time when the deposit can come back
- the company cannot say it is leaving twice
- the deposit cannot be taken back before the waiting time ends
- after the waiting time, the owner can take the deposit back
- the owner really received the deposit back
- the deposit cannot be taken back twice
- after the deposit is taken back, the same company number cannot make a new promise
- pending claims block taking the deposit back
- a tripwire that goes off during the exit wait can still be claimed
- that claim can still open a court case during the exit wait
- the court can still rule during the exit wait
- that claim can still be paid during the exit wait
- the person who proved a tripwire during the exit wait was paid half the deposit
- with a 1000 second promise, the leaving record waits 1000 seconds and then the exit delay
- with keep 1000 and exit delay 100, take-back is refused at +100 seconds
- with keep 1000 and exit delay 100, take-back is refused at +1099 seconds
- take-back to another address is also refused at +1099 seconds
- with keep 1000 and exit delay 100, take-back works at +1100 seconds
- after the full keep-plus-exit wait, the owner received the deposit
- a tripwire can still go off after the keep time, during the longer exit wait
- that tripwire can still be claimed during the longer exit wait
- that claim can still open a court case during the longer exit wait
- the court can still rule during the longer exit wait
- that claim can still be paid during the longer exit wait
- the person who proved a tripwire during the longer exit wait was paid half the deposit
- observed: take-back worked after leave+keep+exit even though the chat was answered after leaving; a later claim was case closed
- a company program that cannot receive money can still lock a deposit
- if the owner cannot receive money, take-back to itself still fails and the deposit stays locked
- a second owner program that cannot receive money can lock a deposit
- take-back to another address by someone who is not the owner is refused
- take-back to the zero address is refused and the deposit stays put
- take-back to an address that refuses money is refused and leaves everything unchanged
- an owner that cannot receive money can send the deposit to another address
- a receiving owner program can lock a deposit
- an owner that calls take-back or pay again while receiving gets nothing extra
- after that take-back the company is marked gone and the deposit is 0
- opening a case records the time it was opened
- while the court has not ruled, the company cannot leave
- while the court has not ruled, the company cannot take the deposit back
- while the court has not ruled, the deposit stays locked in the contract
- lapse is refused when there is no open case
- lapse is refused one second before four exit delays have passed
- the company owner also cannot lapse one second early
- anyone can lapse a silent case once four exit delays have passed
- lapse closes the case as not proven: claims dropped, round up, deposit still with the company
- lapse writes a Lapsed record with the new round
- lapse also writes a not-proven ruling record
- rule after lapse is refused because there is no open case
- lapse twice is refused
- after lapse, the dropped chat cannot be claimed again
- after lapse, the company can say it is leaving
- after lapse and the exit wait, the company can take its deposit back
- after lapse, the owner received the deposit
- the company itself can call lapse after the wait, which drops the claims
- after lapse, a new tripwire in the new round can still be claimed
- that new-round claim can still open a court case
- the court can still rule on the new round
- the new-round claim after lapse can still be paid
- the new-round winner after lapse was paid half the deposit
- a chat sealed before leaving can still be marked answered after the company said it is leaving

End checks:
- ruling with 200 people costs about the same as ruling with 1 person (no loop over the list)
- after every scenario, the contract balance matched deposits plus unpaid shares plus any burn not yet sent

The money check also ran quietly after every scenario. It never found a mismatch.

## (e) Gas table

These numbers are from the passing run. They measure work on the local test chain, not a price in real money.

| Step | Gas used |
| --- | ---: |
| seal | 72034 |
| answered | 31438 |
| early | 31299 |
| hit | 54975 |
| claim | 308990 |
| openCase | 53312 |
| rule with 1 person | 76524 |
| rule with 200 people | 76524 |
| pay for 40 people | 2500972 |

Ruling with 200 people cost the same as ruling with 1 person. That matches the contract: `rule` does not walk through the list of winners. A "broken" ruling now costs more than before, because it also writes the burn amount. The first `pay` of a company also sends the burned half, so paying 40 people costs a little more than before. Paying 40 people is still expensive because each payment is a separate money send.

## (f) What could not be tested

- Overflow of the 32-bit claim counter or the 64-bit clocks. Those numbers are far above what a demo can reach.
- A public chain, real fees, or a real court such as Kleros. The tests used only the local chain.
- A dishonest watcher that reports a tripwire it already knows, without the link being opened. The contract cannot see whether the link was opened; it only checks that the reporter is the watcher and that the number fits the lock.
- The default demo settings of keep time 0 and a 7-day exit wait. The late-answer hole shows up when a chat is answered after leaving. With keep time 0, a company can still wait out the watch window and only then open links; that was reasoned from the code, not run as a 7-day wait.
- A company that leaves, is then taken to court, and later uses `lapse` while `leaveAt` is already set. The tests covered `lapse` on a company that had not yet left.
- Every possible race on a public chain. The tests did send two claims for the same chat together, and they did check the refused orders that the contract can show one step at a time.
- Whether the zero-knowledge circuit itself is sound. The tests only checked that this contract accepts a correct proof and refuses the wrong proofs listed above.
- More than 255 companies, or paying thousands of people in one go. `pay` is meant to be called in slices.
- A burn send that fails. The burn address is an ordinary address with no program on it, so the local chain accepted the money. The contract is written to keep the burn amount if that send ever failed; that path was not forced.
- Whether pretend claims can be told apart from real ones. The contract cannot see who opened a tripwire; it only sees a valid proof.
