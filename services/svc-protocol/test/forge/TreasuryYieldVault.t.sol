// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TreasuryYieldVault} from "../../contracts/vaults/TreasuryYieldVault.sol";
import {MockERC20Dec} from "../../contracts/test/MockERC20Dec.sol";

interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

contract TreasuryYieldVaultTest {
    address internal constant ALICE = address(0xA11CE);
    address internal constant BOB = address(0xB0B);
    MockERC20Dec internal token;
    TreasuryYieldVault internal vault;

    function setUp() public {
        token = new MockERC20Dec(6);
        vault = new TreasuryYieldVault(address(token), keccak256("TEST programme"));
    }

    function _deposit(address who, uint256 amount) internal returns (uint256) {
        token.mint(who, amount);
        vm.prank(who);
        token.approve(address(vault), amount);
        vm.prank(who);
        return vault.deposit(amount);
    }

    function _refused(address who, uint256 shares, uint256 amount) internal {
        vm.prank(who);
        try vault.redeem(shares) {
            revert("redeem must refuse");
        } catch {}
        vm.prank(who);
        try vault.withdraw(amount) {
            revert("withdraw must refuse");
        } catch {}
    }

    // Catches: a vault that takes deposits with no programme recorded, or shares that pay out anything but the deposit and its part of the gain.
    function test_each_depositor_redeems_the_deposit_and_its_share_of_the_gain() public {
        TreasuryYieldVault unlicensed = new TreasuryYieldVault(address(token), bytes32(0));
        token.mint(address(this), 1e6);
        token.approve(address(unlicensed), 1e6);
        try unlicensed.deposit(1e6) {
            revert("no programme, no deposit");
        } catch (bytes memory why) {
            require(bytes4(why) == TreasuryYieldVault.LicenceUnset.selector, "refused for the licence");
        }

        uint256 a = _deposit(ALICE, 300e6);
        uint256 b = _deposit(BOB, 100e6);
        token.mint(address(vault), 20e6); // a 5 percent TEST gain

        _refused(address(this), 1e6, 1e6);
        _refused(BOB, b + 1, 106e6);

        vm.prank(ALICE);
        uint256 gotA = vault.redeem(a);
        vm.prank(BOB);
        uint256 gotB = vault.redeem(b);
        require(gotA <= 315e6 && gotA >= 315e6 - 1, "alice: 300 plus 15");
        require(gotB <= 105e6 && gotB >= 105e6 - 1, "bob: 100 plus 5");
        require(vault.totalShares() == 0, "all shares burned");
        _refused(ALICE, 1, 1);
    }

    // Catches: rounding that stops favouring the shares that stay.
    function testFuzz_round_trip_never_profits(uint96 first, uint96 donated, uint96 second) public {
        uint256 x = uint256(first) % 1e15 + 1;
        uint256 y = uint256(second) % 1e15 + 1e6;
        uint256 gift = uint256(donated) % 1e12;
        _deposit(ALICE, x);
        token.mint(address(vault), gift);
        uint256 minted = _deposit(BOB, y);
        vm.prank(BOB);
        uint256 back = vault.redeem(minted);
        require(back <= y, "no profit from a round trip");
        require(y - back <= gift / 1e6 + 2, "a donation costs the next depositor next to nothing");
    }
}
