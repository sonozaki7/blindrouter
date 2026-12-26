# Trip, design C ("pay on receipt"): the specification all builders work from   (owner's decision, 26 Dec 2026, 19:00)

Folder: /Users/so/.t3/scratch/2026-12-24-https-luma-com-oidh4wlb-think-cf9d2a98/fleet/TRIP   (not a git repository; never edit old-ui/)

## The decision

The owner removed the tripwire (a hidden one-time link in each chat that was meant to catch an AI company keeping chats). His reason, and
it is right: it only works while the other side does not know the design; that is security by hiding. Everything that hangs on it goes too:
the watcher, the zero-knowledge proof made on the phone (zk.js, zk/, Verifier.sol), the old contract Trip.sol, lane A's locked box (seal.js).

What stays and becomes the centre: the SHARED CONNECTION. The person's app and the router together hold one TLS connection that goes
straight to the AI company's ordinary HTTPS API (TLSNotary: the session key is split in two shares; the router is the "notary" and holds
one share; the bytes also travel through the router's plain TCP tunnel). The router cannot read a word; the AI company changes nothing;
the app ends up with a RECEIPT signed by the router's own notary key that shows only: the request headers (an account key header stays
shut), the chat's label, `HTTP/1.1 200 OK`, and the `"usage":{...}` object of the answer (how many tokens were used).

What is new: PAY ON RECEIPT. Money for chats sits in a smart contract, not with the router. The router gets its fee for a chat only by
billing against that chat's receipt. A receipt exists only for a connection in which the router held half a key and so could not read.
If a router bills more tokens than its own signed receipt shows, the person's app objects, a jury rules (the room; Kleros on appeal), and
the router loses its deposit to the people it overcharged. Nothing in this is hidden: knowing the design does not help a cheater.

One sentence: "The router is paid only for chats it provably could not read, and its own signed receipt convicts it if it pads the bill."

## Who is who (always name the real-life counterpart)

- Your app: the program on the person's device. In the demo the show server plays it for every phone (a stand-in; say so).
- The router (Alder, Birch, Cedar; real-life example: OpenRouter): TCP tunnel + its own notary process and key + a deposit in the contract.
  In the demo the show server also sends each router's bills to the chain from that router's own account (a stand-in for the router's
  billing program; say so).
- The AI company behind each router: a pretend one with scripted answers (`<name>-ai.test`), or, when the owner turns it on, the REAL
  DeepSeek API behind one router (see "Real AI").
- The court: the room's vote; Kleros on appeal (chain/src/TripCourt.sol needs only `rule(uint8 id, uint8 ruling)` on the main contract).

## The contract: chain/src/Meter.sol  ->  chain/Meter.json  ({abi, bytecode}, same shape as chain/Trip.json)

