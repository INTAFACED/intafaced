// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TreasuryYieldVault} from "../../contracts/vaults/TreasuryYieldVault.sol";
import {MockERC20Dec} from "../../contracts/test/MockERC20Dec.sol";

/**
 * Stateful and attack tests on the treasury yield vault's shares (#16106). The handler deposits,
 * withdraws exact amounts, redeems shares and raises the vault's balance (a gain, or a gift sent
 * straight to it) in random order; each call checks that no share is minted or paid for free and
 * that the price of a share never falls. Tests only: the vault itself is not changed.
 */
interface LendingVaultTreasuryVm {
    function prank(address) external;
}

LendingVaultTreasuryVm constant vm = LendingVaultTreasuryVm(address(uint160(uint256(keccak256("hevm cheat code")))));

abstract contract LendingVaultTreasuryMath {
    uint256 internal constant VIRTUAL_SHARES = 1e6;

    function _bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        if (hi <= lo) return lo;
        return lo + (x % (hi - lo + 1));
    }

    /**
     * What the vault holds and the shares out, with its virtual offsets.
     */
    function _sharePrice(TreasuryYieldVault vault) internal view returns (uint256 assets, uint256 shares) {
        return (vault.totalAssets() + 1, vault.totalShares() + VIRTUAL_SHARES);
    }
}

contract LendingVaultTreasuryHandler is LendingVaultTreasuryMath {
    TreasuryYieldVault public immutable vault;
    MockERC20Dec public immutable token;
    address[3] internal holders = [address(0xA11CE), address(0xB0B), address(0xCA401)];
    /**
     * The first rule a call broke, empty while none has.
     */
    string public broken;
    uint256 public exits;

    constructor() {
        token = new MockERC20Dec(6);
        vault = new TreasuryYieldVault(address(token), keccak256("TEST programme"));
        for (uint256 i = 0; i < holders.length; i++) {
            vm.prank(holders[i]);
            token.approve(address(vault), type(uint256).max);
        }
    }

    function holderCount() external pure returns (uint256) {
        return 3;
    }

    function holderAt(uint256 i) external view returns (address) {
        return holders[i];
    }

    function deposit(uint256 who, uint256 amount) external {
        address h = holders[who % holders.length];
        amount = _bound(amount, 1, 1e18);
        token.mint(h, amount);
        (uint256 a0, uint256 s0) = _sharePrice(vault);
        vm.prank(h);
        try vault.deposit(amount) returns (uint256 minted) {
            (uint256 a1, uint256 s1) = _sharePrice(vault);
            _noDrop(a0, s0, a1, s1, "a deposit lowered the share price");
            if ((minted * a1) / s1 > amount) _break("a deposit minted shares worth more than it brought");
        } catch {}
    }

    function withdraw(uint256 who, uint256 amount) external {
        address h = holders[who % holders.length];
        uint256 have = vault.assetsOf(h);
        if (have == 0) return;
        amount = _bound(amount, 1, have);
        (uint256 a0, uint256 s0) = _sharePrice(vault);
        uint256 held = vault.sharesOf(h);
        uint256 bal0 = token.balanceOf(h);
        vm.prank(h);
        try vault.withdraw(amount) returns (uint256 burned) {
            exits++;
            if (token.balanceOf(h) - bal0 != amount) _break("a withdrawal paid a different amount");
            if (held - vault.sharesOf(h) != burned) _break("a withdrawal burned other shares than it said");
            if (amount * s0 > burned * a0) _break("a withdrawal paid more than the shares it burned were worth");
            (uint256 a1, uint256 s1) = _sharePrice(vault);
            _noDrop(a0, s0, a1, s1, "a withdrawal lowered the share price");
        } catch {
            _break("a holder could not take out what its shares are worth");
        }
    }

    function redeem(uint256 who, uint256 shares) external {
        address h = holders[who % holders.length];
        uint256 held = vault.sharesOf(h);
        if (held == 0) return;
        shares = _bound(shares, 1, held);
        (uint256 a0, uint256 s0) = _sharePrice(vault);
        uint256 bal0 = token.balanceOf(h);
        vm.prank(h);
        try vault.redeem(shares) returns (uint256 got) {
            exits++;
            if (token.balanceOf(h) - bal0 != got) _break("a redeem paid a different amount");
            if (got * s0 > shares * a0) _break("a redeem paid more than the shares were worth");
            (uint256 a1, uint256 s1) = _sharePrice(vault);
            _noDrop(a0, s0, a1, s1, "a redeem lowered the share price");
        } catch {}
    }

    /**
     * A gain, or a gift an attacker sends straight to the vault.
     */
    function gain(uint256 amount) external {
        token.mint(address(vault), _bound(amount, 1, 1e15));
    }

    function _noDrop(uint256 a0, uint256 s0, uint256 a1, uint256 s1, string memory why) internal {
        if (a1 * s0 < a0 * s1) _break(why);
    }

    function _break(string memory why) internal {
        if (bytes(broken).length == 0) broken = why;
    }
}

