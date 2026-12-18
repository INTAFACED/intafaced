// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20Minimal} from "../amm/IERC20Minimal.sol";

/**
 * TREASURY YIELD VAULT — Protocol Plane (board S-L5 / §36).
 *
 * Contract half of tokenised T-bill yield. Deposits are refuse-closed until
 * the deployer supplies a non-zero licence hash at construction. The hash is
 * immutable: the platform cannot later "turn yield on" with an admin key.
 *
 * Each deposit mints shares to the depositor and only the holder of shares can
 * burn them. Yield is whatever raises the vault's token balance, split pro rata.
 * No owner, no admin. Rounding always favours the shares that stay.
 *
 * The licence *content* is Class X (Nitro human / counsel). This contract
 * does not invent a jurisdiction or a coupon.
 */
contract TreasuryYieldVault {
    /** Virtual shares and one virtual token unit: a donation cannot price the next depositor out of its shares. */
    uint256 private constant VIRTUAL_SHARES = 1e6;

    address public immutable token;
    bytes32 public immutable licenceHash;

    uint256 public totalShares;
    mapping(address => uint256) public sharesOf;

    error LicenceUnset();
    uint256 private entered = 1;

    error Reentered();
    error BadConfig();
    error BadAmount();
    error TransferFailed();

    event Deposited(address indexed from, uint256 amount, uint256 shares);
    event Withdrawn(address indexed to, uint256 amount, uint256 shares);

    constructor(address token_, bytes32 licenceHash_) {
        if (token_ == address(0)) revert BadConfig();
        token = token_;
        licenceHash = licenceHash_;
    }

    /** Deposits are measured by balance, so no call may nest inside another. */
    modifier once() {
        if (entered != 1) revert Reentered();
        entered = 2;
        _;
        entered = 1;
    }

    function deposit(uint256 amount) external once returns (uint256 shares) {
        if (licenceHash == bytes32(0)) revert LicenceUnset();
        if (amount == 0) revert BadAmount();
        uint256 before = totalAssets();
        if (!IERC20Minimal(token).transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        // Credit what arrived, so a token that takes a fee on transfer is never over-credited.
        uint256 received = totalAssets() - before;
        shares = (received * (totalShares + VIRTUAL_SHARES)) / (before + 1);
        if (shares == 0) revert BadAmount();
        totalShares += shares;
        sharesOf[msg.sender] += shares;
        emit Deposited(msg.sender, received, shares);
    }

    /** Takes out an exact amount, burning the caller's shares for it. */
    function withdraw(uint256 amount) external once returns (uint256 shares) {
        uint256 assets = totalAssets() + 1;
        shares = (amount * (totalShares + VIRTUAL_SHARES) + assets - 1) / assets;
        _pay(shares, amount);
    }

    /** Burns the caller's shares for their part of everything the vault holds. */
    function redeem(uint256 shares) external once returns (uint256 amount) {
        amount = _toAssets(shares);
        _pay(shares, amount);
    }

    function totalAssets() public view returns (uint256) {
        return IERC20Minimal(token).balanceOf(address(this));
    }

    function assetsOf(address holder) external view returns (uint256) {
        return _toAssets(sharesOf[holder]);
    }

    function _toAssets(uint256 shares) private view returns (uint256) {
        return (shares * (totalAssets() + 1)) / (totalShares + VIRTUAL_SHARES);
    }

    function _pay(uint256 shares, uint256 amount) private {
        if (amount == 0 || shares > sharesOf[msg.sender]) revert BadAmount();
        sharesOf[msg.sender] -= shares;
        totalShares -= shares;
        if (!IERC20Minimal(token).transfer(msg.sender, amount)) revert TransferFailed();
        emit Withdrawn(msg.sender, amount, shares);
    }
}
