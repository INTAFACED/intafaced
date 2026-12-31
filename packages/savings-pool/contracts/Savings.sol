// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SignedBy} from "./SignedBy.sol";

interface IDollars {
    function balanceOf(address account) external view returns (uint256);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external;
}

/// @dev What a savings pool answers, by ERC-4626, and `permit` for its shares by ERC-2612.
interface IPool {
    function asset() external view returns (address);
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
    function deposit(uint256 assets, address receiver) external returns (uint256 shares);
    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares);
    function redeem(uint256 shares, address receiver, address owner) external returns (uint256 assets);
    function convertToAssets(uint256 shares) external view returns (uint256);
    function convertToShares(uint256 assets) external view returns (uint256);
    function maxRedeem(address owner) external view returns (uint256);
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external;
}

/**
 * @title Savings
 * @notice Moves a person's dollars between their own wallet and their own savings, and nowhere else. They sign once what may be done: which pool,
 *         how much always stays in the wallet, how much may lie in the pool at most, who may do it, and until when.
 *
 *         Whoever holds the runner's key can do no more than that. There is no address here that anything could be sent to besides the person's:
 *         the shares go to them, and the dollars come back to them. This contract holds neither, belongs to nobody and can't be changed.
 *
 *         Putting money in ends when they say so, at the end they signed, or with the next plan they sign. Bringing it back has no end: it can only
 *         make their wallet fuller. And because the shares are theirs, they can go to the pool themselves at any time, without us.
 */
