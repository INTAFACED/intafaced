// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccountKeeper} from "../../contracts/keeper/AccountKeeper.sol";
import {MockERC20} from "../../contracts/test/MockERC20.sol";

/// Foundry cheatcodes without vendoring forge-std (no submodule).
interface KeeperVm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function randomUint(uint256 min, uint256 max) external returns (uint256);
    function addr(uint256 privateKey) external pure returns (address);
    function sign(uint256 privateKey, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function deal(address who, uint256 amount) external;
    function etch(address who, bytes calldata code) external;
    function warp(uint256 at) external;
    function chainId(uint256 id) external;
    function prank(address who) external;
    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
    function assume(bool ok) external;
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function parseJsonBytes(string calldata json, string calldata key) external pure returns (bytes memory);
}

KeeperVm constant kvm = KeeperVm(address(uint160(uint256(keccak256("hevm cheat code")))));

interface ISafeReads {
    function getOwners() external view returns (address[] memory);
    function getThreshold() external view returns (uint256);
    function getModulesPaginated(address start, uint256 size) external view returns (address[] memory, address);
    function nonce() external view returns (uint256);
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);
    function isValidSignature(bytes calldata data, bytes calldata signature) external view returns (bytes4);
}

/// A person, their account, three friends, an heir and a thief, on Safe 1.4.1's own published code. TEST code only.
abstract contract KeeperKit {
    uint256 internal constant T0 = 1_800_000_000;
    uint256 internal constant DAY = 1 days;
    /// What gives more away waits this long, and only a day once a friend agreed.
    uint256 internal constant SLOW = 7 days;
    uint32 internal constant SILENCE = 180 days;
    /// So long after the owner's key was last used the daily key says that the owner is there.
    uint256 internal constant YEAR = 365 days;

    // Made afresh on every run: no key stands in the source.
    uint256[3] internal friendKey = [_key(), _key(), _key()];
    uint256 internal ownerKey = _key();
    uint256 internal thiefKey = _key();
    address internal owner = kvm.addr(ownerKey);
    address internal daily = kvm.addr(_key());
    address internal heir = kvm.addr(_key());
    address internal fresh = kvm.addr(_key());
    address internal thief = kvm.addr(thiefKey);
    address internal shop = address(0x5409);
    address[] internal friends;

    AccountKeeper internal keeper;
    MockERC20 internal usd;
    address internal safe;
    uint256 private _numbers;

    constructor() {
        kvm.warp(T0);
        // Ascending by address, with their keys beside them.
        for (uint256 i; i < 3; ++i) {
            for (uint256 j = i + 1; j < 3; ++j) {
                if (kvm.addr(friendKey[j]) < kvm.addr(friendKey[i])) (friendKey[i], friendKey[j]) = (friendKey[j], friendKey[i]);
            }
        }
        for (uint256 i; i < 3; ++i) friends.push(kvm.addr(friendKey[i]));
        string memory json = kvm.readFile("contracts/keeper/safe-1.4.1.json");
        // The code hashes that Base Sepolia and Arbitrum Sepolia gave for these addresses on 30 December 2026.
        address factory = _standIn(json, ".factory", 0x50c3cdc4074750a7a974204a716c999edd37482f907608d960b2b025ee0b3317);
        address singleton = _standIn(json, ".singleton", 0xb1f926978a0f44a2c0ec8fe822418ae969bd8c3f18d61e5103100339894f81ff);
        address handler = _standIn(json, ".fallbackHandler", 0x7c6007a5d711cea8dfd5d91f5940ec29c7f200fe511eb1fc1397b367af3c42f9);
        keeper = new AccountKeeper(factory, singleton, handler, _waits());
        usd = new MockERC20();
        safe = _make(keeper, owner);
        usd.mint(safe, 1_000_000);
        kvm.deal(safe, 100 ether);
    }

    function _standIn(string memory json, string memory which, bytes32 codeHash) private returns (address at) {
        at = kvm.parseJsonAddress(json, string.concat(which, ".address"));
        kvm.etch(at, kvm.parseJsonBytes(json, string.concat(which, ".code")));
        require(at.codehash == codeHash, "not Safe 1.4.1");
    }

    function _waits() internal pure returns (AccountKeeper.Waits memory) {
        return
            AccountKeeper.Waits({
                slow: SLOW,
                agreed: DAY,
                recovery: 3 days,
                appeal: 7 days,
                overrule: 14 days,
                silence: 90 days,
                notice: 30 days,
                key: YEAR
            });
    }

    /// 1,000 a day, 400 of it to any one address. Two friends claim it, and all three together overrule the owner's key.
    function _start() internal view returns (AccountKeeper.Start memory s) {
        (s.daily, s.heir, s.silence, s.guardians, s.threshold, s.overrule) = (daily, heir, SILENCE, friends, 2, 3);
        (s.tokens, s.limits) = (new address[](1), new AccountKeeper.Limit[](1));
        (s.tokens[0], s.limits[0]) = (address(usd), AccountKeeper.Limit(1_000, 400));
    }

    function _make(AccountKeeper k, address who) internal returns (address) {
        kvm.prank(who);
        return k.make(_start(), ++_numbers);
    }

    /// Calls the keeper as somebody and says whether it was taken.
    function _as(address who, bytes memory call) internal returns (bool ok) {
        kvm.prank(who);
        (ok, ) = address(keeper).call(call);
    }

    function _yes(address who, bytes memory call) internal {
        kvm.prank(who);
        (bool ok, bytes memory why) = address(keeper).call(call);
        if (!ok) {
            assembly {
                revert(add(why, 32), mload(why))
            }
        }
    }

    function _no(address who, bytes memory call, bytes4 why) internal {
        kvm.prank(who);
        (bool ok, bytes memory said) = address(keeper).call(call);
        require(!ok, "it was taken");
        require(bytes4(said) == why, "refused for another reason");
    }

    /// Asks as the owner, waits the week, and does it.
    function _slowly(address who, bytes memory call) internal {
        _yes(who, call);
        _later(SLOW);
        _yes(who, call);
    }

    function _later(uint256 time) internal {
        kvm.warp(block.timestamp + time);
    }

    function _payCall(address to, uint256 amount) internal view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.pay, (safe, address(usd), to, amount));
    }

    function _payLater(address to, uint256 amount) internal view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.paySlowly, (safe, address(usd), to, amount));
    }

    /// Taking it over with nothing set, unless a test says what.
    function _takeCall() internal view returns (bytes memory) {
        AccountKeeper.Start memory nothing;
        return _takeWith(nothing);
    }

    function _takeWith(AccountKeeper.Start memory s) internal view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.take, (safe, s));
    }

    function _acceptCall() internal view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.accept, (safe));
    }

    function _stopCall() internal view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.stop, (safe, 0, new address[](0), new bytes[](0)));
    }

    function _key() internal returns (uint256) {
        return kvm.randomUint(1, type(uint128).max);
    }

    function _signed(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = kvm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// The call with which friends `one` and `two` name a new owner, signed over any digest.
    function _friendsSay(uint256 one, uint256 two, address newOwner, uint256 deadline, bytes32 digest) internal view returns (bytes memory) {
        // In the order of their addresses, as the contract takes them.
        if (one > two) (one, two) = (two, one);
        (address[] memory signers, bytes[] memory signatures) = (new address[](2), new bytes[](2));
        (signers[0], signers[1]) = (friends[one], friends[two]);
        (signatures[0], signatures[1]) = (_signed(friendKey[one], digest), _signed(friendKey[two], digest));
        return abi.encodeCall(AccountKeeper.recover, (safe, newOwner, false, deadline, signers, signatures));
    }

    /// All three of them name a new owner, and want to overrule the key.
    function _allSay(address newOwner, uint256 deadline) internal view returns (bytes memory) {
        bytes32 digest = keeper.recoverDigest(safe, newOwner, true, deadline);
        bytes[] memory signatures = new bytes[](3);
        for (uint256 i; i < 3; ++i) signatures[i] = _signed(friendKey[i], digest);
        return abi.encodeCall(AccountKeeper.recover, (safe, newOwner, true, deadline, friends, signatures));
    }

    function _recoverAll(address newOwner) internal view returns (bytes memory) {
        return _allSay(newOwner, block.timestamp + 1 days);
    }

    /// The owner's key stops it together with friend `which`.
    function _stopWithFriend(uint256 which) internal view returns (bytes memory) {
        return _stopWithFriend(which, block.timestamp + 1 days);
    }

    function _stopWithFriend(uint256 which, uint256 deadline) internal view returns (bytes memory) {
        (address[] memory one, bytes[] memory said) = (new address[](1), new bytes[](1));
        (one[0], said[0]) = (friends[which], _signed(friendKey[which], keeper.standDigest(safe, deadline)));
        return abi.encodeCall(AccountKeeper.stop, (safe, deadline, one, said));
    }

    function _recover(address newOwner) internal view returns (bytes memory) {
        uint256 deadline = block.timestamp + 1 days;
        return _friendsSay(0, 1, newOwner, deadline, keeper.recoverDigest(safe, newOwner, false, deadline));
    }

    /// Asks for it, and says under which name it waits.
    function _ask(address who, bytes memory call) internal returns (bytes32 id) {
        kvm.recordLogs();
        _yes(who, call);
        KeeperVm.Log[] memory logs = kvm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) if (logs[i].topics[0] == AccountKeeper.Asked.selector) id = logs[i].topics[2];
        require(id != bytes32(0), "it was not asked for");
    }

    function _agreeCall(uint256 key, bytes32 digest, bytes32 id, bytes memory call, uint256 deadline) internal view returns (bytes memory) {
        return abi.encodeCall(AccountKeeper.agree, (safe, id, call, kvm.addr(key), deadline, _signed(key, digest)));
    }

    /// Friend `which` signs that they agree to what waits under this name.
    function _agrees(uint256 which, bytes32 id, bytes memory call) internal view returns (bytes memory) {
        uint256 deadline = block.timestamp + DAY;
        return _agreeCall(friendKey[which], keeper.agreeDigest(safe, id, call, deadline), id, call, deadline);
    }

    function _ownerNow() internal view returns (address) {
        return keeper.accountOf(safe).owner;
    }
}
