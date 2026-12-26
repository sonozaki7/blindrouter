// SPDX-License-Identifier: MIT
pragma solidity >=0.8.0 <0.9.0;

interface ITrip { function rule(uint8 id, uint8 ruling) external; }

interface IArbitratorV2 {
    function createDispute(uint256 _numberOfChoices, bytes calldata _extraData) external payable returns (uint256 disputeID);
    function arbitrationCost(bytes calldata _extraData) external view returns (uint256 cost);
}

interface IDisputeTemplateRegistry {
    function setDisputeTemplate(string memory _templateTag, string memory _templateData, string memory _templateDataMappings) external returns (uint256 templateId);
}

/// TripCourt: the court of one main contract (Meter.sol, called `trip` in the code), with two looks.
///   First look:  the room's vote. It is only written down here; it moves no money yet.
///   Second look: within the appeal time, anyone who pays the jury fee takes the case to Kleros (an online jury).
///                Kleros' own court program then calls rule() here, and this contract tells the main contract to pay or not.
/// If nobody appeals in time, anyone may press execute() and the room's answer is carried out.
/// Once a case is appealed, nobody but the Kleros court program can decide it: not the room, not the server, not us.
/// Answers everywhere: 1 = overcharged (the deposit is paid out), 2 = billed right (the deposit stays).
contract TripCourt {
    IArbitratorV2 public immutable kleros;                 // the Kleros court program (KlerosCore)
    IDisputeTemplateRegistry public immutable templates;   // where the question text is stored for the Kleros court website
    address public immutable room;                         // carries the room's vote here (the server on stage)
    uint64 public immutable appealSeconds;                 // how long the room's answer can be appealed
    address private immutable maker;
    ITrip public trip;

    struct Case {
        uint8 roomRuling;      // 0 = the room has not answered yet
        uint64 roomAt;
        bool appealed;
        bool done;
        uint8 finalRuling;     // what the main contract was told: 1 or 2
        uint8 klerosRuling;    // what Kleros said: 0 = it refused to decide, 1, 2
        uint256 klerosId;      // the Kleros case number
        address appellant;     // who paid for the second look
    }
    mapping(uint8 => Case) public cases;                   // key: the router's number in the main contract (`company` in the code)
    mapping(uint256 => uint8) private companyOf;           // Kleros case number => router

    // The two events below are the standard ones the Kleros court website listens for.
    event DisputeRequest(address indexed _arbitrator, uint256 indexed _arbitratorDisputeID, uint256 _externalDisputeID, uint256 _templateId, string _templateUri);
    event Ruling(address indexed _arbitrator, uint256 indexed _disputeID, uint256 _ruling);
    event RoomRuled(uint8 indexed company, uint8 ruling, uint64 appealUntil);
    event Appealed(uint8 indexed company, uint256 indexed klerosId, address appellant);
    event Final(uint8 indexed company, uint8 ruling, bool byKleros);

    constructor(address kleros_, address templates_, address room_, uint64 appealSeconds_) {
        kleros = IArbitratorV2(kleros_); templates = IDisputeTemplateRegistry(templates_);
        room = room_; appealSeconds = appealSeconds_; maker = msg.sender;
    }

    /// Set once, right after the main contract is made with this contract as its court.
    function bind(address trip_) external {
        require(msg.sender == maker && address(trip) == address(0), "bound already");
        trip = ITrip(trip_);
    }

    /// First look: the room's answer. Nothing is paid yet.
    function roomRules(uint8 company, uint8 ruling) external {
        require(msg.sender == room, "only the room");
        require(ruling == 1 || ruling == 2, "1 or 2");
        Case storage c = cases[company];
        require(c.roomAt == 0, "the room has answered");
        c.roomRuling = ruling; c.roomAt = uint64(block.timestamp);
        emit RoomRuled(company, ruling, c.roomAt + appealSeconds);
    }

    /// Second look: take the case to Kleros. Send the jury fee; anything above it comes back.
    function appeal(uint8 company, bytes calldata extraData, string calldata template) external payable returns (uint256 id) {
        Case storage c = cases[company];
        require(c.roomAt != 0 && !c.appealed && !c.done, "nothing to appeal");
        require(block.timestamp <= c.roomAt + appealSeconds, "too late to appeal");
        uint256 fee = kleros.arbitrationCost(extraData);
        require(msg.value >= fee, "send the jury fee");
        id = kleros.createDispute{value: fee}(2, extraData);
        uint256 templateId = templates.setDisputeTemplate("", template, "");
        c.appealed = true; c.klerosId = id; c.appellant = msg.sender;
        companyOf[id] = company;
        emit DisputeRequest(address(kleros), id, evidenceGroup(id), templateId, "");
        emit Appealed(company, id, msg.sender);
        if (msg.value > fee) { (bool ok, ) = msg.sender.call{value: msg.value - fee}(""); ok; }
    }

    /// Nobody appealed in time: anyone may carry out the room's answer.
    function execute(uint8 company) external {
        Case storage c = cases[company];
        require(c.roomAt != 0 && !c.appealed && !c.done, "nothing to carry out");
        require(block.timestamp > c.roomAt + appealSeconds, "the appeal time is not over");
        c.done = true; c.finalRuling = c.roomRuling;
        emit Final(company, c.finalRuling, false);
        trip.rule(company, c.finalRuling);
    }

    /// Called by the Kleros court program only, when its ruling is final. This is what moves the deposit.
    /// If the jury refuses to decide (0), the room's answer stands.
    function rule(uint256 id, uint256 ruling) external {
        require(msg.sender == address(kleros), "only Kleros");
        uint8 company = companyOf[id];
        Case storage c = cases[company];
        require(company != 0 && c.appealed && c.klerosId == id && !c.done, "unknown case");
        c.done = true;
        c.klerosRuling = ruling <= 2 ? uint8(ruling) : 0;
        c.finalRuling = c.klerosRuling == 0 ? c.roomRuling : c.klerosRuling;
        emit Ruling(msg.sender, id, ruling);
        emit Final(company, c.finalRuling, true);
        trip.rule(company, c.finalRuling);
    }

    /// The number that groups evidence for a case (unique to this contract).
    function evidenceGroup(uint256 id) public view returns (uint256) {
        return uint256(keccak256(abi.encodePacked(address(this), id)));
    }
}
