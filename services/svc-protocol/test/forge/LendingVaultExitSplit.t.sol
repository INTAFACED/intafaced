// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CrewVault} from "../../contracts/vaults/CrewVault.sol";
import {LegacyVault} from "../../contracts/vaults/LegacyVault.sol";
import {MockERC20Dec} from "../../contracts/test/MockERC20Dec.sol";

/**
 * Random-order attack tests on the two vaults that split by basis points: crew members leaving in any
 * order around deposits, and heirs claiming tranches in any order and more than once. Tests only.
 */
interface LendingVaultExitSplitVm {
    function prank(address) external;
    function warp(uint256) external;
}

LendingVaultExitSplitVm constant vm = LendingVaultExitSplitVm(address(uint160(uint256(keccak256("hevm cheat code")))));

contract LendingVaultExitSplitTest {
    uint256 internal constant BPS = 10_000;

    function _bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        if (hi <= lo) return lo;
        return lo + (x % (hi - lo + 1));
    }

    /**
     * n parts of 10_000, each at least 1, drawn from the seed.
     */
    function _split(uint256 seed, uint256 n) internal pure returns (uint16[] memory parts) {
        parts = new uint16[](n);
        uint256 left = BPS;
        for (uint256 i = 0; i < n - 1; i++) {
            uint256 p = _bound(uint256(keccak256(abi.encode(seed, i))), 1, left - (n - 1 - i));
            parts[i] = uint16(p);
            left -= p;
        }
        parts[n - 1] = uint16(left);
    }

    function _order(uint256 seed, uint256 n) internal pure returns (uint256[] memory order) {
        order = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            order[i] = i;
        }
        for (uint256 i = n - 1; i > 0; i--) {
            uint256 j = uint256(keccak256(abi.encode(seed, "order", i))) % (i + 1);
            (order[i], order[j]) = (order[j], order[i]);
        }
    }

    // Catches: an exit that pays from the whole balance instead of the bps still held, so whoever leaves first or
    // last takes another member's part, or dust stays stuck; the one fixed test exits two equal members.
    /// forge-config: default.fuzz.runs = 256
    function testFuzz_crew_members_leave_with_their_part_in_any_order(
        uint256 seed,
        uint8 members,
        uint96 first,
        uint8 leaveBefore,
        uint96 second
    ) public {
        uint256 n = _bound(members, 2, 6);
        uint16[] memory bps = _split(seed, n);
        address[] memory crew = new address[](n);
        for (uint256 i = 0; i < n; i++) {
            crew[i] = address(uint160(0xC0000 + i));
        }
        MockERC20Dec token = new MockERC20Dec(6);
        CrewVault vault = new CrewVault(address(token), crew, bps, uint16(n));

        uint256 d1 = _bound(first, 1, 1e18);
        uint256 d2 = _bound(second, 0, 1e18);
        uint256 mid = _bound(leaveBefore, 0, n - 1); // exits before the second deposit
        token.mint(address(this), d1 + d2);
        token.approve(address(vault), d1 + d2);
        vault.deposit(d1);

        uint256[] memory order = _order(seed, n);
        uint256[] memory fair = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            fair[i] = (d1 * bps[i]) / BPS;
        }
        uint256 heldBps = BPS;
        for (uint256 k = 0; k < n; k++) {
            if (k == mid && d2 > 0) {
                vault.deposit(d2);
                for (uint256 r = k; r < n; r++) {
                    fair[order[r]] += (d2 * bps[order[r]]) / heldBps;
                }
            }
            uint256 i = order[k];
            vm.prank(crew[i]);
            vault.exit();
            heldBps -= bps[i];
            uint256 got = token.balanceOf(crew[i]);
            require(got + n + 2 >= fair[i] && got <= fair[i] + n + 2, "a member left with another member's part");
            vm.prank(crew[i]);
            try vault.exit() {
                revert("a member left twice");
            } catch (bytes memory why) {
                require(bytes4(why) == CrewVault.NotMember.selector, "refused as no longer a member");
            }
        }
        require(token.balanceOf(address(vault)) == 0, "dust stayed in the vault");
    }

    // Catches: a heir paid twice for one tranche, or tranches that add up to more than its part of the estate,
    // when heirs claim in any order and again; the fixed test checks only that a new succession re-reads the balance.
    /// forge-config: default.fuzz.runs = 256
    function testFuzz_heirs_never_take_more_than_their_part(uint256 seed, uint8 count, uint96 estate, uint16 tranche)
        public
    {
        vm.warp(1_000_000);
        uint256 n = _bound(count, 1, 5);
        uint16[] memory bps = _split(seed, n);
        address[] memory heirs = new address[](n);
        for (uint256 i = 0; i < n; i++) {
            heirs[i] = address(uint160(0xE0000 + i));
        }
        MockERC20Dec token = new MockERC20Dec(6);
        uint16 firstTranche = uint16(_bound(tranche, 1, BPS));
        LegacyVault vault = new LegacyVault(address(token), 30 days, 7 days, 30 days, firstTranche, heirs, bps);
        uint256 e = _bound(estate, 1, 1e18);
        token.mint(address(this), e);
        token.approve(address(vault), e);
        vault.deposit(e);

        vm.warp(block.timestamp + 30 days);
        vault.startSuccession();
        vm.warp(block.timestamp + 7 days);
        uint256[] memory paid = new uint256[](n);
        uint256[] memory order = _order(seed, n);
        for (uint256 round = 0; round < 2; round++) {
            if (round == 1) vm.warp(block.timestamp + 30 days);
            for (uint256 k = 0; k < 2 * n; k++) {
                uint256 i = order[k % n];
                uint256 before = token.balanceOf(heirs[i]);
                vm.prank(heirs[i]);
                try vault.claim(i) {} catch {}
                paid[i] += token.balanceOf(heirs[i]) - before;
                uint256 owedNow = ((e * bps[i]) / BPS) * (round == 0 ? firstTranche : BPS) / BPS;
                require(paid[i] <= owedNow, "a heir was paid past its tranche");
            }
        }
        uint256 total;
        for (uint256 i = 0; i < n; i++) {
            require(paid[i] == (e * bps[i]) / BPS, "a heir did not get its whole part");
            total += paid[i];
        }
        require(total <= e && token.balanceOf(address(vault)) == e - total, "heirs took more than the estate");
    }
}
