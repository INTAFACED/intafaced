// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SovereignPermit} from "../../contracts/permit/SovereignPermit.sol";
import {MockERC20Dec} from "../../contracts/test/MockERC20Dec.sol";

interface PermitVm {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
}

/// The standing allowance (PRM-3): what a spender may pull from a wallet, how much of it, and until when.
contract SovereignPermitStandingTest {
    PermitVm private constant vm = PermitVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant KEY = 0xA11CE;
    address private constant SPENDER = address(0xBEEF);
    address private constant RECEIVER = address(0xCAFE);
    uint160 private constant SIGNED = 5 ether;
    uint48 private constant START = 1_000_000;
    uint48 private constant ENDS = START + 1 hours;

    SovereignPermit private permits;
    MockERC20Dec private token;
    address private owner;

    function setUp() public {
        vm.warp(START);
        owner = vm.addr(KEY);
        permits = new SovereignPermit();
        token = new MockERC20Dec(18);
        token.mint(owner, 10 ether);
        vm.prank(owner);
        token.approve(address(permits), type(uint256).max);
    }

    function set(uint256 key, uint160 signed, uint160 sent, uint48 nonce) private returns (bool ok, bytes memory data) {
        uint256 deadline = START + 10 minutes;
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(key, permits.allowanceDigest(address(token), SPENDER, signed, ENDS, nonce, deadline));
        return address(permits).call(
            abi.encodeCall(
                permits.permit, (owner, address(token), SPENDER, sent, ENDS, nonce, deadline, abi.encodePacked(r, s, v))
            )
        );
    }

    function pull(address spender, uint160 amount) private returns (bool ok, bytes memory data) {
        vm.prank(spender);
        return address(permits).call(abi.encodeCall(permits.transferFrom, (owner, RECEIVER, amount, address(token))));
    }

    function refused(bool ok, bytes memory data, bytes4 want, uint256 pulled) private view {
        require(!ok && bytes4(data) == want, "must refuse with its own error");
        require(token.balanceOf(RECEIVER) == pulled, "a refusal moves nothing");
        require(token.balanceOf(owner) == 10 ether - pulled, "a refusal takes nothing");
    }

    /// Catches: an allowance set by a key or for an amount the owner never signed, or set again from a used signature.
    function test_only_the_owners_own_signature_sets_it_and_only_once() public {
        (bool ok, bytes memory data) = set(0xB0B, SIGNED, SIGNED, 0);
        refused(ok, data, SovereignPermit.BadSignature.selector, 0);
        (ok, data) = set(KEY, SIGNED, SIGNED + 1, 0);
        refused(ok, data, SovereignPermit.BadSignature.selector, 0);
        (ok, data) = pull(SPENDER, 1);
        refused(ok, data, SovereignPermit.AllowanceExpired.selector, 0);

        (ok,) = set(KEY, SIGNED, SIGNED, 0);
        require(ok, "the owner's signature sets it");
        (ok,) = pull(SPENDER, SIGNED);
        require(ok, "the spender pulls what was signed");
        (ok, data) = set(KEY, SIGNED, SIGNED, 0);
        refused(ok, data, SovereignPermit.BadNonce.selector, SIGNED);
    }

    /// Catches: a spender pulling a wallet's tokens above the signed amount, after its end, or without being named.
    function test_never_pulls_above_what_is_left_or_after_the_end() public {
        (bool ok, bytes memory data) = set(KEY, SIGNED, SIGNED, 0);
        require(ok, "set");
        (ok, data) = pull(address(0xBAD), 1);
        refused(ok, data, SovereignPermit.AllowanceExpired.selector, 0);
        (ok, data) = pull(SPENDER, SIGNED + 1);
        refused(ok, data, SovereignPermit.AllowanceTooLow.selector, 0);

        (ok,) = pull(SPENDER, 3 ether);
        require(ok && token.balanceOf(RECEIVER) == 3 ether, "a part");
        (ok, data) = pull(SPENDER, 2 ether + 1);
        refused(ok, data, SovereignPermit.AllowanceTooLow.selector, 3 ether);

        vm.warp(ENDS);
        (ok,) = pull(SPENDER, 1 ether);
        require(ok && token.balanceOf(RECEIVER) == 4 ether, "the last second still counts");
        vm.warp(ENDS + 1);
        (ok, data) = pull(SPENDER, 1);
        refused(ok, data, SovereignPermit.AllowanceExpired.selector, 4 ether);
    }
}
