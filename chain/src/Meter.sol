// SPDX-License-Identifier: MIT
pragma solidity >=0.8.0 <0.9.0;

/// Meter: "pay on receipt". An AI router is paid for a chat only by billing it against that chat's receipt.
///
/// Words used here:
///   router    a company that carries people's chats to an AI company (real-life example: OpenRouter). Called `provider` in the code.
///   person    whoever asks. One person is one address.
///   chat      the fingerprint of the chat's label: keccak256(bytes(label)). The label is the text the receipt shows.
///   tab       the money held for one chat until it is billed and paid, or goes back.
///   receipt   the fingerprint of the file the router's own notary signed. It shows how many tokens the chat used, and no words of it.
///
/// The way of the money, and who does each step:
///   1. pledge    the router       locks a deposit behind its promise and names its price per token
///   2. open      the person       moves money for one chat into a tab (their app may do it for them: openFor)
///   3. bill      the router       "this chat used so many tokens, and here is my receipt"
///   4. object    the person       "your own receipt shows fewer tokens" (their app may do it for them)
///   5. collect   anyone           nobody objected in time: the router gets its fee, the rest goes back to the person
///   6. rule      the court        overcharged or not
///   7. pay       anyone           overcharged: held money back, plus shares of half the deposit; the other half is burned
///
/// This contract cannot read a receipt. It keeps the receipt's fingerprint, so that everybody argues about the same file.
///
/// Rules for the money, all through this file:
///   - The books are changed first, money is sent last. A program that calls back while it is being paid finds the books done.
///   - contract balance == deposits + free balances + money held in tabs + shares and burns not sent yet.
///   - There is no owner and no way to change the rules later. Money sent here without calling a function is refused.
contract Meter {
    address public immutable app;            // may open tabs and object FOR a person (the show server; in the real thing each person's own wallet)
    address public immutable court;          // whoever rules: the room's vote on stage, Kleros on appeal
    uint64  public immutable billSeconds;    // how long a router has to bill a chat before the held money goes back
    uint64  public immutable objectSeconds;  // how long a person has to object to a bill
    uint64  public immutable exitDelay;      // the extra wait before a router that leaves gets its deposit home

    /// Why half is burned (sent to an address nobody controls): a router could overcharge pretend people of its own and
    /// claim its own deposit back through them. Whatever it claims, the burned half is gone for good.
    uint256 public constant BURN_PERCENT = 50;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    uint256 private constant GAS_FOR_RECEIVER = 100_000;   // the most work a receiver may do while it is being paid
    uint256 private constant GAS_BEFORE_SEND  = 200_000;   // what must be left before we send, so that the receiver gets all of that

    enum Status { None, Good, InCourt, Broke, Left }
    struct Provider {
        address owner; uint256 bond; bytes32 pledgeHash; Status status;
        uint32 objections;   // objected chats in the open round
        uint32 round;        // a "billed right" ruling starts a new round
        uint256 price;       // wei per token, fixed for good when the router joins
        uint64 leaveAt;      // when the router said it leaves (0 = it stays)
        uint64 caseAt;       // when the newest case was opened
        uint64 lastBillAt;   // when it last sent a bill
        uint256 each;        // after an "overcharged" ruling: the share of the deposit for every objected chat
        uint256 rest;        // the few wei that do not divide evenly (they go to the first objected chat)
        uint256 burn;        // after an "overcharged" ruling: the part still to be burned
    }
    mapping(uint8 => Provider) public providers;
    mapping(address => uint256) public balance;    // a person's money that is not held for a chat

    enum TabState { None, Open, Billed, Objected, Paid, Returned }
    struct Tab {
        address person; uint8 provider;
        uint32 round;        // the round the objection joined (0 until there is an objection)
        TabState state;      // Paid = the router was paid. Returned = the person has the money back.
        uint64 openedAt; uint64 billedAt; uint32 tokens;
        uint256 held;        // stays written here after the tab is closed, as a record
        bytes32 receipt;
    }
    mapping(bytes32 => Tab) public tabs;

    /// The time to object stands still while the router is in court (nobody can object then). Without this, a router
    /// could have one pretend person object, open the case itself, and let everybody else's time run out.
    mapping(uint8 => uint64) public courtSeconds;          // router => how long its closed cases lasted, all together
    mapping(uint8 => uint64) public caseClosedAt;          // router => when its newest case was closed
    mapping(bytes32 => uint64) public courtSecondsAtBill;  // chat => courtSeconds of its router when the bill came

    mapping(uint8 => mapping(uint32 => bytes32[])) private objected;   // router => round => the objected chats, in order

    event Promised(uint8 indexed provider, address owner, uint256 bond, bytes32 pledgeHash, uint256 price);
    event Funded(address indexed person, uint256 amount);
    event Withdrawn(address indexed person, uint256 amount);
    event Opened(bytes32 indexed chat, address indexed person, uint8 indexed provider, uint256 held, uint64 at);
    event Billed(bytes32 indexed chat, uint8 indexed provider, uint32 tokens, uint256 amount, bytes32 receipt, uint64 at);
    event Objected(bytes32 indexed chat, uint8 indexed provider, address person);
    event Collected(bytes32 indexed chat, uint8 indexed provider, uint256 toRouter, uint256 back);
    event GivenBack(bytes32 indexed chat, address person, uint256 amount);
    event CaseOpened(uint8 indexed provider, uint32 round, uint256 bond, uint256 objections);
    event Ruled(uint8 indexed provider, uint8 ruling, uint256 each, uint256 people);
    event Paid(uint8 indexed provider, address payTo, uint256 amount);
    event Burned(uint8 indexed provider, uint256 amount);
    event Lapsed(uint8 indexed provider, uint32 round);
    event Leaving(uint8 indexed provider, uint64 freeAt);
    event Left(uint8 indexed provider, uint256 bond);

    /// A time of 0 is refused: nobody could bill, nobody could object, or a case could be closed the moment it opens.
    constructor(address app_, address court_, uint64 billSeconds_, uint64 objectSeconds_, uint64 exitDelay_) {
        require(court_ != address(0), "no court");
        require(billSeconds_ > 0 && objectSeconds_ > 0 && exitDelay_ > 0, "a time is 0");
        app = app_; court = court_; billSeconds = billSeconds_; objectSeconds = objectSeconds_; exitDelay = exitDelay_;
    }

    // ---------------------------------------------------------------- joining, and a person's own money

    /// 1. A router puts money behind its promise. `pledgeHash` is the fingerprint of the promise text.
    ///    A number is used once: a router that lost or left does not get its number back.
    function pledge(uint8 id, bytes32 pledgeHash, uint256 price) external payable {
        require(id != 0 && providers[id].status == Status.None, "taken");
        require(msg.value > 0, "no bond");
        require(price > 0, "no price");
        Provider storage p = providers[id];
        p.owner = msg.sender; p.bond = msg.value; p.pledgeHash = pledgeHash; p.status = Status.Good; p.price = price;
        emit Promised(id, msg.sender, msg.value, pledgeHash, price);
    }

    /// Anyone can top up a person's balance. Only that person can take it out again.
    function fund(address person) external payable {
        require(msg.value > 0, "no money sent");
        _credit(person, msg.value);
    }

    /// A person takes out money that is not held for a chat. If their address refuses money, nothing changes.
    function withdraw(uint256 amount) external {
        require(amount > 0 && amount <= balance[msg.sender], "not enough money");
        balance[msg.sender] -= amount;
        emit Withdrawn(msg.sender, amount);
        require(_send(msg.sender, amount), "refused");
    }

    // ---------------------------------------------------------------- tabs and bills

    /// 2. Before a chat is sent, the person sets money aside for it: the most this chat can cost.
    function open(bytes32 chat, uint8 provider, uint256 hold) external { _open(chat, msg.sender, provider, hold); }

    /// The same, done by the app for a person. Money sent along is that person's: it goes to their balance first.
    /// Trust: the app can also hold money that was already in the person's balance.
    function openFor(bytes32 chat, address person, uint8 provider, uint256 hold) external payable {
        require(msg.sender == app, "only the app");
        if (msg.value > 0) _credit(person, msg.value);
        _open(chat, person, provider, hold);
    }

    function _open(bytes32 chat, address person, uint8 provider, uint256 hold) private {
        Provider storage p = providers[provider];
        require(p.status == Status.Good && p.leaveAt == 0, "no such router");
        Tab storage t = tabs[chat];
        require(t.state == TabState.None, "chat used already");
        require(hold > 0, "nothing held");
        require(hold <= balance[person], "not enough money");
        balance[person] -= hold;
        t.person = person; t.provider = provider; t.state = TabState.Open; t.openedAt = uint64(block.timestamp); t.held = hold;
        emit Opened(chat, person, provider, hold, uint64(block.timestamp));
    }

    /// 3. The router asks for its fee: one bill for each chat, in time, never more than was held.
    ///    After `billSeconds` it is too late, even if nobody has called `giveBack` yet: a person must be able to rely on that moment.
    ///    That time also runs while the router is in court, so a long case cannot lock up people's money.
    function bill(bytes32 chat, uint32 tokens, bytes32 receipt) external {
        Tab storage t = tabs[chat];
        Provider storage p = providers[t.provider];
        require(t.state != TabState.None && msg.sender == p.owner, "not your chat");
        require(t.state == TabState.Open, "not open");
        require(p.status == Status.Good, "in court or gone");
        require(block.timestamp < uint256(t.openedAt) + billSeconds, "too late to bill");
        require(receipt != bytes32(0), "no receipt, no pay");
        require(tokens > 0, "nothing to bill");
        require(tokens <= t.held / p.price, "more than was held");   // the same as tokens * price <= held, but it cannot overflow
        t.state = TabState.Billed; t.billedAt = uint64(block.timestamp); t.tokens = tokens; t.receipt = receipt;
        if (courtSeconds[t.provider] != 0) courtSecondsAtBill[chat] = courtSeconds[t.provider];
        p.lastBillAt = uint64(block.timestamp);
        emit Billed(chat, t.provider, tokens, tokens * p.price, receipt, uint64(block.timestamp));
    }

    /// Is the time to object to this bill over? Time the router spent in court since the bill does not count.
    function _objectTimeOver(bytes32 chat, Tab storage t, Provider storage p) private view returns (bool) {
        uint256 end = p.status == Status.InCourt ? p.caseAt : block.timestamp;
        uint256 inCourt = courtSeconds[t.provider] - courtSecondsAtBill[chat];
        return end >= uint256(t.billedAt) + inCourt + objectSeconds;
    }

    /// 4. "The router's own receipt shows fewer tokens than this bill." The person says it, or the app for them.
    ///    Every objected chat counts once: a person with three objected chats is in the list three times and gets three shares.
    ///    An objection is not free: if the court says "billed right", the router gets all the money held for that chat.
    function object(bytes32 chat) external {
        Tab storage t = tabs[chat];
        require(t.state != TabState.None && (msg.sender == t.person || msg.sender == app), "not your chat");
        require(t.state == TabState.Billed, "no open bill");
        Provider storage p = providers[t.provider];
        require(p.status == Status.Good, "in court or gone");
        require(!_objectTimeOver(chat, t, p), "too late to object");
        t.state = TabState.Objected; t.round = p.round;
        p.objections += 1;
        objected[t.provider][p.round].push(chat);
        emit Objected(chat, t.provider, t.person);
    }

    /// 5. Anyone can close a tab that the router has earned.
    ///    (a) Nobody objected in time: the router gets its fee and the rest of the held money goes back to the person's balance.
    ///    (b) The person objected and that case ended with "billed right": the router gets all the held money. This stays
    ///        true if the router loses a later case: that chat was judged already.
    ///    If the router's address refuses the money, it waits in the router's balance here. So a router cannot keep a
    ///    person's rest locked by refusing its own fee.
    function collect(bytes32 chat) external {
        Tab storage t = tabs[chat];
        Provider storage p = providers[t.provider];
        uint256 toRouter;
        if (t.state == TabState.Billed) {
            require(p.status != Status.Broke, "the router overcharged");
            require(_objectTimeOver(chat, t, p), "too early");
            toRouter = t.tokens * p.price;
        } else {
            require(t.state == TabState.Objected && t.round < p.round, "nothing to collect");
            toRouter = t.held;
        }
        uint256 back = t.held - toRouter;
        t.state = TabState.Paid;
        balance[t.person] += back;
        emit Collected(chat, t.provider, toRouter, back);
        if (!_send(p.owner, toRouter)) _credit(p.owner, toRouter);
    }

    /// Anyone can send the held money back to the person's balance when the router can no longer earn it: it did not bill in
    /// time, or it was found to overcharge, or it left. A router that leaves must collect its bills before it takes its
    /// deposit home: after that, whoever comes first closes the tab, by `collect` or by `giveBack`.
    function giveBack(bytes32 chat) external {
        Tab storage t = tabs[chat];
        require(t.state == TabState.Open || t.state == TabState.Billed, "nothing to give back");
        Status s = providers[t.provider].status;
        require(s == Status.Broke || s == Status.Left
            || (t.state == TabState.Open && block.timestamp >= uint256(t.openedAt) + billSeconds), "the router still has time");
        t.state = TabState.Returned;
        balance[t.person] += t.held;
        emit GivenBack(chat, t.person, t.held);
    }

    // ---------------------------------------------------------------- the court

    /// With at least one objection, anyone can take the router to court. Its deposit is locked, and it can send no bills.
    function openCase(uint8 id) external {
        Provider storage p = providers[id];
        require(p.status == Status.Good && p.objections > 0, "nothing to judge");
        p.status = Status.InCourt; p.caseAt = uint64(block.timestamp);
        emit CaseOpened(id, p.round, p.bond, p.objections);
    }

    /// 6. The court's answer. 1 = overcharged: half of the deposit is to be burned, and every objected chat is owed an equal
    ///    share of the other half, plus the money held for it (see `pay`).
    ///    Anything else = billed right: the router keeps its deposit and can collect the objected chats.
    ///    No loop and no payment in here, so a court (Kleros) can always deliver its ruling.
    function rule(uint8 id, uint8 ruling) external {
        require(msg.sender == court, "only court");
        Provider storage p = providers[id];
        require(p.status == Status.InCourt, "no open case");
        uint256 people = 0;
        if (ruling == 1) {
            people = p.objections;
            p.status = Status.Broke;
            p.burn = p.bond * BURN_PERCENT / 100;
            uint256 pot = p.bond - p.burn;
            p.each = pot / people; p.rest = pot - p.each * people; p.bond = 0;
        } else {
            _billedRight(id, p);
        }
        emit Ruled(id, ruling, p.each, people);
    }

    /// A court that stays silent must not freeze the money for ever. After four exit delays without a ruling, anyone can
    /// close the case as "billed right". So a silent court favours the router: a known limit.
    function lapse(uint8 id) external {
        Provider storage p = providers[id];
        require(p.status == Status.InCourt, "no open case");
        require(block.timestamp >= uint256(p.caseAt) + 4 * uint256(exitDelay), "the court still has time");
        _billedRight(id, p);
        emit Lapsed(id, p.round);
        emit Ruled(id, 0, 0, 0);
    }

    /// The router stays, a new round starts, and the time to object to its other bills runs on from where it stopped.
    function _billedRight(uint8 id, Provider storage p) private {
        p.status = Status.Good; p.objections = 0; p.round += 1;
        courtSeconds[id] += uint64(block.timestamp) - p.caseAt;
        caseClosedAt[id] = uint64(block.timestamp);
    }

    /// 7. After an "overcharged" ruling anyone can hand out the money, a few at a time (`from` up to, not including, `to`;
    ///    the places are those of `objectorsOf`). An address that refuses money stays unpaid and can be tried again; it
    ///    cannot block the others.
    function pay(uint8 id, uint256 from, uint256 to) external {
        Provider storage p = providers[id];
        require(p.status == Status.Broke, "not found to overcharge");
        if (p.burn != 0) {
            uint256 gone = p.burn; p.burn = 0;
            if (_send(BURN_ADDRESS, gone)) emit Burned(id, gone); else p.burn = gone;
        }
        bytes32[] storage list = objected[id][p.round];
        if (to > list.length) to = list.length;
        for (uint256 i = from; i < to; i++) {
            Tab storage t = tabs[list[i]];
            if (t.state != TabState.Objected) continue;   // paid already
            uint256 amount = p.each + t.held;
            if (i == 0) amount += p.rest;
            t.state = TabState.Returned;
            if (_send(t.person, amount)) emit Paid(id, t.person, amount); else t.state = TabState.Objected;
        }
    }

    // ---------------------------------------------------------------- leaving

    /// A router that wants its deposit back says so, takes no new chats, and waits. It can still bill the chats it has.
    function leave(uint8 id) external {
        Provider storage p = providers[id];
        require(msg.sender == p.owner && p.status == Status.Good && p.leaveAt == 0, "cannot leave");
        p.leaveAt = uint64(block.timestamp);
        emit Leaving(id, uint64(_freeAt(id, p)));
    }

    /// The wait runs from the latest of three moments: when it said it leaves, its newest bill, and the end of its newest
    /// case. So the deposit cannot go home while anybody can still object to a bill.
    function _freeAt(uint8 id, Provider storage p) private view returns (uint256 from) {
        from = p.leaveAt;
        if (p.lastBillAt > from) from = p.lastBillAt;
        if (caseClosedAt[id] > from) from = caseClosedAt[id];
        from += uint256(objectSeconds) + exitDelay;
    }

    function takeBack(uint8 id) external { takeBackTo(id, msg.sender); }
    /// The owner may name another address for the money (its own address may be a program that cannot receive any).
    function takeBackTo(uint8 id, address to) public {
        Provider storage p = providers[id];
        require(msg.sender == p.owner && p.status == Status.Good && p.leaveAt != 0, "not leaving");
        require(p.objections == 0, "answer the objections first");
        require(block.timestamp >= _freeAt(id, p), "too early");
        require(to != address(0), "no address");
        uint256 bond = p.bond;
        p.status = Status.Left; p.bond = 0;
        emit Left(id, bond);
        require(_send(to, bond), "refused");
    }

    // ---------------------------------------------------------------- reading

    /// The persons of the open round (after an "overcharged" ruling: of the round that was judged), one entry for each objected chat.
    function objectorsOf(uint8 id) public view returns (address[] memory people) {
        bytes32[] storage list = objected[id][providers[id].round];
        people = new address[](list.length);
        for (uint256 i = 0; i < list.length; i++) people[i] = tabs[list[i]].person;
    }
    /// The same list under its old name.
    function victimsOf(uint8 id) external view returns (address[] memory) { return objectorsOf(id); }
    /// The objected chats of that round, in the same order.
    function chatsOf(uint8 id) external view returns (bytes32[] memory) { return objected[id][providers[id].round]; }

    // ---------------------------------------------------------------- moving money

    function _credit(address person, uint256 amount) private {
        require(person != address(0), "no address");
        balance[person] += amount;
        emit Funded(person, amount);
    }

    /// Sends money and says whether it was taken. The receiver may be a program, so it gets a fixed amount of work and its
    /// answer is not read: it can only hurt its own payment. A caller who brings too little gas is refused, so nobody can
    /// make a payment fail on purpose that way.
    function _send(address to, uint256 amount) private returns (bool ok) {
        require(gasleft() >= GAS_BEFORE_SEND, "send more gas");
        uint256 work = GAS_FOR_RECEIVER;
        assembly { ok := call(work, to, amount, 0, 0, 0, 0) }
    }
}
