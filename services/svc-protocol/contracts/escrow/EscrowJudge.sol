// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IArbitratedEscrow {
    function arbiterResolve(uint256 dealId, bool releaseToBuyer) external;
}

/**
 * INTAFACED's support judge for disputed P2P deals: the arbiter each deal names at `open`.
 *
 * One judge alone decides nothing. A ruling reaches the escrow when a second, different judge signs the same outcome.
 * The judges and the escrow are fixed at deployment, and this contract holds no coins: the escrow pays only the deal's
 * buyer or its seller, and only while the deal is disputed.
 */
contract EscrowJudge {
    struct Vote {
        address judge;
        bool releaseToBuyer;
    }

    IArbitratedEscrow public immutable escrow;
    mapping(address account => bool) public isJudge;
    /** The ruling one judge has signed and no second judge has yet. */
    mapping(uint256 dealId => Vote) public pending;

    event RulingSigned(uint256 indexed dealId, address indexed judge, bool releaseToBuyer);

    error BadJudges();
    error NotJudge();

    constructor(address escrow_, address[] memory judges) {
        if (escrow_.code.length == 0 || judges.length < 2) revert BadJudges();
        escrow = IArbitratedEscrow(escrow_);
        for (uint256 i = 0; i < judges.length; i++) {
            if (judges[i] == address(0) || isJudge[judges[i]]) revert BadJudges();
            isJudge[judges[i]] = true;
        }
    }

    /** Signs a ruling. The second judge to sign the same outcome settles the deal; a different outcome replaces the first. */
    function rule(uint256 dealId, bool releaseToBuyer) external {
        if (!isJudge[msg.sender]) revert NotJudge();
        Vote memory first = pending[dealId];
        emit RulingSigned(dealId, msg.sender, releaseToBuyer);
        if (first.judge == address(0) || first.judge == msg.sender || first.releaseToBuyer != releaseToBuyer) {
            pending[dealId] = Vote({judge: msg.sender, releaseToBuyer: releaseToBuyer});
            return;
        }
        delete pending[dealId];
        escrow.arbiterResolve(dealId, releaseToBuyer);
    }
}