contract Savings {
    struct Plan {
        address person;
        address runner;
        address pool;
        /// Putting money in never leaves less than this in the wallet.
        uint256 keep;
        /// Nothing goes in that would make the savings worth more than this.
        uint256 most;
        /// Counted by the person. A higher one takes the place of all that are lower.
        uint256 number;
        uint256 endsAt;
    }
    struct Permit {
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant PLAN_TYPEHASH = keccak256(
        "SavingsPlan(address person,address runner,address pool,uint256 keep,uint256 most,uint256 number,uint256 endsAt)"
    );
    bytes32 private constant STOP_TYPEHASH = keccak256("StopSavings(address person,uint256 number)");

    IDollars public immutable dollars;
    uint256 private _busy = 1;

    /// @notice Whether this number was used to put money in. It has the name and the answer of a signed payment's number at the token, and so has the
    ///         event: whoever keeps the books of what a wallet has promised reads both the same way.
    mapping(address person => mapping(bytes32 run => bool)) public authorizationState;
    /// @notice Whether this number was used to bring money back.
    mapping(address person => mapping(bytes32 run => bool)) public broughtBack;
    /// @notice The lowest number of a plan by which money can still go in.
    mapping(address person => uint256) public lowest;

    /// @dev The transfer out of the wallet is always the very next event.
    event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce);
    event PutIn(address indexed person, bytes32 indexed run, address indexed pool, uint256 amount, uint256 shares);
    event BroughtBack(address indexed person, bytes32 indexed run, address indexed pool, uint256 amount, uint256 shares);
    event Stopped(address indexed person, uint256 number);

    error NetworkRefused(uint256 chainId);
    error Busy();
    error NotTheRunner(address caller);
    error NotSigned();
    error NotAllowed(address token);
    error TooLate(uint256 end);
    error PlanOver(uint256 lowest);
    error RunDone(bytes32 run);
    error NoAmount();
    error OtherDollars(address asset);
    error TooLittleStays(uint256 inWallet, uint256 keep);
    error TooMuchInside(uint256 worth, uint256 most);
    error UnfairPool(uint256 given, uint256 got);
    error TransferFailed();

    modifier alone() {
        if (_busy != 1) revert Busy();
        _busy = 2;
        _;
        _busy = 1;
    }

    /// @dev Only where dollars are worth nothing: nobody from outside has looked at this yet.
    constructor(address dollars_) {
        if (block.chainid != 84532 && block.chainid != 31337) revert NetworkRefused(block.chainid);
        dollars = IDollars(dollars_);
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("INTAFACED Savings"), keccak256("1"), block.chainid, address(this))
        );
    }

    /// @notice Hands in what the person signed for the two tokens, so that this contract may move what the plan allows. One that somebody else handed
    ///         in a moment ago is no reason to stop: what counts is what the tokens say afterwards.
    function allow(address person, address pool, uint256 deadline, Permit calldata forDollars, Permit calldata forShares) external {
        try dollars.permit(person, address(this), type(uint256).max, deadline, forDollars.v, forDollars.r, forDollars.s) {} catch {}
        try IPool(pool).permit(person, address(this), type(uint256).max, deadline, forShares.v, forShares.r, forShares.s) {} catch {}
        // A permit that ran out of gas would look like one that was handed in before, and whoever estimates the gas for this would never notice.
        if (dollars.allowance(person, address(this)) < 1 << 255) revert NotAllowed(address(dollars));
        if (IPool(pool).allowance(person, address(this)) < 1 << 255) revert NotAllowed(pool);
    }

    /// @notice From here on no plan up to this number puts money in. What is inside stays theirs, and can still be brought back.
    function stop(uint256 number) external {
        _stop(msg.sender, number);
    }

    /// @notice The same for somebody who can't pay a network fee. Anybody may hand it in.
    function stopSigned(address person, uint256 number, bytes calldata signature) external {
        if (!SignedBy.isSignedBy(person, _digest(keccak256(abi.encode(STOP_TYPEHASH, person, number))), signature)) revert NotSigned();
        _stop(person, number);
    }

    function _stop(address person, uint256 number) private {
        if (number >= lowest[person]) lowest[person] = number == type(uint256).max ? number : number + 1;
        emit Stopped(person, number);
    }

    /// @param run What this one is called. It happens once.
    /// @param before It happens before this second, or never.
    function putIn(Plan calldata plan, bytes calldata signature, bytes32 run, uint256 amount, uint256 before)
        external
        alone
        returns (uint256 shares)
    {
        _check(plan, signature, before);
        if (block.timestamp >= plan.endsAt) revert TooLate(plan.endsAt);
        address person = plan.person;
        if (plan.number < lowest[person]) revert PlanOver(lowest[person]);
        if (authorizationState[person][run]) revert RunDone(run);
        if (amount == 0) revert NoAmount();
        IPool pool = IPool(plan.pool);
        if (pool.asset() != address(dollars)) revert OtherDollars(pool.asset());
        lowest[person] = plan.number;
        authorizationState[person][run] = true;

        uint256 here = dollars.balanceOf(address(this));
        uint256 had = pool.balanceOf(person);
        emit AuthorizationUsed(person, run);
        _sure(address(dollars), abi.encodeCall(IDollars.transferFrom, (person, address(this), amount)));
        _sure(address(dollars), abi.encodeCall(IDollars.approve, (plan.pool, amount)));
        pool.deposit(amount, person);

        // What the pool says it did counts for nothing. What the person has now does.
        if (dollars.balanceOf(address(this)) != here) revert UnfairPool(amount, dollars.balanceOf(address(this)));
        shares = pool.balanceOf(person) - had;
        uint256 worth = pool.convertToAssets(shares);
        if (worth + _dust(amount) < amount) revert UnfairPool(amount, worth);
        uint256 inside = pool.convertToAssets(had + shares);
        if (inside > plan.most) revert TooMuchInside(inside, plan.most);
        uint256 left = dollars.balanceOf(person);
        if (left < plan.keep) revert TooLittleStays(left, plan.keep);
        emit PutIn(person, run, plan.pool, amount, shares);
    }

    /// @notice Exactly this amount, back into the person's own wallet.
    function bringBack(Plan calldata plan, bytes calldata signature, bytes32 run, uint256 amount, uint256 before)
        external
        alone
        returns (uint256 shares)
    {
        IPool pool = _begin(plan, signature, run, before);
        if (amount == 0) revert NoAmount();
        uint256 fair = pool.convertToShares(amount);
        (uint256 had, uint256 hadShares) = (dollars.balanceOf(plan.person), pool.balanceOf(plan.person));
        pool.withdraw(amount, plan.person, plan.person);
        uint256 got = dollars.balanceOf(plan.person) - had;
        if (got != amount) revert UnfairPool(amount, got);
        shares = hadShares - pool.balanceOf(plan.person);
        if (shares > fair + _dust(fair)) revert UnfairPool(shares, fair);
        emit BroughtBack(plan.person, run, plan.pool, amount, shares);
    }

    /// @notice All that the pool pays out right now, and at least `least`.
    function bringAll(Plan calldata plan, bytes calldata signature, bytes32 run, uint256 least, uint256 before)
        external
        alone
        returns (uint256 amount)
    {
        IPool pool = _begin(plan, signature, run, before);
        uint256 shares = pool.maxRedeem(plan.person);
        if (shares == 0) revert NoAmount();
        uint256 fair = pool.convertToAssets(shares);
        (uint256 had, uint256 hadShares) = (dollars.balanceOf(plan.person), pool.balanceOf(plan.person));
        pool.redeem(shares, plan.person, plan.person);
        amount = dollars.balanceOf(plan.person) - had;
        if (amount + _dust(fair) < fair || amount < least || amount == 0) revert UnfairPool(fair, amount);
        uint256 taken = hadShares - pool.balanceOf(plan.person);
        if (taken > shares) revert UnfairPool(shares, taken);
        emit BroughtBack(plan.person, run, plan.pool, amount, taken);
    }

    /// @dev Also by a plan that is over: it was signed, and this only goes to the person.
    function _begin(Plan calldata plan, bytes calldata signature, bytes32 run, uint256 before) private returns (IPool) {
        _check(plan, signature, before);
        if (broughtBack[plan.person][run]) revert RunDone(run);
        broughtBack[plan.person][run] = true;
        return IPool(plan.pool);
    }

    function _check(Plan calldata plan, bytes calldata signature, uint256 before) private view {
        if (msg.sender != plan.runner) revert NotTheRunner(msg.sender);
        if (block.timestamp >= before) revert TooLate(before);
        bytes32 said = keccak256(
            abi.encode(
                PLAN_TYPEHASH, plan.person, plan.runner, plan.pool, plan.keep, plan.most, plan.number, plan.endsAt
            )
        );
        if (!SignedBy.isSignedBy(plan.person, _digest(said), signature)) revert NotSigned();
    }

    function _digest(bytes32 said) private view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), said));
    }

    /// @dev Pools round in their own favour. More than a hundredth of a percent is no rounding.
    function _dust(uint256 amount) private pure returns (uint256) {
        return amount / 10_000 + 2;
    }

    /// @dev For tokens that answer with nothing as well as for those that answer with yes or no.
    function _sure(address token, bytes memory data) private {
        (bool ok, bytes memory answer) = token.call(data);
        if (!ok || (answer.length == 0 ? token.code.length == 0 : !abi.decode(answer, (bool)))) revert TransferFailed();
    }
}
