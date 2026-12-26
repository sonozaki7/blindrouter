// SPDX-License-Identifier: MIT
pragma solidity >=0.8.0 <0.9.0;

/// CreditDesk: a play desk that turns play dollars into Meter credits on a private local chain.
///
/// Words used here:
///   coin         a token: a number kept by a contract, moved by calling that contract. Not the chain's own money.
///   ERC-20       the usual set of functions a coin contract offers, so wallets and other contracts can use it.
///   decimals     how many digits sit after the point. 6 decimals means 1 coin is written as 1000000.
///   mint         create new coins and give them to an address.
///   approve      the owner of coins lets another address spend up to some amount of them.
///   allowance    how much is still allowed.
///   transferFrom the allowed address moves coins from the owner to someone else.
///   native coins the chain's own money (here: test coins on a local chain). Meter counts 1 credit as 1e18 of them.
///   Meter        the contract that holds a person's credits (see Meter.sol). fund() adds credits when native coins are sent.
///   desk         this contract. It takes play dollars and pays the Meter with native coins it already holds.
///
/// 1 play dollar (1e6 of the coin) becomes 1 credit (1e18 native coins), so the desk sends usdcAmount * 1e12.

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IMeter {
    function fund(address person) external payable;
}

/// TestUSDC: a play coin. Anyone may mint (create) more of it. It is not real USDC and has no value.
contract TestUSDC {
    string public constant name = "Test USDC";
    string public constant symbol = "tUSDC";
    uint8  public constant decimals = 6;     // 1 coin is written as 1_000_000, the same as real USDC

    uint256 public totalSupply;                                          // how many coins exist
    mapping(address => uint256) public balanceOf;                        // address => how many coins it holds
    mapping(address => mapping(address => uint256)) public allowance;    // owner => spender => how many the spender may still take

    event Transfer(address indexed from, address indexed to, uint256 amount);
    event Approval(address indexed owner, address indexed spender, uint256 amount);

    /// Anyone may create coins for any address. This is a play coin for a hackathon demo, not real money.
    function mint(address to, uint256 amount) external {
        require(to != address(0), "no address");
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    /// The owner moves their own coins to another address.
    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    /// The owner lets `spender` take up to `amount` of their coins. A later approve replaces the old number.
    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /// The spender moves coins from `from` to `to`, if the owner allowed it. Returns false only if this function
    /// itself chose to say no; here a missing allowance or a missing balance stops the whole call instead.
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "not allowed");
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - amount;
        _move(from, to, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) private {
        require(to != address(0), "no address");
        require(balanceOf[from] >= amount, "not enough coins");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}

/// CreditDesk holds native test coins sent to it. A person (or their app) pays play dollars; the desk
/// sends the matching native coins into the Meter as that person's credits.
/// There is no owner and no withdrawal. This is a stand-in for a swap in a real service: in a real
/// service the play dollars would be exchanged for native coins; here the desk is filled beforehand.
contract CreditDesk {
    address public immutable usdc;   // the play coin this desk takes

    event Deposited(address indexed meter, address indexed person, uint256 usdcAmount);

    constructor(address usdc_) {
        require(usdc_ != address(0), "no coin");
        usdc = usdc_;
    }

    /// Native test coins sent here without calling a function are kept, so the desk can pay the Meter later.
    receive() external payable {}

    /// Takes usdcAmount of the play coin from the caller, then puts usdcAmount * 1e12 native coins
    /// into the person's Meter balance. 1e12 because the coin has 6 decimals and 1 credit is 1e18.
    /// Refuses amount 0, a desk that holds too few native coins, and a coin that answers transferFrom with false.
    function deposit(address meter, address person, uint256 usdcAmount) external {
        require(usdcAmount > 0, "amount is 0");
        uint256 nativeAmount = usdcAmount * 1e12;
        require(address(this).balance >= nativeAmount, "desk has too few coins");
        require(IERC20(usdc).transferFrom(msg.sender, address(this), usdcAmount), "the coin was not taken");
        IMeter(meter).fund{value: nativeAmount}(person);
        emit Deposited(meter, person, usdcAmount);
    }
}
