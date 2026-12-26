// SPDX-License-Identifier: MIT
pragma solidity >=0.8.0 <0.9.0;

interface ITrip {
    function pledge(uint8 id, bytes32 pledgeHash_, uint64 keepSeconds_) external payable;
    function leave(uint8 id) external;
    function takeBack(uint8 id) external;
    function pay(uint8 id, uint256 from, uint256 to) external;
}

/// Always refuses incoming money. Used as a payout address.
contract RefusePay {
    receive() external payable { revert("no"); }
    fallback() external payable { revert("no"); }
}

/// When paid, calls pay again on the same company.
contract ReenterPay {
    address public trip;
    uint8 public id;
    uint256 public seen;
    constructor(address trip_, uint8 id_) { trip = trip_; id = id_; }
    receive() external payable {
        seen += 1;
        ITrip(trip).pay(id, 0, 1000);
    }
}

/// A company owner that can pledge and leave, but cannot receive money back.
contract MuteOwner {
    function fund() external payable {}
    function pledge(address trip, uint8 id, bytes32 pledgeHash_, uint64 keepSeconds_) external payable {
        ITrip(trip).pledge{value: msg.value}(id, pledgeHash_, keepSeconds_);
    }
    function leave(address trip, uint8 id) external {
        ITrip(trip).leave(id);
    }
    function takeBack(address trip, uint8 id) external {
        ITrip(trip).takeBack(id);
    }
}