Solidity ^0.8, no imports, no owner, no upgrade door. Plain-English comments. Names below are a contract with the other builders.

    constructor(address app_, address court_, uint64 billSeconds_, uint64 objectSeconds_, uint64 exitDelay_)
    address public immutable app;     // the account that may open tabs and object FOR a person (the show server; real thing: each person's own wallet, which can always do both itself)
    address public immutable court;
    uint64  public immutable billSeconds;    // how long a router has to bill a chat before the held money goes back
    uint64  public immutable objectSeconds;  // how long a person has to object to a bill
    uint64  public immutable exitDelay;
    uint256 public constant BURN_PERCENT = 50;  address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;
    enum Status { None, Good, InCourt, Broke, Left }
    struct Provider { address owner; uint256 bond; bytes32 pledgeHash; Status status; uint32 objections; uint32 round; uint256 price;
                      uint64 leaveAt; uint64 caseAt; uint64 lastBillAt; uint256 each; uint256 rest; uint256 burn; }
    mapping(uint8 => Provider) public providers;          // price = wei per token
    mapping(address => uint256) public balance;           // a person's money that is not held for a chat
    enum TabState { None, Open, Billed, Objected, Paid, Returned }
    struct Tab { address person; uint8 provider; uint32 round; TabState state; uint64 openedAt; uint64 billedAt; uint32 tokens; uint256 held; bytes32 receipt; }
    mapping(bytes32 => Tab) public tabs;                   // chat => its tab.  chat = keccak256(bytes(label)), label = the text shown in the receipt

    pledge(uint8 id, bytes32 pledgeHash, uint256 price) payable   a router joins: id 1..255, not taken, msg.value > 0 is its deposit, price > 0.   event Promised(uint8 indexed provider, address owner, uint256 bond, bytes32 pledgeHash, uint256 price)
    fund(address person) payable                                   anyone tops up a person's balance.                                             event Funded(address indexed person, uint256 amount)
    withdraw(uint256 amount)                                       a person takes free balance out.
    open(bytes32 chat, uint8 provider, uint256 hold)               by the person: moves `hold` from their balance into a new tab (provider must be Good and not leaving; chat not used before; hold > 0).
    openFor(bytes32 chat, address person, uint8 provider, uint256 hold) payable   only `app`: msg.value is first added to the person's balance, then as `open`.   event Opened(bytes32 indexed chat, address indexed person, uint8 indexed provider, uint256 held, uint64 at)
    bill(bytes32 chat, uint32 tokens, bytes32 receipt)             only that provider's owner, tab Open, provider Good, receipt != 0 ("no receipt, no pay"), tokens * price <= held ("more than was held").   event Billed(bytes32 indexed chat, uint8 indexed provider, uint32 tokens, uint256 amount, bytes32 receipt, uint64 at)
    object(bytes32 chat)                                           by the person or `app`, tab Billed, within objectSeconds of the bill, provider Good: tab Objected, joins the provider's open round.   event Objected(bytes32 indexed chat, uint8 indexed provider, address person)
    collect(bytes32 chat)                                          anyone. (a) tab Billed, objectSeconds over, provider not Broke: owner gets tokens*price, the rest of `held` goes back to the person's balance. (b) tab Objected and its round is over with "billed right": owner gets ALL of `held` (a wrong objection costs the objector the money held for that chat).   event Collected(bytes32 indexed chat, uint8 indexed provider, uint256 toRouter, uint256 back)
    giveBack(bytes32 chat)                                         anyone. Tab Open and billSeconds over (never billed), or tab Open/Billed and the provider is Broke or Left: all of `held` back to the person's balance.   event GivenBack(bytes32 indexed chat, address person, uint256 amount)
    openCase(uint8 id)                                             anyone: provider Good with objections > 0 -> InCourt.                          event CaseOpened(uint8 indexed provider, uint32 round, uint256 bond, uint256 objections)
    rule(uint8 id, uint8 ruling)                                   only court, provider InCourt. 1 = overcharged: Broke; half the deposit to burn; each objector of the round is owed an equal share of the other half PLUS all of their own `held`. Anything else: Good again, objections 0, round + 1 (those tabs can then be collected, see collect b). No loop, no payment in here.   event Ruled(uint8 indexed provider, uint8 ruling, uint256 each, uint256 people)
    pay(uint8 id, uint256 from, uint256 to)                        anyone, after Broke: burns the burn part once, then pays objectors `from`..`to-1` their share + their held money, straight to the person's address. A person who refuses money stays unpaid and cannot block the others.   events Paid(uint8 indexed provider, address payTo, uint256 amount), Burned(uint8 indexed provider, uint256 amount)
    lapse(uint8 id)                                                anyone, 4 * exitDelay after caseAt without a ruling: closes the case as "billed right" (a silent court favours the router: a stated limit).   event Lapsed(uint8 indexed provider, uint32 round)
    leave(uint8 id) / takeBack(uint8 id) / takeBackTo(uint8 id, address to)   owner only; deposit home after max(leaveAt, lastBillAt) + objectSeconds + exitDelay, only when Good with 0 objections; no new tabs once leaving.   events Leaving, Left
    objectorsOf(uint8 id) view returns (address[] memory)          the persons of the open round, in order.   victimsOf(uint8 id) is an alias that returns the same (older code reads it).
    chatsOf(uint8 id) view returns (bytes32[] memory)              the objected chats of the open round, same order.

Money must always add up: contract balance == sum of deposits + sum of free balances + sum of held money not yet paid out or burned.
A person is one address; one address can have many tabs and can object many times (it is then listed once per objected chat and gets one
share per objected chat; say this plainly in a comment: shares are per overcharged chat).

## The show (server.js), four steps: ask -> bills -> court -> ruled

