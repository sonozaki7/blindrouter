// SPDX-License-Identifier: MIT
pragma solidity >=0.8.0 <0.9.0;

/// Only for meter-test.js. Never part of the show.
/// Actor: an account that is a program. It can play a person, a router's owner or a court, and it can misbehave
/// while money is being sent to it.
contract Actor {
    enum Mode { Accept, Refuse, CallBack, BurnGas, HugeAnswer }
    Mode public mode;
    address public target; bytes public data;   // CallBack: what it tries while it is being paid
    uint256 public tries;                       // how often it tried
    uint256 public wins;                        // how often that call went through
    bytes32 public reason;                      // the start of the contract's answer when it was refused

    function set(Mode mode_, address target_, bytes calldata data_) external {
        mode = mode_; target = target_; data = data_; tries = 0; wins = 0; reason = 0;
    }

    /// Do any call as this account, with the money sent along.
    function act(address to, bytes calldata what) external payable {
        (bool ok, bytes memory out) = to.call{value: msg.value}(what);
        if (!ok) assembly { revert(add(out, 32), mload(out)) }
    }

    receive() external payable {
        if (mode == Mode.Refuse) revert("no thanks");
        if (mode == Mode.BurnGas) while (true) {}
        if (mode == Mode.HugeAnswer) assembly { revert(0, 180000) }
        if (mode == Mode.CallBack) {
            tries += 1;
            (bool ok, bytes memory out) = target.call(data);
            if (ok) wins += 1;
            else if (out.length >= 100) { bytes32 r; assembly { r := mload(add(out, 100)) } reason = r; }
        }
    }
}
