// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {UserElectedRecovery} from "../../contracts/recovery/UserElectedRecovery.sol";

interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

contract RecoveryVotesTest {
    address internal constant OWNER = address(0x0111);
    address internal constant RIGHT = address(0x600D);
    address internal constant WRONG = address(0xBAD);
    uint64 internal constant DELAY = 2 days;
    UserElectedRecovery internal recovery;
    address[3] internal guardian;

    function setUp() public {
        vm.warp(1_000_000);
        recovery = new UserElectedRecovery(OWNER, DELAY);
        for (uint256 i = 0; i < 3; i++) {
            guardian[i] = vm.addr(i + 1);
            vm.prank(OWNER);
            recovery.addGuardian(guardian[i]);
        }
        vm.prank(OWNER);
        recovery.setThreshold(2);
    }

    function _propose(uint256 i, address newOwner) internal {
        vm.prank(guardian[i]);
        recovery.proposeRecovery(newOwner);
    }

    function _executeRefused(address newOwner, string memory why) internal {
        try recovery.executeRecovery(newOwner) {
            revert(why);
        } catch {}
    }

    function _sign(uint256 key, address newOwner) internal returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, recovery.recoveryDigest(newOwner));
        return abi.encodePacked(r, s, v);
    }

    // Catches: anything but the threshold deciding who the next owner is.
    function test_the_threshold_decides_whatever_one_guardian_proposed_first() public {
        _propose(0, WRONG);
        _propose(1, RIGHT);
        _propose(2, RIGHT);
        _executeRefused(RIGHT, "before the delay");
        vm.warp(block.timestamp + DELAY);
        _executeRefused(WRONG, "one guardian is short of the threshold");
        recovery.executeRecovery(RIGHT);
        require(recovery.owner() == RIGHT, "rotated");
        _executeRefused(WRONG, "the old round is closed");
    }

    // Catches: a guardian counted twice or after being removed, or a candidate keeping an old delay after everyone left it.
    function test_a_guardian_backs_one_candidate_and_an_abandoned_one_starts_again() public {
        _propose(0, WRONG);
        vm.warp(block.timestamp + DELAY);
        _propose(0, RIGHT);
        (uint64 left,) = recovery.candidates(0, WRONG);
        require(left == 0, "backing moved");
        _propose(1, WRONG);
        _propose(2, WRONG);
        _executeRefused(WRONG, "the delay starts afresh");
        vm.prank(guardian[1]);
        try recovery.proposeRecovery(WRONG) {
            revert("counted twice");
        } catch {}

        vm.prank(OWNER);
        recovery.removeGuardian(guardian[2]);
        vm.warp(block.timestamp + DELAY);
        _executeRefused(WRONG, "a removed guardian no longer counts");
    }

    // Catches: a signature that moves a guardian's backing back, or outlives the owner's cancel.
    function test_a_signature_casts_only_a_first_backing_in_its_own_round() public {
        _propose(0, RIGHT);
        bytes memory first = _sign(2, RIGHT);
        recovery.approveRecoveryWithSignature(guardian[1], RIGHT, first);
        _propose(1, WRONG);
        try recovery.approveRecoveryWithSignature(guardian[1], RIGHT, first) {
            revert("moved back by an old signature");
        } catch {}

        bytes memory stale = _sign(3, RIGHT);
        vm.prank(OWNER);
        recovery.cancelRecovery();
        vm.warp(block.timestamp + DELAY);
        _executeRefused(RIGHT, "cancelled");
        require(recovery.owner() == OWNER && recovery.recoveryRound() == 1, "cancel keeps the owner and opens a new round");
        (uint64 cleared,) = recovery.candidates(1, RIGHT);
        require(cleared == 0, "no backing carries into the new round");
        _propose(0, RIGHT);
        try recovery.approveRecoveryWithSignature(guardian[2], RIGHT, stale) {
            revert("replayed into the next round");
        } catch {}
    }
}