- ask: a phone asks. The app (a) makes the label `trip-<12+ random base-36 chars>` and a fresh address for the person; (b) `openFor` with
  the hold (HOLD = 0.001 test ETH; PRICE = 0.000001 test ETH per token for every router); (c) proves the chat through that router's
  tunnel and notary with `--link <label> --show-answer usage` (the label is in the request's `user` field); (d) keeps the receipt file,
  reads the proven tokens from `verify` (the `answer:` line must start with `"usage":` and the output must hold `HTTP/1.1 200 OK`).
  A chat whose proof failed still goes through over plain TLS in the tunnel (the router still cannot read) but has NO receipt.
- bills (the host presses Space): for every answered chat with a receipt, that router bills: honest routers the proven tokens; the one
  cheater of this show (CHEAT=Cedar fixes it; default one of the pretend ones by chance, never the real-AI router) bills 10 times the
  tokens (never more than the hold allows), with the true receipt's hash. Chats without a receipt are not billed (no receipt, no pay).
  Then the app checks every bill against its own receipt and objects where the bill is higher. Honest bills are collected once
  objectSeconds is over (OBJECT_SECONDS=3 on stage; move the chain clock if that is how the old code handled waits).
  Every router also reports what its tunnel kept (the nosy report: connections, bytes, 0 words, the server name it could see).
- court: `openCase(cheater)`, the room votes (court.js as today), question `Did <Router> bill more than its own receipts show?`,
  answers ['Overcharged', 'Billed right'], defence: `Our meter counted more tokens than the receipt shows. The receipt is the user's file, not ours.`
  Evidence text names: how many bills were objected, one example with both numbers, that each receipt is signed by the router's own key and
  is a public file anybody can check with the open checker, that nobody was shown a chat. With COURT=./kleros-court.mjs the appeal to
  Kleros works as today (kleros-play.mjs plays it).
- ruled: 1 -> `pay`: each objector gets back the held money plus a share of half the deposit; half is burned. Else nobody is paid and the
  router collects.
- Keys on the big screen unchanged: Space next, P six pretend phones, R start over (two presses), T under the hood.
- Settings: PORT, CHAIN_PORT, CHEAT (replaces KEEPER; accept KEEPER as an old name), NAME, JURY_SECONDS, OBJECT_SECONDS, COURT, ZKTLS=0
  (then no receipts at all: the show still runs and shows "no receipt, no pay": nobody is billed), REAL (see below). Remove LANE, BROWSER, LEAK, PHONE_PROOF_MS.
- Ports: PORT show, PORT+1 chain, PORT+2..4 router tunnels, PORT+6..8 pretend AI companies, PORT+9..11 router notaries. (PORT+5 unused.)
- The pledge of a router = keccak256(PROMISE + ' Sent only to ' + aiHost + '. Receipts signed with ' + notaryKey), with
  PROMISE = 'We cannot read your chat. We are paid only against the receipt of a connection we could not read, and never more than it shows.'
- /api/case (public): chain address, contract, fromBlock, promise, price, hold, per router {id, name, host (the AI company's), notaryKey,
  pledge}, and for EVERY billed chat {chat (label), provider, file} with the receipt served under /evidence/. A receipt shows no chat text.
- Everything a page needs is in room.state.trip; keep the shape of today's object where it still makes sense (providers[] with name,
  chats, dots/people for the cards, status; nosy; facts; feed; note; ruling, each, burned, paidTo; secondLook, kleros; zktls) and add
  per router: billed (chats), tokens (proven), asked (tokens billed), paid (test ETH collected), unpaid (chats without receipt), objected,
  real (true for the real-AI router); per phone (`mine()`): label, tokens (receipt), billed (tokens), state among
  sending | answered | billed | objected | paid (the router was paid) | refunded (court: overcharged, money back + share) | lost (court: billed right) | unbilled (no receipt), and `won` (test ETH received).

## Real AI (opt-in): REAL=Alder DEEPSEEK_API_KEY=... node server.js

- That router's tunnel pipes to api.deepseek.com:443; host `api.deepseek.com`; `--path /chat/completions`; `--auth-env DEEPSEEK_API_KEY`;
  roots file zktls/out/real-roots.pem (its notary must be started with a file holding that root too);
  body {"model":"deepseek-chat","max_tokens":90,"user":"<label>","messages":[{"role":"system","content":"Answer in at most two short sentences."},{"role":"user","content":"<chat>"}]};
  the answer text is choices[0].message.content. A measured real call: 1.1 s, receipt 6485 bytes, 65 tokens.
- Never print, log, store or send the key anywhere except in that environment variable handed to the prover. A failed answer must never be
  shown or stored (DeepSeek's error text repeats the last four characters of the key).
- Pretend phones (P key, fullroom.js) never use the real router. The real router is never the cheater. The phone and the big screen
  label it plainly: `real AI: DeepSeek`. If the variable is missing or the first test call fails at start, say so on the console and run
  that router with its pretend AI company instead. No check in check-all.sh may touch the internet.

## Words on screen (use these; short, plain, no helper paragraphs beyond them)

Big screen
- ask: headline `Three AI routers. None can read your chat.`  sub `Your chat goes straight to the AI. The router holds half the key, sees only scrambled bytes, and is paid only against its own receipt. Scan, and ask something private.`
- bills: headline, cheater known: `<Router> billed more than its receipts show.` else `The bills are in.`  sub `The routers kept every byte they carried (<n> connections) and could read <w> words. They were paid for <t> tokens, proven by receipts they signed themselves.`
- court: `Did <Router> pad the bill?`  sub `You are the jury. Vote on your phone.`   facts: `<n> bills objected`, `billed <a> tokens, receipts show <b>`, `<n> receipts signed by <Router> itself`, `0 chats shown to the jury`
- ruled: `<Router> pays back the people it overcharged.` sub `Its own signature convicted it. Half the deposit is burned, so fake users can never win it back.` / `Not proven. <Router> keeps its deposit.` sub `A tie or an empty room counts as not proven.`
- card tags: ask `<n> chats`, after bills honest `Paid for <t> tokens`, cheater `Billed 10x on <n> chats`, court `In court`, ruled `Overcharged` / `Not proven`; the real one carries `real AI: DeepSeek`.
- status bar: `local test chain · contract … · <n> tabs open · <n> receipts (zkTLS) · <t> tokens billed blind · <n> objections`
Phone
- form: `Three routers. None can read what you write. Tap one to send:`
- answered: head `<Router> cannot read this chat`  note `It went straight to the AI behind <Router>. <Router> held half the key and saw only scrambled bytes.`  code `receipt signed by <Router>: <t> tokens · <held> held on the test chain`
- billed fine: head `Paid: <t> tokens`  note `<Router> billed what its receipt shows.`
- objected: head `<Router> billed <a> tokens. Its receipt says <b>.`  note `Your app objected. A jury decides.`
- refunded: head `+<x> test ETH`  note `<Router> overcharged you. Your money is back, with a share of its deposit.`
- unbilled: head `No receipt, no pay`  note `<Router> could not prove this chat. It is not paid for it.`
Under the hood (public/tech.html): the chain of steps is now Promise (deposit + pledge), Tab (money held), Shared connection (zkTLS
receipt), Bill, Objection, Ruling, Payout; one sample chat with label, router, AI host, tokens on the receipt, tokens billed, the receipt
text as `verify` prints it (what was sent / what came back, with the shut parts as blocks); and "Still trusted":
Your app (played by this laptop; the real thing is an open program on your own device), Router (sees who, when, sizes and which AI
company; a person can withhold a receipt and so not pay for one chat; the router then refuses the next), AI company (reads the chat; it
does not see who asked, only the router; nothing here stops it from keeping what it reads), Account key (in this version the app holds
the key for the AI company; the real thing: the router gives each person a spending-limited key), Chain (bills and tabs are public:
who paid which router how much; the real thing: anonymous credits such as zkAPI), zkTLS (TLSNotary 0.1 beta, "should not be used in
production" by its own README; not audited), Court (a silent court favours the router).

## Rules for everybody

- Local only (127.0.0.1) except the opt-in real-AI path, which only the lead tests with the key. No installs from the internet, no
  sign-ups, no pushes, nothing that opens a macOS pop-up, never `node server.js --lan`. Test chain only. Stop every process you start.
- Do not edit old-ui/, README.md, STAGE.md, KLEROS.md, THREAT-MODEL.md, zktls/README.md, PITCH/ (rewritten afterwards), or another
  builder's files (your brief lists yours).
- Plain Node, no new dependencies. Comments and on-screen text in plain, simple English for a beginner. No em dashes.
- ethers v6: an event or struct field named `at` must be read with `.toObject().at`.
- Report honestly: show the last lines of what you ran; never weaken a check to pass; say what is unfinished.
