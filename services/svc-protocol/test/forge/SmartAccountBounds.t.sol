// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountFactory} from "../../contracts/AccountFactory.sol";
import {PackedUserOperation} from "../../contracts/interfaces/IAccount.sol";
import {SessionKeyLib} from "../../contracts/SessionKeyLib.sol";
import {SmartAccount} from "../../contracts/SmartAccount.sol";

/// Foundry cheatcodes without vendoring forge-std (no submodule).
interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function chainId(uint256 newChainId) external;
    function deal(address who, uint256 amount) external;
    function prank(address sender) external;
}

Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

/// What a session may cost, and for which account a signature counts. This contract is the EntryPoint.
contract SmartAccountBoundsTest {
    uint256 internal constant OWNER = 0xB0B;
    uint256 internal constant SESSION = 0xA11CE;
    uint256 internal constant FAILED = 1;
    bytes4 internal constant MAGIC = 0x1626ba7e;
    bytes4 internal constant NO = 0xffffffff;
    bytes4 internal constant TRADE = bytes4(keccak256("trade(uint256)"));
    address internal constant VENUE = address(0xCAFE);

    receive() external payable {}

    function _account(address owner, uint256 salt) internal returns (SmartAccount) {
        AccountFactory factory = new AccountFactory(address(new SmartAccount(address(this))));
        return SmartAccount(payable(factory.createAccount(owner, bytes32(salt))));
    }

    function _spec(uint128 limit) internal returns (SessionKeyLib.SessionSpec memory spec) {
        spec.key = vm.addr(SESSION);
        spec.validUntil = uint48(block.timestamp + 1 days);
        spec.spendLimitWei = limit;
        spec.targets = new address[](1);
        spec.targets[0] = VENUE;
        spec.selectors = new bytes4[](1);
        spec.selectors[0] = TRADE;
    }

    /// The price at which one such operation costs at most `total`.
    function _price(uint256 total) internal pure returns (uint128) {
        return uint128(total / 350_000);
    }

    /// An operation of 100,000 + 200,000 + 50,000 gas at `price`, signed by `priv`.
    function _op(SmartAccount account, SessionKeyLib.SessionSpec memory spec, uint256 value, uint128 price, bytes memory sponsor, uint256 priv, uint8 mode)
        internal
        returns (PackedUserOperation memory op, bytes32 opHash)
    {
        op.sender = address(account);
        op.callData = abi.encodeCall(account.executeWithSession, (spec, VENUE, value, abi.encodeWithSelector(TRADE, 1)));
        op.accountGasLimits = bytes32((uint256(100_000) << 128) | 200_000);
        op.preVerificationGas = 50_000;
        op.gasFees = bytes32((uint256(1) << 128) | price);
        op.paymasterAndData = sponsor;
        opHash = keccak256(abi.encode(op.callData, price, sponsor));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(priv, keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", opHash)));
        op.signature = abi.encodePacked(mode, r, s, v);
    }

    function _asked(SmartAccount account, SessionKeyLib.SessionSpec memory spec, uint128 price, bytes memory sponsor) internal returns (bool) {
        (PackedUserOperation memory op, bytes32 opHash) = _op(account, spec, 0, price, sponsor, SESSION, 1);
        return account.validateUserOp(op, opHash, 0) != FAILED;
    }

    function test_the_fee_of_a_session_counts_toward_its_limit() public {
        SmartAccount account = _account(address(this), 1);
        SessionKeyLib.SessionSpec memory spec = _spec(1 ether);
        account.grantSession(spec);
        uint128 price = _price(1 ether); // one operation takes nearly the whole limit

        require(!_asked(account, spec, price + 1, ""), "a fee above the limit is refused");
        require(account.getSession(spec.key).spentWei == 0, "a refused operation counts nothing");
        require(_asked(account, spec, price, ""), "a fee within the limit goes");
        require(account.getSession(spec.key).spentWei == uint256(price) * 350_000, "the whole fee is counted");
        require(!_asked(account, spec, price, ""), "the next one is over the limit");
    }

    function test_fee_and_value_share_one_limit() public {
        SmartAccount account = _account(address(this), 1);
        vm.deal(address(account), 2 ether);
        SessionKeyLib.SessionSpec memory spec = _spec(1 ether);
        account.grantSession(spec);
        require(_asked(account, spec, _price(0.6 ether), ""), "the fee goes");
        try account.executeWithSession(spec, VENUE, 0.5 ether, abi.encodeWithSelector(TRADE, 1)) {
            revert("together above the limit");
        } catch (bytes memory err) {
            require(bytes4(err) == SmartAccount.SessionSpendLimitExceeded.selector, "refused for another reason");
        }
        account.executeWithSession(spec, VENUE, 0.3 ether, abi.encodeWithSelector(TRADE, 1));
    }

    function test_a_fee_that_a_sponsor_pays_is_not_the_sessions() public {
        SmartAccount account = _account(address(this), 1);
        SessionKeyLib.SessionSpec memory spec = _spec(0);
        account.grantSession(spec);
        bytes memory gas = abi.encodePacked(uint128(10_000), uint128(10_000));
        require(_asked(account, spec, 1 gwei, abi.encodePacked(address(0x5A5A), gas)), "a sponsored operation goes");
        require(!_asked(account, spec, 1 gwei, abi.encodePacked(address(0), gas)), "no sponsor named, so the account would pay");
        require(!_asked(account, spec, 1 gwei, ""), "no sponsor, no limit left");
    }

    function test_a_session_shows_the_limit_it_was_granted() public {
        SmartAccount account = _account(address(this), 1);
        account.grantSession(_spec(1));
        require(!_asked(account, _spec(type(uint128).max), 1 gwei, ""), "another limit than the granted one");
    }

    function test_the_owners_own_operation_has_no_limit() public {
        SmartAccount account = _account(vm.addr(OWNER), 1);
        (PackedUserOperation memory op, bytes32 opHash) = _op(account, _spec(0), 0, 1000 gwei, "", OWNER, 0);
        require(account.validateUserOp(op, opHash, 0) == 0, "the owner pays what they like");
    }

    /// Keeps: a session that the owner granted for one of these calls can only name the account itself as the receiver.
    function test_what_a_session_gets_comes_to_its_own_account() public {
        SmartAccount account = _account(address(this), 1);
        string[3] memory calls =
            ["deposit(uint256,address)", "mint(uint256,address)", "swapExactTokensForTokens(uint256,uint256,address[],address,uint256)"];
        for (uint256 i = 0; i < calls.length; i++) {
            SessionKeyLib.SessionSpec memory spec = _spec(0);
            spec.selectors[0] = bytes4(keccak256(bytes(calls[i])));
            account.grantSession(spec);
            require(!_goes(account, spec, address(0xD00D), i == 2), calls[i]);
            require(_goes(account, spec, address(account), i == 2), calls[i]);
        }
    }

    function _goes(SmartAccount account, SessionKeyLib.SessionSpec memory spec, address to, bool isSwap) internal returns (bool ok) {
        bytes memory data = isSwap
            ? abi.encodeWithSelector(spec.selectors[0], 1, 1, new address[](2), to, 1)
            : abi.encodeWithSelector(spec.selectors[0], 1, to);
        vm.prank(spec.key);
        (ok,) = address(account).call(abi.encodeCall(account.executeWithSession, (spec, VENUE, 0, data)));
    }

    /// Keeps: no session can be granted for a call that gives tokens away, or lets somebody else take them.
    function test_no_session_for_a_call_that_gives_tokens_away() public {
        SmartAccount account = _account(address(this), 1);
        string[5] memory calls = [
            "increaseApproval(address,uint256)",
            "permit(address,address,uint256,uint256,bool,uint8,bytes32,bytes32)",
            "burn(uint256)",
            "transferAndCall(address,uint256)",
            "approveAndCall(address,uint256)"
        ];
        for (uint256 i = 0; i < calls.length; i++) {
            SessionKeyLib.SessionSpec memory spec = _spec(0);
            spec.selectors[0] = bytes4(keccak256(bytes(calls[i])));
            (bool ok,) = address(account).call(abi.encodeCall(account.grantSession, (spec)));
            require(!ok, calls[i]);
        }
    }

    function _signed(bytes32 digest) internal returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_a_signature_counts_for_one_account_on_one_chain() public {
        SmartAccount first = _account(vm.addr(OWNER), 1);
        SmartAccount second = _account(vm.addr(OWNER), 2);
        bytes32 hash = keccak256("an order");
        bytes memory signature = _signed(first.messageHash(hash));

        require(first.isValidSignature(hash, signature) == MAGIC, "its own account answers yes");
        require(second.isValidSignature(hash, signature) == NO, "another account of the same owner answers no");
        require(first.isValidSignature(hash, _signed(hash)) == NO, "a signature that names no account answers no");
        vm.chainId(block.chainid + 1);
        require(first.isValidSignature(hash, signature) == NO, "another chain answers no");
    }
}
