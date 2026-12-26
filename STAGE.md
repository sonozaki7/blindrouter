# Trip on stage: the five-minute check

Honest note first: **no real phone has ever joined Trip.** Everything below was tried with pretend phones on this laptop (150 phones, 0 errors, see the end). Step 2 is the first real test, so do it before the audience arrives.

In the show, three routers sit in the middle. A router is a middle service you hand a chat to. Real-life example: OpenRouter. The routers here are Alder, Birch and Cedar. Your app would lock each chat on the person's own device. In this demo the show server on the laptop plays the app for every phone. Say that openly if someone asks.

## 1. Start (1 minute)

1. Laptop and your phone on the **same Wi-Fi**.
2. In the `TRIP` folder: `node server.js --lan`
3. The first time, macOS may ask "Do you want the application node to accept incoming network connections?" Press **Allow**. Without it no phone gets in.
4. The start-up line must say `zkTLS: on (notary …)`. If it says `off`, the show still works, over plain TLS, with no delivery proofs. Build steps are in `zktls/README.md`. Then start again.
5. Open `http://127.0.0.1:41160/` in Chrome on the laptop, full screen (Ctrl+Cmd+F), and put that window on the projector. Use 127.0.0.1, not the Wi-Fi address: only then do the keys work.
6. The dot bottom left must be green and the QR code must show an address that starts with numbers like `192.168.` or `10.`, not `127.0.0.1`.

The server uses port 41160 and the eight after it: 41161 local chain, 41162 to 41164 the three routers, 41165 notary, 41166 to 41168 the three AI companies. Seven helper programs in all.

## 2. One real phone (2 minutes)

| Do | You should see |
|---|---|
| Scan the QR code with your phone's camera | The page "Ask an AI something private." Under the box: "Three routers. None can read what you write. Tap one to send." The big screen counts **1 here** and says "Three AI routers. None can read your chat." |
| Type a question, tap **Cedar** | "Cedar cannot read this chat". Under it: "all Cedar saw:" and the first letters of the locked box (gibberish). Your name on Cedar's card |
| Press **Space** on the laptop | Screen goes dark. The screen says the routers kept every locked box they carried and could read 0 words. If the AI behind Cedar kept the chats, the heading is "The AI behind Cedar kept your chats." The phone turns red within about 8 s, says "The AI behind Cedar kept your chat", and buzzes (Android only) |
| Wait | Phone: "Proof made on this phone in … s". Write that number down: it has never been measured on a real phone. If it says "for you by the server", the phone was too slow or could not load the proof files; the show still works |
| **Space**, vote on the phone, **Space** | Big screen: "Cedar pays the people its AI read." Phone turns green: "+0.5 test ETH" if you were the only one caught, "+0.25" if two people were. Half the router's deposit is burned |
| **R** | Everything is fresh |

To be sure your phone is the one caught, start with `KEEPER=Cedar node server.js --lan` and ask Cedar. `KEEPER=Cedar` means the AI company behind Cedar keeps the chats. Lock the phone for 20 s in the middle and unlock it: it must come back by itself as the same person.

By default the AI company behind Birch opens links while it answers. That is allowed. Its card says "Opened N links while answering: allowed". A quiet phone may say "The AI behind Birch opened the link while it was answering. That is allowed: your chat still existed then." Nobody can claim that open. `BROWSER=Birch` is that default. `BROWSER=` with an empty value turns it off.

## 3. If phones cannot reach the laptop

Many venue Wi-Fi networks stop devices from seeing each other. Signs: the phone's browser loads forever, or says the site cannot be reached.

1. **Own hotspot (best).** Turn on the hotspot on your phone, join it with the laptop, restart `node server.js --lan`. The audience joins your hotspot (works for a handful of people, not a hall), or only your own phone plays and the room watches.
2. **Wrong address in the QR code** (laptop on cable and Wi-Fi, or a VPN). The start-up text lists "Addresses of this laptop". Start again with the right one: `LAN_IP=192.168.x.y node server.js --lan`. Turn a VPN off.
3. **No phones at all.** Run plain `node server.js`. Press **P** two or three times: six pretend phones join each time. The links "Ann Ben Cho" under the QR code open a pretend phone in a new tab: put one next to the big screen and play it yourself. Say: "The Wi-Fi here blocks phones, so these are pretend phones. Everything else is the same."
4. A tunnel to the internet is **not** set up and was not tested. Do not improvise one on stage.

## 4. Keys (the big-screen window must be clicked once first)

