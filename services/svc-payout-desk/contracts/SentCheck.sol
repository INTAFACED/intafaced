// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// Never deployed. One read call, made as the account it is about. The address that this contract would get follows from that account and
/// from how many transactions it has sent, so it proves the number. The block's own number and the hash of the one before say at which block.
contract SentCheck {
    constructor() {
        bytes32 parent = blockhash(block.number - 1);
        assembly {
            mstore(0, number())
            mstore(32, parent)
            mstore(64, address())
            return(0, 96)
        }
    }
}
