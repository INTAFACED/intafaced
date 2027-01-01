// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SignedBy} from "./SignedBy.sol";

interface IDollars {
    function balanceOf(address account) external view returns (uint256);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external;
    function transferWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        bytes calldata signature
    ) external;
}

/// @dev What the dollars trade at: a price feed of Chainlink, or a practice one that answers in the same words.
interface IPrice {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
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
 * @notice Moves a person's dollars between their own wallet and their own savings. They sign once what may be done: which pool, how much always stays in
 *         the wallet, how much may lie in the pool at most, who may do it, and until when.
 *
 *         Whoever holds the runner's key can do no more than that: the shares go to the person, and the dollars come back to them. To anybody else
 *         dollars go only by a payment that the person signed at the dollars themselves, for that payee, that amount and once (`payWith`). This contract
 *         holds neither, belongs to nobody and can't be changed.
 *
 *         Putting money in ends when they say so, at the end they signed, or with the next plan they sign. Bringing it back has no end: it can only
 *         make their wallet fuller. Nothing goes in while the dollars don't trade at a dollar, or nobody can say what they trade at, and that holds up
 *         nothing that comes out. And because the shares are theirs, they can go to the pool themselves at any time, without us.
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
    /// What the person signed at the dollars, by ERC-3009.
    struct Payment {
        address to;
        uint256 value;
        uint256 validAfter;
        uint256 validBefore;
        bytes32 nonce;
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

    /// In hundred-millionths of a dollar: nothing goes in below $0.99 or above $1.01.
    int256 private constant LOWEST_PRICE = 99_000_000;
    int256 private constant HIGHEST_PRICE = 101_000_000;
    /// A price that stands still is written once a day. An hour more, because that isn't to the second.
    uint256 private constant PRICE_LASTS = 25 hours;

    IDollars public immutable dollars;
    IPrice public immutable price;
    uint256 private _busy = 1;

    /// @notice Whether this number was used to put money in. It has the name and the answer of a signed payment's number at the token, and so has the
    ///         event: whoever keeps the books of what a wallet has promised reads both the same way.
    mapping(address person => mapping(bytes32 run => bool)) public authorizationState;
    /// @notice Whether this number was used to bring money back.
    mapping(address person => mapping(bytes32 run => bool)) public broughtBack;
    /// @notice The lowest number of a plan by which money can still go in.
    mapping(address person => uint256) public lowest;
    /// @notice The one plan that puts money in under this number: the hash that was signed, or zero.
    mapping(address person => mapping(uint256 number => bytes32)) public planAt;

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
    error NumberTaken(uint256 number);
    error RunDone(bytes32 run);
    error DollarOff(int256 price);
    error PriceTooOld(uint256 updatedAt);
    error NoAmount();
    error OtherDollars(address asset);
    error TooLittleStays(uint256 inWallet, uint256 keep);
    error TooMuchInside(uint256 worth, uint256 most);
    error UnfairPool(uint256 given, uint256 got);
    error MoreThanThePayment(uint256 amount, uint256 value);
    error NotPaid(uint256 left, uint256 expected);
    error TransferFailed();

    modifier alone() {
        if (_busy != 1) revert Busy();
        _busy = 2;
        _;
        _busy = 1;
    }

    /// @dev Only where dollars are worth nothing: nobody from outside has looked at this yet.
    constructor(address dollars_, address price_) {
        if (block.chainid != 84532 && block.chainid != 31337) revert NetworkRefused(block.chainid);
        dollars = IDollars(dollars_);
        price = IPrice(price_);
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
        _onlyPlan(plan.person, plan.number, _check(plan, signature, before));
        if (block.timestamp >= plan.endsAt) revert TooLate(plan.endsAt);
        address person = plan.person;
        if (plan.number < lowest[person]) revert PlanOver(lowest[person]);
        if (authorizationState[person][run]) revert RunDone(run);
        if (amount == 0) revert NoAmount();
        _dollarIsADollar();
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
        _check(plan, signature, before);
        shares = _bring(plan.person, plan.pool, run, amount);
    }

    /// @notice Pays somebody out of savings in one go: what the wallet lacks comes out, and the payment goes. Both happen or neither does.
    ///
    ///         The person signs the payment itself, as any other from their wallet, and nothing besides. So whoever counts and limits what leaves the wallet
    ///         sees an ordinary payment. Anybody may hand it in, also when none of our services runs: it pays only whom they signed it for, and once.
    /// @param amount What comes out of savings for it. The rest of the payment is in the wallet.
    function payWith(address person, address pool, uint256 amount, Payment calldata payment, bytes calldata signature)
        external
        alone
        returns (uint256 shares)
    {
        if (amount > payment.value) revert MoreThanThePayment(amount, payment.value);
        uint256 had = dollars.balanceOf(person);
        shares = _bring(person, pool, payment.nonce, amount);
        dollars.transferWithAuthorization(
            person, payment.to, payment.value, payment.validAfter, payment.validBefore, payment.nonce, signature
        );
        uint256 left = dollars.balanceOf(person);
        if (left + payment.value != had + amount) revert NotPaid(left, had + amount - payment.value);
    }

    /// @dev Exactly this amount, from the person's shares into the person's wallet.
    function _bring(address person, address from, bytes32 run, uint256 amount) private returns (uint256 shares) {
        _once(person, run);
        if (amount == 0) revert NoAmount();
        IPool pool = IPool(from);
        uint256 fair = pool.convertToShares(amount);
        (uint256 had, uint256 hadShares) = (dollars.balanceOf(person), pool.balanceOf(person));
        pool.withdraw(amount, person, person);
        uint256 got = dollars.balanceOf(person) - had;
        if (got != amount) revert UnfairPool(amount, got);
        shares = hadShares - pool.balanceOf(person);
        if (shares > fair + _dust(fair)) revert UnfairPool(shares, fair);
        emit BroughtBack(person, run, from, amount, shares);
    }

    /// @notice All that the pool pays out right now, and at least `least`.
    function bringAll(Plan calldata plan, bytes calldata signature, bytes32 run, uint256 least, uint256 before)
        external
        alone
        returns (uint256 amount)
    {
        _check(plan, signature, before);
        _once(plan.person, run);
        IPool pool = IPool(plan.pool);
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
    function _once(address person, bytes32 run) private {
        if (broughtBack[person][run]) revert RunDone(run);
        broughtBack[person][run] = true;
    }

    /// @dev Two different plans under one number would both count. So the first that puts money in is the one.
    function _onlyPlan(address person, uint256 number, bytes32 said) private {
        bytes32 known = planAt[person][number];
        if (known == 0) planAt[person][number] = said;
        else if (known != said) revert NumberTaken(number);
    }

    /// @dev Only for what goes in. Nobody waits for a price to have their own money back or to pay with it.
    function _dollarIsADollar() private view {
        (, int256 answer,, uint256 updatedAt,) = price.latestRoundData();
        if (updatedAt > block.timestamp || block.timestamp - updatedAt > PRICE_LASTS) revert PriceTooOld(updatedAt);
        if (price.decimals() != 8 || answer < LOWEST_PRICE || answer > HIGHEST_PRICE) revert DollarOff(answer);
    }

    function _check(Plan calldata plan, bytes calldata signature, uint256 before)
        private
        view
        returns (bytes32 said)
    {
        if (msg.sender != plan.runner) revert NotTheRunner(msg.sender);
        if (block.timestamp >= before) revert TooLate(before);
        said = keccak256(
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