contract LendingVaultTreasuryInvariantTest is LendingVaultTreasuryMath {
    LendingVaultTreasuryHandler internal handler;
    TreasuryYieldVault internal vault;

    function setUp() public {
        handler = new LendingVaultTreasuryHandler();
        vault = handler.vault();
    }

    function targetContracts() public view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(handler);
    }

    // Catches: a deposit, exact withdrawal or redeem that rounds for the caller (free shares, a falling share price, a
    // holder unable to take out its shares' worth) in some order of gains and exits the fixed-sequence tests never try.
    /// forge-config: default.invariant.runs = 96
    /// forge-config: default.invariant.depth = 50
    function invariant_no_call_rounds_for_the_caller() public view {
        string memory why = handler.broken();
        require(bytes(why).length == 0, why);
    }

    // Catches: shares minted or burned outside a holder's balance, or holders owed more than the vault holds.
    /// forge-config: default.invariant.runs = 96
    /// forge-config: default.invariant.depth = 50
    function invariant_holders_are_owed_no_more_than_the_vault_holds() public view {
        uint256 shares;
        uint256 owed;
        for (uint256 i = 0; i < handler.holderCount(); i++) {
            address h = handler.holderAt(i);
            shares += vault.sharesOf(h);
            owed += vault.assetsOf(h);
        }
        require(shares == vault.totalShares(), "shares do not add up");
        require(owed <= vault.totalAssets(), "holders are owed more than the vault holds");
    }

    /**
     * After every run each holder redeems everything, in turn, and is paid what its shares were worth.
     */
    function afterInvariant() public {
        for (uint256 i = 0; i < handler.holderCount(); i++) {
            address h = handler.holderAt(i);
            uint256 shares = vault.sharesOf(h);
            uint256 owed = vault.assetsOf(h);
            if (owed == 0) continue;
            vm.prank(h);
            require(vault.redeem(shares) == owed, "a holder was paid other than its shares were worth");
        }
    }
}

/**
 *  Takes 1 percent of every transfer. TEST token.
 */
contract LendingVaultFeeToken {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        _move(from, to, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) private {
        balanceOf[from] -= amount;
        balanceOf[to] += amount - amount / 100;
    }
}

/**
 *  Calls back into the vault from inside `transferFrom`, the way a token with hooks would. TEST token.
 */
contract LendingVaultHookToken {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    TreasuryYieldVault public vault;
    uint8 public reenter; // 1 deposit, 2 withdraw, 3 redeem
    bool public reentered;
    bytes4 public refusal;

    function arm(TreasuryYieldVault v, uint8 how) external {
        vault = v;
        reenter = how;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address, uint256) external pure returns (bool) {
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        uint8 how = reenter;
        if (how != 0) {
            reenter = 0;
            bool ok;
            bytes memory why;
            if (how == 1) (ok, why) = address(vault).call(abi.encodeCall(TreasuryYieldVault.deposit, (1)));
            else if (how == 2) (ok, why) = address(vault).call(abi.encodeCall(TreasuryYieldVault.withdraw, (1)));
            else (ok, why) = address(vault).call(abi.encodeCall(TreasuryYieldVault.redeem, (1)));
            reentered = ok;
            if (why.length >= 4) refusal = bytes4(why);
        }
        return true;
    }
}

