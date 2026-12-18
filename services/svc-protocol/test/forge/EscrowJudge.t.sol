// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SovereignEscrow} from "../../contracts/escrow/SovereignEscrow.sol";
import {EscrowJudge} from "../../contracts/escrow/EscrowJudge.sol";
import {MockERC20} from "../../contracts/escrow/MockERC20.sol";

interface Vm {
    function prank(address) external;
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

/** No single judge moves a deal's coins, and two move them only to its buyer or its seller, once it is disputed. */
contract EscrowJudgeForgeTest {
    uint128 internal constant AMOUNT = 1_000;
    address internal constant SELLER = address(0x5E11);
    address internal constant BUYER = address(0xB0B);
    address internal constant JUDGE_A = address(0xA1);
    address internal constant JUDGE_B = address(0xB2);
    address internal constant JUDGE_C = address(0xC3);

    SovereignEscrow internal escrow;
    EscrowJudge internal judge;
    MockERC20 internal token;

    function setUp() public {
        escrow = new SovereignEscrow();
        judge = new EscrowJudge(address(escrow), _three());
        token = new MockERC20();
    }

    function _three() internal pure returns (address[] memory judges) {
        judges = new address[](3);
        (judges[0], judges[1], judges[2]) = (JUDGE_A, JUDGE_B, JUDGE_C);
    }

    function _paid() internal returns (uint256 id) {
        vm.prank(SELLER);
        id = escrow.open(BUYER, address(token), AMOUNT, address(judge), 900, keccak256("order"));
        token.mint(SELLER, AMOUNT);
        vm.prank(SELLER);
        token.approve(address(escrow), AMOUNT);
        vm.prank(SELLER);
        escrow.lock(id);
        vm.prank(BUYER);
        escrow.markPaid(id);
    }

    function _disputed() internal returns (uint256 id) {
        id = _paid();
        vm.prank(BUYER);
        escrow.dispute(id);
    }

    function _rule(address who, uint256 id, bool releaseToBuyer) internal returns (bool ok) {
        vm.prank(who);
        (ok, ) = address(judge).call(abi.encodeCall(EscrowJudge.rule, (id, releaseToBuyer)));
    }

    function _held(uint256 paid, uint256 returned) internal view {
        require(token.balanceOf(BUYER) == paid, "buyer balance");
        require(token.balanceOf(SELLER) == returned, "seller balance");
        require(token.balanceOf(address(escrow)) == AMOUNT - paid - returned, "escrow balance");
        require(token.balanceOf(address(judge)) == 0, "the judge holds nothing");
    }

    function testTwoJudgesPayTheBuyer() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_A, id, true), "first");
        _held(0, 0);
        require(_rule(JUDGE_B, id, true), "second");
        _held(AMOUNT, 0);
        require(!_rule(JUDGE_A, id, true) || !_rule(JUDGE_C, id, true), "settled once");
        _held(AMOUNT, 0);
    }

    function testTwoJudgesReturnTheCoins() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_C, id, false), "first");
        require(_rule(JUDGE_A, id, false), "second");
        _held(0, AMOUNT);
    }

    function testOneJudgeAloneNeverDecides() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_A, id, true), "first");
        require(_rule(JUDGE_A, id, true), "again");
        require(_rule(JUDGE_A, id, false), "changed");
        require(_rule(JUDGE_A, id, false), "again");
        _held(0, 0);
    }

    function testDisagreementDecidesNothing() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_A, id, true), "buyer");
        require(_rule(JUDGE_B, id, false), "seller");
        _held(0, 0);
        require(_rule(JUDGE_C, id, false), "seller again");
        _held(0, AMOUNT);
    }

    function testOnlyJudgesSign() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_A, id, true), "first");
        require(!_rule(BUYER, id, true), "buyer signed");
        require(!_rule(SELLER, id, false), "seller signed");
        require(!_rule(address(this), id, true), "deployer signed");
        _held(0, 0);
    }

    function testNoRulingBeforeADispute() public {
        uint256 id = _paid();
        require(_rule(JUDGE_A, id, false), "first");
        require(!_rule(JUDGE_B, id, false), "ruled on an undisputed deal");
        _held(0, 0);
    }

    function testARefusedSecondSignatureKeepsTheRulingOpen() public {
        uint256 id = _paid();
        require(_rule(JUDGE_A, id, true), "first");
        require(!_rule(JUDGE_B, id, true), "too early");
        vm.prank(SELLER);
        escrow.dispute(id);
        require(_rule(JUDGE_B, id, true), "second");
        _held(AMOUNT, 0);
    }

    function testNeedsTwoDifferentJudgesAndAnEscrow() public {
        address[] memory one = new address[](1);
        one[0] = JUDGE_A;
        _refused(address(escrow), one);
        address[] memory same = new address[](2);
        (same[0], same[1]) = (JUDGE_A, JUDGE_A);
        _refused(address(escrow), same);
        address[] memory zero = new address[](2);
        zero[0] = JUDGE_A;
        _refused(address(escrow), zero);
        _refused(SELLER, _three());
    }

    function _refused(address escrow_, address[] memory judges) internal {
        try new EscrowJudge(escrow_, judges) {
            revert("deployed");
        } catch {}
    }
}
