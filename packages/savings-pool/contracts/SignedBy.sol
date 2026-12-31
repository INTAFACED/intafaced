// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title SignedBy
/// @notice Whether somebody signed these words. An ordinary wallet signs itself; a wallet that is a contract is asked by ERC-1271.
library SignedBy {
    bytes4 internal constant MAGIC = 0x1626ba7e;
    uint256 private constant HALF_ORDER = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// @dev Nobody (the zero address) for whatever is not one plain signature. Every signature has a second form with a high `s`: refused.
    function signer(bytes32 digest, bytes memory signature) internal pure returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly ("memory-safe") {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
            v := byte(0, mload(add(signature, 96)))
        }
        if ((v != 27 && v != 28) || uint256(s) > HALF_ORDER) return address(0);
        return ecrecover(digest, v, r, s);
    }

    function isSignedBy(address who, bytes32 digest, bytes memory signature) internal view returns (bool) {
        if (who == address(0)) return false;
        if (signer(digest, signature) == who) return true;
        if (who.code.length == 0) return false;
        (bool ok, bytes memory answer) = who.staticcall(abi.encodeWithSelector(MAGIC, digest, signature));
        return ok && answer.length >= 32 && abi.decode(answer, (bytes32)) == bytes32(MAGIC);
    }
}
