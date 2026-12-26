# BlindRouter on stage

**No real phone has joined yet.** Everything was tried with pretend phones on this laptop. Do step 2 before the audience arrives.

## 1. Start

- With the **real DeepSeek** behind Alder: the exact command is in `BUILD-STATUS.md` (an AI agent starts it, so that the account key comes from the password vault). The start-up text must say `Real AI: DeepSeek behind Alder`. This needs the internet.
- Without it: `CHEAT=Cedar node server.js --lan` in this folder.

`--lan` lets phones on the same Wi-Fi join. macOS may ask once whether `node` may accept incoming connections: press **Allow**. Open `http://127.0.0.1:41160/` in Chrome, full screen (Ctrl+Cmd+F), and click the page once. The dot bottom left must be green. The QR code must show an address that starts with `192.168.`, `172.` or `10.`, not `127.0.0.1`.

## 2. One real phone

| Do | You should see |
|---|---|
| Scan the QR code | "Ask an AI something private." The big screen counts 1 here |
| Type, tap **Alder** (real DeepSeek) | A real answer in about 1 to 3 seconds, and "receipt signed by Alder: … tokens" |
| On a second phone, or the "Ann" link under the QR code, ask **Cedar** | "Cedar cannot read this chat" |
| **Space** | "Cedar billed more than its receipts show." The Cedar phone turns red with both numbers. The Alder phone says "Paid" about 4 seconds later |
| **Space**, vote on the phones, **Space** | "Cedar pays back the people it overcharged." The Cedar phone turns green |
| **R** | A fresh show |

## 3. If phones cannot reach the laptop

Venue Wi-Fi often stops devices from seeing each other. Turn on a phone's hotspot, join it with the laptop, and start again. If the QR code shows the wrong address, start with `LAN_IP=192.168.x.y` in front. If nothing works: press **P** for pretend phones, open the "Ann" link next to the big screen, and say so openly.

## 4. What to say

1. **Ask.** "A router like OpenRouter reads every chat you send. These three cannot. Your chat goes straight to the AI. The router holds half the key and sees scrambled bytes. Scan, and ask something private." If it is on: "The AI behind Alder is the real DeepSeek. It changed nothing for us and does not know about us."
2. **Bills.** "The routers kept every byte and could read 0 words. So how do they charge? With a receipt they signed themselves, that shows only the number of tokens. Two were honest. Cedar billed ten times too much, and the phones caught it by themselves."
3. **Court.** "You are the jury. You see the bill and the receipt, never a chat. On appeal, this goes to Kleros."
4. **Ruling.** "Its own signature convicted it. Half the deposit goes to the people it overcharged. Half is burned, so a cheater cannot win it back with fake users."

Say openly: this laptop plays the app and the routers, Cedar's cheating is scripted, the money is test money. Never say zkTLS "proves privacy": the split key hides the chat, the receipt shows what was delivered.

## 5. Keys

**Space** next step (one press is one step). **P** six pretend phones, only in the Ask step; they never use the real AI. **R** start again; in the middle of a round it asks for a second press. **T** under the hood.

## 6. If something stalls

| What you see | Do |
|---|---|
| "chats still on the way" | Wait: the step changes by itself |
| "The bills are still coming in" | Wait a few seconds, press Space again |
| Nobody asked the cheater | Nothing: two pretend phones are sent to it by themselves |
| "No bill was objected to" | The cheater had no receipts. Press Space again for a fresh show |
| A tie, or no votes | That counts as "not proven": the router keeps its deposit |
| The real AI does not answer | The phone shows the form again: tap Birch or Cedar |
| A phone shows a grey or red dot | It comes back by itself; else reload the page |
| Anything frozen | **R** twice. Else start again (step 1); the phones rejoin by themselves |
| A helper program stops | It is started again by itself. A router whose notary stopped has no receipts until the next show |

To check a running show from outside: `node audit.js`.
