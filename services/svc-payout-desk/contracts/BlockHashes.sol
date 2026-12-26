// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// Never deployed. It runs inside one read call: what it answers instead of code is how many blocks it was asked for and the hash of each.
/// The number stands in front because code may not begin with the byte 0xef, and one hash in 256 does. The chain itself
/// keeps those of its last 8,191 blocks (EIP-2935). Asked at a block given by its hash, this is that block's own past, so a node on
/// another branch cannot answer with its own blocks. One hash that is not kept makes the whole call fail.
contract BlockHashes {
    constructor(uint256[] memory numbers) {
        assembly {
            let at := add(numbers, 32)
            let size := mul(mload(numbers), 32)
            for { let end := add(at, size) } lt(at, end) { at := add(at, 32) } {
                let ok := staticcall(gas(), 0x0000F90827F1C53a10cb7A02335B175320002935, at, 32, at, 32)
                // On a chain without that store the call succeeds and gives nothing back.
                if or(iszero(ok), or(iszero(eq(returndatasize(), 32)), iszero(mload(at)))) { revert(0, 0) }
            }
            return(numbers, add(size, 32))
        }
    }
}