contract LendingVaultTreasuryAttackTest is LendingVaultTreasuryMath {
    address internal constant ATTACKER = address(0xA77AC);
    address internal constant VICTIM = address(0x51C7);
    MockERC20Dec internal token;
    TreasuryYieldVault internal vault;

    function setUp() public {
        token = new MockERC20Dec(6);
        vault = new TreasuryYieldVault(address(token), keccak256("TEST programme"));
        vm.prank(ATTACKER);
        token.approve(address(vault), type(uint256).max);
        vm.prank(VICTIM);
        token.approve(address(vault), type(uint256).max);
    }

    // Catches: the classic inflation attack (deposit, redeem down to a few shares, send a large gift, let the
    // victim deposit, redeem) paying the attacker, or costing the victim more than one share's worth.
    /// forge-config: default.fuzz.runs = 256
    function testFuzz_an_inflation_attack_never_pays(uint96 first, uint64 keep, uint128 gift, uint96 deposit) public {
        uint256 a = _bound(first, 1, 1e15);
        token.mint(ATTACKER, a);
        vm.prank(ATTACKER);
        uint256 minted = vault.deposit(a);
        uint256 left = _bound(keep, 1, minted);
        if (left < minted && vault.assetsOf(ATTACKER) > 0) {
            vm.prank(ATTACKER);
            try vault.redeem(minted - left) {} catch {}
        }
        uint256 g = _bound(gift, 0, 1e30);
        token.mint(ATTACKER, g);
        vm.prank(ATTACKER);
        token.transfer(address(vault), g);
        uint256 spent = a + g;

        uint256 v = _bound(deposit, 1, 1e18);
        token.mint(VICTIM, v);
        uint256 before = vault.totalAssets();
        vm.prank(VICTIM);
        try vault.deposit(v) {
            // One share's worth at most: (what the vault held + 1) / the virtual shares, plus one unit.
            require(
                vault.assetsOf(VICTIM) + (before + 1) / VIRTUAL_SHARES + 1 >= v, "the victim lost more than a share"
            );
        } catch (bytes memory why) {
            require(bytes4(why) == TreasuryYieldVault.BadAmount.selector, "only a zero-share deposit may refuse");
            require(token.balanceOf(VICTIM) == v, "a refused deposit kept the victim's money");
        }

        uint256 shares = vault.sharesOf(ATTACKER);
        if (shares > 0 && vault.assetsOf(ATTACKER) > 0) {
            vm.prank(ATTACKER);
            vault.redeem(shares);
        }
        require(token.balanceOf(ATTACKER) <= spent, "the attacker came out ahead");
    }

    // Catches: a deposit of a token that takes a fee on transfer crediting the amount sent, not the amount that
    // arrived, so the next holder pays for the fee; no existing test uses such a token.
    /// forge-config: default.fuzz.runs = 256
    function testFuzz_a_fee_token_credits_only_what_arrived(uint96 first, uint96 second) public {
        LendingVaultFeeToken fee = new LendingVaultFeeToken();
        TreasuryYieldVault v = new TreasuryYieldVault(address(fee), keccak256("TEST programme"));
        uint256 x = _bound(first, 100, 1e15);
        uint256 y = _bound(second, 100, 1e15);
        fee.mint(ATTACKER, x);
        fee.mint(VICTIM, y);
        vm.prank(ATTACKER);
        fee.approve(address(v), x);
        vm.prank(VICTIM);
        fee.approve(address(v), y);
        vm.prank(ATTACKER);
        v.deposit(x);
        vm.prank(VICTIM);
        v.deposit(y);
        require(v.assetsOf(ATTACKER) <= x - x / 100, "credited more than arrived");
        require(v.assetsOf(VICTIM) <= y - y / 100, "credited more than arrived");
        require(v.assetsOf(ATTACKER) + v.assetsOf(VICTIM) <= v.totalAssets(), "owed more than held");
        uint256 shares = v.sharesOf(ATTACKER);
        vm.prank(ATTACKER);
        v.redeem(shares);
        require(v.assetsOf(VICTIM) + 2 >= y - y / 100, "the fee came out of the other holder");
    }

    // Catches: a token that calls back into the vault mid-deposit getting a second deposit, withdrawal or redeem
    // measured against a balance that has not settled; the vault's guard has no test of its own.
    function test_a_token_hook_cannot_reenter_the_vault() public {
        for (uint8 how = 1; how <= 3; how++) {
            LendingVaultHookToken hook = new LendingVaultHookToken();
            TreasuryYieldVault v = new TreasuryYieldVault(address(hook), keccak256("TEST programme"));
            hook.mint(ATTACKER, 2e6);
            vm.prank(ATTACKER);
            v.deposit(1e6);
            hook.arm(v, how);
            vm.prank(ATTACKER);
            v.deposit(1e6);
            require(!hook.reentered(), "a hook got back into the vault");
            require(hook.refusal() == TreasuryYieldVault.Reentered.selector, "refused as a re-entry");
            require(v.totalAssets() == 2e6 && v.sharesOf(ATTACKER) == v.totalShares(), "one holder, both deposits");
        }
    }
}
