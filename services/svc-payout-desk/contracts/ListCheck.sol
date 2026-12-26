// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

interface IBlocklist {
    function isBlacklisted(address account) external view returns (bool);
}

/// Never deployed. It runs inside one read call: what it answers instead of code is one byte per address, 1 when the token blocks the
/// address, plus 2 when it is a contract. A wallet that only delegates to code (EIP-7702) does not count as a contract.
contract ListCheck {
    constructor(address token, address[] memory who) {
        bytes memory flags = new bytes(who.length);
        for (uint256 i = 0; i < who.length; i++) {
            uint8 flag = IBlocklist(token).isBlacklisted(who[i]) ? 1 : 0;
            address account = who[i];
            uint256 size = account.code.length;
            uint256 head;
            assembly {
                extcodecopy(account, 0, 0, 3)
                head := shr(232, mload(0))
            }
            if (size != 0 && !(size == 23 && head == 0xef0100)) flag += 2;
            flags[i] = bytes1(flag);
        }
        assembly {
            return(add(flags, 32), mload(flags))
        }
    }
}
