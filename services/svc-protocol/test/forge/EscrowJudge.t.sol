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

    // Catches: a ruling settles on one signature or pays twice (project-state#4984); only the deployed code shows where the coins land.
    function testTwoJudgesPayTheBuyer() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_A, id, true), "first");
        _held(0, 0);
        require(_rule(JUDGE_B, id, true), "second");
        _held(AMOUNT, 0);
        require(!_rule(JUDGE_A, id, true) || !_rule(JUDGE_C, id, true), "settled once");
        _held(AMOUNT, 0);
    }

    // Catches: one judge signs twice, or changes their mind, and moves the coins alone (project-state#4984); no type holds a signature count.
    function testOneJudgeAloneNeverDecides() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_A, id, true), "first");
        require(_rule(JUDGE_A, id, true), "again");
        require(_rule(JUDGE_A, id, false), "changed");
        require(_rule(JUDGE_A, id, false), "again");
        _held(0, 0);
    }

    // Catches: two judges who disagree settle the deal, or a return pays the buyer (project-state#4984); no other test signs opposite outcomes.
    function testDisagreementDecidesNothing() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_A, id, true), "buyer");
        require(_rule(JUDGE_B, id, false), "seller");
        _held(0, 0);
        require(_rule(JUDGE_C, id, false), "seller again");
        _held(0, AMOUNT);
    }

    // Catches: a deal's own buyer or seller supplies the second signature (project-state#4984); the escrow only checks that the judge contract called.
    function testOnlyJudgesSign() public {
        uint256 id = _disputed();
        require(_rule(JUDGE_A, id, true), "first");
        require(!_rule(BUYER, id, true), "buyer signed");
        require(!_rule(SELLER, id, false), "seller signed");
        require(!_rule(address(this), id, true), "deployer signed");
        _held(0, 0);
    }

    // Catches: support moves the coins of a deal nobody disputed, or a refused ruling leaves the deal stuck (project-state#4984); it needs both contracts together.
    function testARefusedSecondSignatureKeepsTheRulingOpen() public {
        uint256 id = _paid();
        require(_rule(JUDGE_A, id, true), "first");
        require(!_rule(JUDGE_B, id, true), "too early");
        vm.prank(SELLER);
        escrow.dispute(id);
        require(_rule(JUDGE_B, id, true), "second");
        _held(AMOUNT, 0);
    }

    // Catches: a judge is deployed that one person can use alone, or that no escrow obeys (project-state#4984); the deploy script does not check it.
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
