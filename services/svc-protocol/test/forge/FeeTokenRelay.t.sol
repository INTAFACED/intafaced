// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FeeTokenRelay} from "../../contracts/paymaster/FeeTokenRelay.sol";
import {MockERC20Dec} from "../../contracts/test/MockERC20Dec.sol";

interface FeeRelayVm {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address sender) external;
}

contract FeeRelayOracle {
    uint256 public mark;

    function setMark(uint256 mark_) external {
        mark = mark_;
    }

    function getMark(address) external view returns (uint256, uint64) {
        require(mark != 0, "stale");
        return (mark, uint64(block.timestamp));
    }
}

/// Pulls the input and pays the same amount of the output token.
contract FeeRelayPool {
    MockERC20Dec public immutable tokenOut;

    constructor(MockERC20Dec tokenOut_) {
        tokenOut = tokenOut_;
    }

    function swapExactIn(address tokenIn, uint256 amountIn, uint256, address to) external returns (uint256) {
        MockERC20Dec(tokenIn).transferFrom(msg.sender, address(this), amountIn);
        tokenOut.transfer(to, amountIn);
        return amountIn;
    }
}

contract FeeTokenRelayTest {
    FeeRelayVm private constant vm = FeeRelayVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant KEY = 0xA11CE;
    address private constant RELAYER = address(0xBEEF);
    uint256 private constant GAS_WEI = 21_000 gwei;
    // One whole fee token is worth 0.0003 native, with a 10% markup: ceil(21e12 * 1e6 * 11000 / (3e14 * 10000)).
    uint256 private constant CHARGE = 77_000;

    FeeRelayOracle private oracle;
    FeeTokenRelay private relay;
    MockERC20Dec private fee;
    MockERC20Dec private tokenIn;
    MockERC20Dec private tokenOut;
    FeeRelayPool private pool;
    address private owner;

    function setUp() public {
        owner = vm.addr(KEY);
        oracle = new FeeRelayOracle();
        oracle.setMark(3e14);
        relay = new FeeTokenRelay(address(oracle), address(this), 1_000);
        fee = new MockERC20Dec(6);
        tokenIn = new MockERC20Dec(18);
        tokenOut = new MockERC20Dec(18);
        pool = new FeeRelayPool(tokenOut);
        tokenOut.mint(address(pool), 100 ether);
        tokenIn.mint(owner, 10 ether);
        fee.mint(owner, 1_000_000);
        vm.prank(owner);
        tokenIn.approve(address(relay), type(uint256).max);
        vm.prank(owner);
        fee.approve(address(relay), type(uint256).max);
        relay.setFeeToken(address(fee), true);
    }

    function order(uint256 maxCharge) private view returns (FeeTokenRelay.Order memory) {
        return FeeTokenRelay.Order({
            owner: owner,
            pool: address(pool),
            tokenIn: address(tokenIn),
            amountIn: 1 ether,
            minAmountOut: 0,
            feeToken: address(fee),
            gasWei: GAS_WEI,
            maxCharge: maxCharge,
            nonce: 0,
            deadline: block.timestamp + 1 hours
        });
    }

    function send(FeeTokenRelay.Order memory o, uint256 key) private returns (bool ok, bytes memory data) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, relay.orderDigest(o));
        bytes memory call = abi.encodeCall(relay.swap, (o, abi.encodePacked(r, s, v), new FeeTokenRelay.Permit[](0)));
        vm.prank(RELAYER);
        (ok, data) = address(relay).call(call);
    }

    function refused(FeeTokenRelay.Order memory o, uint256 key, bytes4 want) private {
        (bool ok, bytes memory data) = send(o, key);
        require(!ok && (want == bytes4(0) || bytes4(data) == want), "must refuse with its own error");
        require(fee.balanceOf(owner) == 1_000_000 && fee.balanceOf(RELAYER) == 0, "a refusal takes no fee");
        require(tokenIn.balanceOf(owner) == 10 ether, "a refusal swaps nothing");
    }

    /// Catches: a fee other than the published formula, or the same order charged twice. No type or artifact check sees it.
    function test_charges_exactly_the_published_formula_once() public {
        (uint256 quoted,,) = relay.quoteCharge(address(fee), GAS_WEI);
        require(quoted == CHARGE, "quote");
        (uint256 roundedUp,,) = relay.quoteCharge(address(fee), 1);
        require(roundedUp == 1, "rounds up");

        FeeTokenRelay.Order memory o = order(CHARGE);
        (bool ok,) = send(o, KEY);
        require(ok, "the signed order runs");
        require(fee.balanceOf(owner) == 1_000_000 - CHARGE && fee.balanceOf(RELAYER) == CHARGE, "charge");
        require(tokenIn.balanceOf(owner) == 9 ether && tokenOut.balanceOf(owner) == 1 ether, "swap");
        require(fee.balanceOf(address(relay)) == 0 && tokenIn.balanceOf(address(relay)) == 0, "the relay keeps nothing");

        (bool again, bytes memory why) = send(o, KEY);
        require(!again && bytes4(why) == FeeTokenRelay.BadNonce.selector, "a used order never runs twice");
    }

    /// Catches: a fee taken from a wallet that didn't sign it, above the most it agreed to, or in a token that isn't allowed.
    function test_refuses_and_takes_nothing() public {
        refused(order(CHARGE - 1), KEY, FeeTokenRelay.ChargeAboveMax.selector);
        refused(order(CHARGE), 0xB0B, FeeTokenRelay.BadSignature.selector);
        oracle.setMark(0);
        refused(order(CHARGE), KEY, bytes4(0));
        oracle.setMark(3e14);
        relay.setFeeToken(address(fee), false);
        refused(order(CHARGE), KEY, FeeTokenRelay.NotAllowlisted.selector);
    }
}
