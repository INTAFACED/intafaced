// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

interface IPaidOut {
    function paidOut(address firm, bytes32 id) external view returns (bool);
}

/// Never deployed. One read call that says two things about one and the same block: whether the payout contract has paid this payout, and
/// which block that is, by its number and the hash of the one before it. So a node that answers for another block than the one it was asked
/// about gives itself away.
contract PaidCheck {
    constructor(address desk, address firm, bytes32 id) {
        bool paid = IPaidOut(desk).paidOut(firm, id);
        bytes32 parent = blockhash(block.number - 1);
        assembly {
            mstore(0, number())
            mstore(32, parent)
            mstore(64, paid)
            return(0, 96)
        }
    }
}
