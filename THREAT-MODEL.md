# BlindRouter: who could cheat, what stops them, what is still trusted

Written for a judge who wants to break it.

**Words.** *Router*: the middle service (real-life example: OpenRouter). *AI company*: the one that writes the answer (for example DeepSeek). *Your app*: the program on your own device; in the demo the show server plays it. *Notary*: the program with which the router holds its half of the connection's key and signs. *Receipt*: the file it signs. *Tab*: money held in the contract for one chat. *Fingerprint* (hash): a short code computed from a file; another file gives another code.

## The claims

1. **The router cannot read the chat or the answer.** What does this is the split key: the router's notary never has the whole key of the connection (TLSNotary's design; we read this in its source, it is not audited). The receipt does *not* prove privacy. It shows what was delivered.
2. **The router is paid only for a chat with a tab and a receipt.** The person opened the tab first, for that chat's label.
3. **If it bills more than its own receipt shows, it can be convicted by its own signature.**

## Who could cheat

| Who | How | What stops it |
|---|---|---|
| Router | reads what it carries | It has scrambled bytes and half a key. `test.js` searches every byte carried, with a control search that does find the server name |
| Router | bills too much | The app compares each bill with its receipt and objects. The jury sees a receipt signed by the router itself. It loses its whole deposit |
| Router | bills a chat nobody sent | Refused by the contract: there is no tab for that label |
| Router | bills without a receipt, twice, late, more than was held, or another router's chat | Refused by the contract |
| Router | names a false receipt in the bill | The app sees that the fingerprint is not its receipt's and objects; the auditor names it |
| Router | signs a second, higher receipt for the same chat | Then two receipts for one label carry its signature. The person holds the first one and shows it |
| Router | sends the chat to a cheaper AI company | The connection checks the AI company's own web certificate, and the receipt names it. It must match the pledge |
| Router | overcharges its own pretend people to win its deposit back | Half the deposit is burned, so this always loses money. It can still thin out the share of the real people: a known limit |
| Router | takes its deposit and runs | It must wait a week after its last bill |
| Person | objects to a fair bill | The receipt shows the bill is right. The router then gets all the money held for that chat |
| Person | keeps the receipt back so as not to pay | Works once per chat: the router carried it for nothing. It can refuse that person the next time |
| Anyone | changes a receipt | The signature no longer fits (`zktls/run.sh`, `audit-test.js`) |
| Show server | lies on the big screen | `node audit.js` takes nothing from the screen: it reads the chain and checks every public receipt again |

## Still trusted

- **Your app.** In the demo this laptop plays it for every phone, so it sees all chats. The real thing is an open program on your own device.
- **The AI company** reads the chat. It sees the router's address and a random label, not who asked. Nothing here stops it from keeping what it reads, or from passing it to the router behind your back.
- **The sealed chip is a stand-in.** The check of its statement is real (signature, program, the key in the AI company's certificate, freshness; not yet that the chat's own connection used that key), on the website and the agent page only, but our server signs in the chip's place. So it shows how an app would refuse an AI company without a proof, and it hides nothing from the stand-in AI company. A real chip moves the trust to the chip's maker.
- **The AI company's token count.** The receipt shows what the AI company said it used, not whether that count is right.
- **What the router sees:** who asks, when, sizes, and which AI company.
- **The account key.** The app holds a key for the AI company in this version. The real thing: the router hands each person a key with a spending limit.
- **The chain is public:** which address paid which router how much. The demo uses a fresh address for each chat; the money for it still comes from one account. The real thing: anonymous credits such as zkAPI.
- **zkTLS.** TLSNotary 0.1.0-beta.2-pre: "should not be used in production", by its own README. Not audited. Used with TLS 1.2.
- **The app and the router together** can make a false receipt, because then all of the key is in one hand. They would only be cheating themselves: the person's money pays for it.
- **The contract cannot check a receipt.** It stores the fingerprint. A jury or an auditor looks at the file.
- **The court.** On stage the server carries the room's vote. With Kleros, only the Kleros court program can decide after an appeal. A court that never answers favours the router: after four weeks the case closes as "billed right".
- **Objections close when a case opens.** A cheating router could let one pretend person object, open the case at once, and get half its deposit back through that person. Real people then get their held money back, but no share. In the show the app objects for everybody before the case. Possible fix: allow objections during a case too.
- **The program between the contract and Kleros (`TripCourt.sol`)** is made for one case per router. A second case against the same router cannot be appealed. If a case lapses while Kleros is still judging, the Kleros answer comes too late. Anyone may start the appeal and choose its jury settings. Fine for one staged case, not for real use.
- **The contract** was written and tested by AI models. No human expert reviewed it. Use no real money.

## What it costs in data and size

Measured on 26 December on this laptop: one chat moves about **55 MB** from the app to the router (57 MB with 3,000 letters) and under 1 MB back. That is the price of holding the key together; the web connection itself is 2 to 5 kB. The work takes 0.3 to 0.6 seconds when nothing else runs. Over a home line with 20 Mbit/s upload the same chat would take over 20 seconds, so today this fits a few important chats, not every message. One chat can be at most 4 kB out and 8 kB back in this build.

## A public web address (tested here, not switched on)

`node public-test.js` sends the show the kind of requests a tunnel would. A visitor can join, ask and vote. A visitor cannot press the host buttons, read another chat, fetch other files or reach the test chain. Limits: one chat per phone and show, 160 letters, `MAX_PEOPLE` people (1000 if not set), and `REAL_MAX` chats to the real AI from one start to the next (150 if not set); after that new chats go to the pretend AI. **Not limited:** one visitor can open many pages and count as many people. On a public address this laptop plays the app, so it can read the chats; the phone page says so.

## If something fails

- **No receipt could be made** (for example the router's notary stopped): the chat still goes through the tunnel over ordinary TLS, unreadable for the router, and the router is not paid. The held money goes back after a day (five minutes on the website).
- **The proof failed after the AI company had answered:** a stand-in is asked again. The real DeepSeek is never asked twice; its first answer is shown and is not billed.
- **A notary that stopped** comes back with a new signing key. It no longer fits the pledge, so that router gives receipts again only from the next show, when it pledges the new key.