| Key | Does |
|---|---|
| **Space** | Next step: Ask → Night → Court → Ruling → fresh show. One press is one step: a double tap or a held key counts once. If phones are still sending when you press it in Ask, the screen says "Sealing the last N chats" and night falls by itself when they are in |
| **P** | Six pretend phones ask (only in the Ask step) |
| **R** | Start again from any step. In the middle of a round it asks once ("Press R again"), so a stray key cannot wipe what the room typed |
| **T** | Opens "under the hood" (`/tech.html`): the chain of evidence live, with the locked box, its label, and the pledged keys |

The same first three are buttons at the bottom right. A click on the line at the bottom also opens "under the hood". If the keys do nothing: click the page once; check the address bar says 127.0.0.1.

## 5. If a step stalls

| What you see | Do | Say |
|---|---|---|
| Night, red note "No proof has reached the contract yet" | Wait 3 to 15 s, press Space again | "Each phone is now proving, by itself, that its tripwire was in its chat. Nobody sees the chat." |
| Red note "N proofs are still on the way. Press again…" | Press Space again: the court opens with the proofs that are in. Late ones are not paid | "The slow phones get help from the server." |
| Nobody was caught on stage (no real phone asked the keeper router) | Nothing: two pretend phones are sent to the keeper by themselves | |
| Court: few votes | Wait, or press Space. A tie or no votes means "not proven" and no payout | "A tie means not proven: the deposit stays. That is the rule." |
| A phone shows a grey or red dot top left | It reconnects by itself; else reload the page: it stays the same person | |
| Anything frozen | **R** twice. If that fails: Ctrl+C in the terminal, start again, reload the big screen. Phones rejoin by themselves, with the same names, in a new show | "Live demo on a test chain. One more time." |
| A router or AI company program stops | It is started again by itself | |
| The local chain stops | It is started again with a fresh show | |
| The notary stops | Chats go over plain TLS; the show continues | |

## What the presenter says at each step

Use the words on the screen. The router cannot read the chat. The deposit that pays is the router's.

1. **Ask.** Say: "Three AI routers. None can read your chat. Your app locks each chat for the AI behind the router. Each router put 1 test ETH on that AI forgetting it. Scan, and ask something private." On a phone, point at: "Three routers. None can read what you write. Tap one to send." After a send to Cedar: "Cedar cannot read this chat. All Cedar saw is that gibberish."
2. **Night.** Say: "The routers kept every locked box they carried and could read 0 words." If the screen names Cedar: "The AI behind Cedar kept your chats. Only that AI could open the box and see the hidden one-time link inside."
3. **Court.** Say: "Did Cedar break its promise? You are the jury. Vote on your phone. You are shown no chat, and you do not need one."
4. **Ruling.** Say: "Cedar pays the people its AI read. Nobody had to show a chat to win. Half the deposit is burned, so fake users can never win it back."

## Good to know

- A full room of 150 pretend phones works with a zkTLS proof on every chat (`node fullroom.js`; about a minute). Asking is the slow step: about half a minute when all 150 ask in the same second on a busy laptop. Real phones prove at the same time. If **no** phone managed its own proof, the server makes them all. To shorten the wait: `PHONE_PROOF_MS=6000 node server.js --lan`.
- Text in any language and emoji goes through.
- With more names than fit on a card, the card shows as many as fit and "+N". The server sends at most 80 names per card.
- `JURY_SECONDS=30` closes the vote by itself after 30 s.
- Do not change the name on the pages to the demo's other built-in name: a product with that name exists in this field (found by the pitch thread).
- Projector: sizes 320, 375, 390, 768, 1024, 1440 and 1920 wide were checked. On a narrow window the big screen becomes one scrolling column. No real projector test.
- If a judge asks to check the case: `node audit.js` while the show is running. Press **T** for the live chain of evidence. The written threat model is `THREAT-MODEL.md`.
- zkTLS here is a delivery receipt. It does not prove privacy, and it does not prove a chat was deleted.

## What was checked, and what was not

- The rebuild's counts: `node seal-test.js` (14 checks); `node test.js` (44 checks in three shows); `node audit-test.js` (19 checks); `node fullroom.js` (150 phones, 0 errors); `./zktls/run.sh` (8 checks, own example, unchanged); `node kleros-play.mjs` (26 steps); `node contract-test.js` (185 cases); a browser walk of 57 steps. Earlier the same day, both pages were checked at widths 320, 375, 390, 768, 1024, 1440, 1920 in every step, with 21-letter names, 160-letter questions, 85 names on one card and a room of 5 (a script looks for cut or overlapping text; `stage-shots/widths.js`).
- Not checked: a real phone, real Wi-Fi, Safari on an iPhone, a real projector, the macOS "incoming connections" question (written from how macOS normally behaves), how long a proof takes on a phone.
