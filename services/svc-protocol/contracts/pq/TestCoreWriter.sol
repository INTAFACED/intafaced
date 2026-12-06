// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/**
 * TEST ONLY: Hyperliquid's CoreWriter as the local TEST chain has it (J-wallet-27). The stack puts this code at CoreWriter's
 * own address, 0x3333333333333333333333333333333333333333, so a contract calls it exactly as it would on a HyperEVM. Like
 * the real one it only logs the action under its sender; the TEST venue reads the log and acts on that sender's venue
 * account (packages/venue-sim src/core-writer.ts), as HyperCore does.
 */
contract TestCoreWriter {
    event RawAction(address indexed user, bytes data);

    function sendRawAction(bytes calldata data) external {
        emit RawAction(msg.sender, data);
    }
}
