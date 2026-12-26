# BlindRouter: rules for jurors

Version 1, 27 December 2026. Draft made at a hackathon. Not reviewed by a lawyer or by Kleros.

## What the case is about

A **router** is a middle service that carries a person's AI chat to an AI company. In BlindRouter the router cannot read the chat. It is paid by use, and only against a **receipt**: a small file, signed by the router itself, that shows how many tokens a chat used (a token is a piece of a word, the unit AI companies charge for). The receipt shows the number and never the chat.

Before it may carry chats, the router locks a **deposit** in a contract and makes this promise: it is paid only against the receipt, and never more than the receipt shows.

A person's app has objected to one or more bills of one router. You decide one question.

## The question

**Did the router bill more than its own receipts show?**

## The two answers

- **Overcharged.** Choose this if, for at least one objected chat, the number of tokens in the bill on the chain is higher than the number of tokens on a valid receipt for that chat.
- **Billed right.** Choose this if, for every objected chat, the bill is equal to or lower than the number on a valid receipt for that chat.

What your answer does: "Overcharged" takes the router's deposit. Half is shared between the people whose bills were objected to, and the money held for their chats goes back to them. The other half is destroyed, so a router cannot win its deposit back with made-up users. "Billed right" leaves the deposit with the router, and it is paid for the objected chats.

## How to check

The evidence names, for each objected chat: the chat's label, the number of tokens billed, the number of tokens on the receipt, the fingerprint (hash) of the receipt file, and the router's signing key from its promise on the chain.

1. **The bill.** Read the billed number of tokens for that chat from the contract on the chain. Do not take it from either side's word.
2. **The receipt file.** Get the receipt file named in the evidence. Its keccak256 fingerprint must be the same as the fingerprint in the bill on the chain. If it is not, this is not the receipt the router billed against: treat it as missing (see below).
3. **The signature.** Check the file with the open checker from the public code (https://github.com/sonozaki7/blindrouter, folder `zktls`):

       trip-zktls verify --proof <receipt file> --ca <root certificate> --notary-key <router's key from the chain> --host <AI company's address> --link <chat label>

   It needs no network and no account. It prints `PROOF HOLDS` and a line `answer: "usage": ...` with the token count, or it refuses the file.
4. **Compare.** Billed number higher than the receipt's number: "Overcharged". Equal or lower: "Billed right".

You do not need to trust the people who built BlindRouter: the checker is open code, and the bill is on the chain.

## Special cases

- **The receipt is missing, or its fingerprint does not match the bill.** The router's promise is "no receipt, no pay". A bill with no matching receipt is more than the receipts show: "Overcharged" for that chat.
- **The signature is wrong** (the checker refuses the file, or it is signed with a key other than the one in the router's promise on the chain). The file is not a receipt of this router. Treat it as missing.
- **Two valid receipts for the same chat, with different numbers.** Both carry the router's signature. Use the lower number.
- **Several chats in one case.** One overcharged chat is enough for "Overcharged".
- **The router says its own meter counted more.** That is not a defence. It promised to bill no more than the receipt shows.
- **The AI company may have miscounted.** Not part of this case. The receipt shows the count the AI company reported, and the question is only whether the router billed more than that.
- **The evidence is empty, unreadable, or about another contract.** Vote "Refuse to arbitrate".

## No chat text, ever

No chat text is part of a BlindRouter case. The receipt holds none. Do not ask for the chat, and give no weight to chat text if a party posts any. The bill, the receipt and the signature are enough to decide.

## Demo notice

In the hackathon demo the router "Cedar" is an example router that overcharges on purpose, its AI company is a stand-in, and all money is test money.
