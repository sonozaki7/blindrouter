// SPDX-License-Identifier: MIT
pragma solidity >=0.8.0 <0.9.0;

interface IVerifier {
    function verifyProof(uint[2] calldata a, uint[2][2] calldata b, uint[2] calldata c, uint[5] calldata pub)
        external view returns (bool);
}

/// Trip: an AI company puts a deposit behind its promise "your chat is gone N seconds after the answer".
///
/// The chain of evidence, and who writes each link here:
///   1. pledge    the company      locks a deposit behind the promise
///   2. seal      the courier      a fingerprint of (company, chat, hidden tripwire, time), and a lock on the tripwire
///   3. answered  the courier      the company has answered; the clock of the promise starts
///   4. hit       the watcher      the tripwire address was opened after the answer (the tripwire is the key that fits the lock)
///   5. claim     anyone           zero-knowledge proof: "that tripwire is line 2 of my sealed chat, pay this address"
///   6. rule      the court        broke the promise or not
///   7. pay       anyone           half of the deposit goes to the people who proved it, half is burned
///
/// Nobody can report a tripwire that was never opened: until it is opened, only its lock (a hash) is known.
/// A tripwire opened while the company was still answering proves nothing: it is noted by its lock only (`early`),
/// so the tripwire stays secret and nobody who reads the chain can open it later to frame the company.
contract Trip {
    IVerifier public immutable verifier;
    address public immutable courier;   // hides the tripwires (a sealed chip or a router in the real thing)
    address public immutable court;     // whoever rules: the room's vote on stage, Kleros in the real thing
    address public immutable watcher;   // serves the tripwire addresses and reports when one is opened
    uint64 public immutable exitDelay;  // how long a company waits for its deposit after it says it leaves
    /// Why half is burned (sent to an address nobody controls): a company could sign up pretend users, open their
    /// tripwires itself and claim its own deposit back. Whatever it claims, the burned half is gone for good.
    uint256 public constant BURN_PERCENT = 50;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    enum Status { None, Good, InCourt, Broke, Left }
    struct Provider {
        address owner; uint256 bond; bytes32 pledgeHash; Status status;
        uint32 claims;       // proven tripwires in the open round
        uint32 round;        // a "not proven" ruling starts a new round (old claims are dropped in one step)
        uint64 keepSeconds;  // the promise: the chat is gone this many seconds after the answer (0 = at once)
        uint64 leaveAt;      // when the company said it leaves (0 = it stays)
        uint64 caseAt;       // when the open case was opened
        uint256 each;        // after a "broke" ruling: what every proven person is owed
        uint256 rest;        // the few wei that do not divide evenly (they go to the first person)
        uint256 burn;        // after a "broke" ruling: the part still to be burned
    }
    struct Seal { uint8 provider; uint64 at; uint64 answeredAt; uint64 earlyAt; uint64 breachAt; bool claimed; bytes32 delivery; }

    mapping(uint8 => Provider) public providers;
    mapping(uint256 => Seal) public seals;              // fingerprint of a sealed chat => its story so far
    mapping(bytes32 => uint256) public armed;           // lock of a tripwire (its hash) => fingerprint of the chat it hides in
    mapping(uint8 => mapping(uint32 => address[])) private victims;   // company => round => who proved a tripwire
    mapping(uint8 => mapping(uint256 => bool)) public paidOut;        // company => place in the list => paid
    mapping(uint8 => uint64) public lastAnswerAt;                     // company => when its newest chat was answered (its promise for that chat runs from there)

    event Promised(uint8 indexed provider, address owner, uint256 bond, bytes32 pledgeHash, uint64 keepSeconds);
    event Sealed(uint256 indexed fingerprint, uint8 indexed provider, bytes32 lock, uint64 at);
    event Answered(uint256 indexed fingerprint, uint64 at, bytes32 delivery);
    event Early(uint256 indexed fingerprint, uint8 indexed provider, uint64 at);
    event Tripped(uint256 indexed tripwire, uint256 indexed fingerprint, uint8 indexed provider, uint64 at, string agent);
    event Claimed(uint256 indexed fingerprint, uint8 indexed provider, uint256 tripwire, address payTo);
    event CaseOpened(uint8 indexed provider, uint32 round, uint256 bond, uint256 claims);
    event Ruled(uint8 indexed provider, uint8 ruling, uint256 each, uint256 people);
    event Paid(uint8 indexed provider, address payTo, uint256 amount);
    event Burned(uint8 indexed provider, uint256 amount);
    event Leaving(uint8 indexed provider, uint64 freeAt);
    event Left(uint8 indexed provider, uint256 bond);
    event Lapsed(uint8 indexed provider, uint32 round);

    constructor(IVerifier v, address courier_, address court_, address watcher_, uint64 exitDelay_) {
        verifier = v; courier = courier_; court = court_; watcher = watcher_; exitDelay = exitDelay_;
    }

    /// 1. An AI company puts money behind its promise. `pledgeHash_` is the fingerprint of the promise text.
    function pledge(uint8 id, bytes32 pledgeHash_, uint64 keepSeconds_) external payable {
        require(id != 0 && providers[id].status == Status.None, "taken");
        require(msg.value > 0, "no bond");
        Provider storage p = providers[id];
        p.owner = msg.sender; p.bond = msg.value; p.pledgeHash = pledgeHash_; p.status = Status.Good; p.keepSeconds = keepSeconds_;
        emit Promised(id, msg.sender, msg.value, pledgeHash_, keepSeconds_);
    }

    /// 2. Before a chat is sent, the courier records its fingerprint and the lock of its tripwire. No chat text, no tripwire.
    function seal(uint256 fingerprint, uint8 provider, bytes32 lock) external {
        require(msg.sender == courier, "only courier");
        Provider storage p = providers[provider];
        require(p.status == Status.Good && p.leaveAt == 0, "no such promise");
        require(seals[fingerprint].at == 0 && fingerprint != 0, "sealed already");
        require(lock != bytes32(0) && armed[lock] == 0, "tripwire used already");
        seals[fingerprint].provider = provider; seals[fingerprint].at = uint64(block.timestamp);
        armed[lock] = fingerprint;
        emit Sealed(fingerprint, provider, lock, uint64(block.timestamp));
    }

    /// 3. The company has answered: from now on its promise runs. `delivery` is the fingerprint of the zkTLS proof file
    ///    (a notary's signature that this sealed chat went to the company's own server), or 0 when there is none.
    function answered(uint256 fingerprint, bytes32 delivery) external {
        require(msg.sender == courier, "only courier");
        Seal storage s = seals[fingerprint];
        require(s.at != 0 && s.answeredAt == 0, "not waiting for an answer");
        s.answeredAt = uint64(block.timestamp); s.delivery = delivery;
        lastAnswerAt[s.provider] = uint64(block.timestamp);
        emit Answered(fingerprint, uint64(block.timestamp), delivery);
    }

    /// 4. The watcher saw the tripwire address being opened after the promise said the chat was gone.
    ///    The tripwire must fit a lock, so a tripwire nobody opened cannot be reported.
    function hit(uint256 tripwire, string calldata agent) external {
        require(msg.sender == watcher, "only watcher");
        uint256 fingerprint = armed[keccak256(abi.encode(tripwire))];
        require(fingerprint != 0, "no such tripwire");
        Seal storage s = seals[fingerprint];
        require(s.answeredAt != 0 && block.timestamp > uint256(s.answeredAt) + providers[s.provider].keepSeconds, "the chat may still exist");
        if (s.breachAt == 0) s.breachAt = uint64(block.timestamp);
        emit Tripped(tripwire, fingerprint, s.provider, uint64(block.timestamp), agent);
    }

    /// Opened while the company was still answering (or inside the time it promised): allowed. Only the lock is named,
    /// so the tripwire is not made public and can still catch the company later.
    function early(bytes32 lock) external {
        require(msg.sender == watcher, "only watcher");
        uint256 fingerprint = armed[lock];
        require(fingerprint != 0, "no such tripwire");
        Seal storage s = seals[fingerprint];
        if (s.earlyAt == 0) s.earlyAt = uint64(block.timestamp);
        emit Early(fingerprint, s.provider, uint64(block.timestamp));
    }

    /// 5. "The tripwire that was opened is line 2 of my sealed chat." Anyone may carry the proof here;
    ///    the proof itself names who gets paid (its one-time number is `payTo`), so it cannot be stolen.
    function claim(uint256 fingerprint, uint256 tripwire, address payTo,
                   uint[2] calldata a, uint[2][2] calldata b, uint[2] calldata c) external {
        Seal storage s = seals[fingerprint];
        require(s.at != 0, "not sealed");
        require(!s.claimed, "claimed already");
        require(armed[keccak256(abi.encode(tripwire))] == fingerprint, "not this chat's tripwire");
        require(s.breachAt != 0, "not opened after the answer");
        require(payTo != address(0), "no payout address");
        Provider storage p = providers[s.provider];
        require(p.status == Status.Good || p.status == Status.InCourt, "case closed");
        uint[5] memory pub = [fingerprint, 2, tripwire, uint256(uint160(payTo)), 1];
        require(verifier.verifyProof(a, b, c, pub), "bad proof");
        s.claimed = true;
        victims[s.provider][p.round].push(payTo); p.claims += 1;
        emit Claimed(fingerprint, s.provider, tripwire, payTo);
    }

    /// With at least one proven tripwire, anyone can take the company to court. The deposit is locked.
    function openCase(uint8 id) external {
        Provider storage p = providers[id];
        require(p.status == Status.Good && p.claims > 0, "nothing to judge");
        p.status = Status.InCourt; p.caseAt = uint64(block.timestamp);
        emit CaseOpened(id, p.round, p.bond, p.claims);
    }

    /// 6. The court's answer. 1 = the promise was broken: half of the deposit is to be burned, and every proven person
    ///    is owed an equal share of the other half (see `pay`).
    ///    Anything else = not proven: the claims are dropped and the deposit stays with the company.
    ///    No loop and no payment in here, so a court (Kleros) can always deliver its ruling.
    function rule(uint8 id, uint8 ruling) external {
        require(msg.sender == court, "only court");
        Provider storage p = providers[id];
        require(p.status == Status.InCourt, "no open case");
        uint256 people = 0;
        if (ruling == 1) {
            people = p.claims;
            p.status = Status.Broke;
            p.burn = p.bond * BURN_PERCENT / 100;
            uint256 pot = p.bond - p.burn;
            p.each = pot / people; p.rest = pot - p.each * people; p.bond = 0;
        } else {
            p.status = Status.Good; p.claims = 0; p.round += 1;
        }
        emit Ruled(id, ruling, p.each, people);
    }

    /// 7. After a "broke" ruling anyone can hand out the shares, a few at a time (`from` up to, not including, `to`).
    ///    A payout address that refuses money stays unpaid and can be tried again; it cannot block the others.
    function pay(uint8 id, uint256 from, uint256 to) external {
        Provider storage p = providers[id];
        require(p.status == Status.Broke, "no broken promise");
        if (p.burn != 0) {
            uint256 gone = p.burn; p.burn = 0;
            (bool burned, ) = BURN_ADDRESS.call{value: gone}("");
            if (burned) emit Burned(id, gone); else p.burn = gone;
        }
        address[] storage v = victims[id][p.round];
        if (to > v.length) to = v.length;
        for (uint256 i = from; i < to; i++) {
            if (paidOut[id][i]) continue;
            uint256 amount = p.each;
            if (i == 0) amount += p.rest;
            paidOut[id][i] = true;
            (bool ok, ) = v[i].call{value: amount}("");
            if (ok) emit Paid(id, v[i], amount); else paidOut[id][i] = false;
        }
    }

    /// A court that stays silent must not freeze the deposit for ever. After four exit delays without a ruling,
    /// anyone can close the case as "not proven": the claims are dropped and the deposit stays with the company.
    function lapse(uint8 id) external {
        Provider storage p = providers[id];
        require(p.status == Status.InCourt, "no open case");
        require(block.timestamp >= uint256(p.caseAt) + 4 * uint256(exitDelay), "the court still has time");
        p.status = Status.Good; p.claims = 0; p.round += 1;
        emit Lapsed(id, p.round);
        emit Ruled(id, 0, 0, 0);
    }

    /// A company that wants its deposit back says so, takes no new chats, and waits: first the time it promised
    /// to keep chats, then `exitDelay`. Tripwires in chats it already has can still go off in that time.
    function leave(uint8 id) external {
        Provider storage p = providers[id];
        require(msg.sender == p.owner && p.status == Status.Good && p.leaveAt == 0, "cannot leave");
        p.leaveAt = uint64(block.timestamp);
        emit Leaving(id, uint64(block.timestamp) + p.keepSeconds + exitDelay);
    }
    function takeBack(uint8 id) external { takeBackTo(id, msg.sender); }
    /// The owner may name another address for the money (its own address may be a program that cannot receive any).
    function takeBackTo(uint8 id, address to) public {
        Provider storage p = providers[id];
        require(msg.sender == p.owner && p.status == Status.Good && p.leaveAt != 0, "not leaving");
        // The wait runs from the later of two moments: when it said it is leaving, and when its newest chat was answered.
        // So the deposit cannot go home while any chat it answered is still inside the promised time plus the exit delay.
        uint256 from = p.leaveAt > lastAnswerAt[id] ? p.leaveAt : lastAnswerAt[id];
        require(block.timestamp >= from + p.keepSeconds + exitDelay, "too early");
        require(p.claims == 0, "answer the claims first");
        require(to != address(0), "no address");
        uint256 bond = p.bond;
        p.status = Status.Left; p.bond = 0;
        (bool ok, ) = to.call{value: bond}("");
        require(ok, "refused");
        emit Left(id, bond);
    }

    function victimsOf(uint8 id) external view returns (address[] memory) { return victims[id][providers[id].round]; }
}
