// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

interface IUSDC {
    function transfer(address to, uint256 value) external returns (bool);
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        bytes calldata signature
    ) external;
}

/// Pays a whole list from a firm's own wallet in one transaction. It takes exactly the total the firm signed for, pays every line, and
/// sends back what could not be paid. It holds nothing between transactions, and it has no owner, no upgrade and no fee.
///
/// Anyone may submit a payout. All they can do is run exactly what the firm signed: the token's nonce is a hash of the whole list.
contract PayoutDesk {
    struct Payout {
        /// The wallet the money comes from. May be a contract wallet, for example a Safe.
        address firm;
        /// Chosen by the firm's desk. A firm's payout id is paid once, whichever version of the list is submitted.
        bytes32 id;
        /// Must have signed as well. Zero when the firm's wallet alone decides.
        address secondApprover;
        uint256 validBefore;
    }

    IUSDC public constant TOKEN = IUSDC(0x036CbD53842c5426634e7929541eC2318f3dCF7e);
    bytes32 private constant AUTHORIZATION = keccak256("intafaced/payout-desk/authorization/v1");
    bytes32 private constant DOMAIN_TYPE =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant APPROVAL_TYPE = keccak256(
        "SecondApproval(address firm,bytes32 payout,uint256 people,uint256 total,uint256 validBefore,bytes32 authorization)"
    );
    uint256 private constant HALF_ORDER = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;
    /// Left over before every transfer, so that a person can only go unpaid because the token said no, never because the submitter
    /// gave too little gas.
    uint256 private constant ROOM = 150_000;

    mapping(address firm => mapping(bytes32 id => bool)) public paidOut;

    /// The token refused this line. Its amount went back to the firm.
    event LineReturned(bytes32 indexed id, uint256 indexed index, address to, uint256 amount);
    event PaidOut(
        address indexed firm, bytes32 indexed id, bytes32 indexed authorization, uint256 people, uint256 paid, uint256 returned
    );

    error AlreadyPaidOut();
    error EmptyList();
    error BadLine(uint256 index);
    error SecondApprovalInvalid();
    error NotEnoughGas();
    error ReturnFailed();

    /// Each line is one word: the amount in the upper 96 bits, the address in the lower 160.
    function pay(Payout calldata p, uint256[] calldata lines, bytes calldata firmSignature, bytes calldata secondSignature)
        external
        returns (uint256 paid, uint256 returned)
    {
        if (paidOut[p.firm][p.id]) revert AlreadyPaidOut();
        paidOut[p.firm][p.id] = true;

        (bytes32 authorization, uint256 total) = authorizationOf(p, lines);
        if (p.secondApprover != address(0)) {
            bytes32 digest = secondApprovalDigest(p, lines.length, total, authorization);
            if (!_signed(p.secondApprover, digest, secondSignature)) revert SecondApprovalInvalid();
        }
        _take(p, total, authorization, firmSignature);
        returned = _payLines(p.id, lines);
        if (returned != 0 && !TOKEN.transfer(p.firm, returned)) revert ReturnFailed();
        paid = total - returned;
        emit PaidOut(p.firm, p.id, authorization, lines.length, paid, returned);
    }

    function _take(Payout calldata p, uint256 total, bytes32 authorization, bytes calldata signature) private {
        TOKEN.receiveWithAuthorization(p.firm, address(this), total, 0, p.validBefore, authorization, signature);
    }

    function _payLines(bytes32 id, uint256[] calldata lines) private returns (uint256 returned) {
        for (uint256 i = 0; i < lines.length; i++) {
            if (gasleft() < ROOM) revert NotEnoughGas();
            (address to, uint256 amount) = _line(lines[i]);
            bool ok;
            try TOKEN.transfer(to, amount) returns (bool answer) {
                ok = answer;
            } catch {}
            if (!ok) {
                returned += amount;
                emit LineReturned(id, i, to, amount);
            }
        }
    }

    /// The nonce the firm's signature must carry for exactly this list, and the total it must be for.
    function authorizationOf(Payout calldata p, uint256[] calldata lines)
        public
        view
        returns (bytes32 authorization, uint256 total)
    {
        if (lines.length == 0) revert EmptyList();
        for (uint256 i = 0; i < lines.length; i++) {
            (address to, uint256 amount) = _line(lines[i]);
            // A transfer to this contract would strand the money here.
            if (to == address(0) || to == address(this) || amount == 0) revert BadLine(i);
            total += amount;
        }
        authorization = keccak256(
            abi.encode(
                AUTHORIZATION,
                block.chainid,
                address(this),
                p.firm,
                p.id,
                p.secondApprover,
                p.validBefore,
                keccak256(abi.encodePacked(lines))
            )
        );
    }

    /// What the second approver signs (EIP-712).
    function secondApprovalDigest(Payout calldata p, uint256 people, uint256 total, bytes32 authorization)
        public
        view
        returns (bytes32)
    {
        bytes32 domain =
            keccak256(abi.encode(DOMAIN_TYPE, keccak256("INTAFACED payout desk"), keccak256("1"), block.chainid, address(this)));
        bytes32 message = keccak256(abi.encode(APPROVAL_TYPE, p.firm, p.id, people, total, p.validBefore, authorization));
        return keccak256(abi.encodePacked("\x19\x01", domain, message));
    }

    function _line(uint256 word) private pure returns (address to, uint256 amount) {
        return (address(uint160(word)), word >> 160);
    }

    /// The same rule as the token's: an address with code is asked (ERC-1271), any other is recovered from the signature.
    function _signed(address signer, bytes32 digest, bytes calldata signature) private view returns (bool) {
        if (signer.code.length != 0) {
            (bool ok, bytes memory answer) =
                signer.staticcall(abi.encodeWithSignature("isValidSignature(bytes32,bytes)", digest, signature));
            return ok && answer.length >= 32 && abi.decode(answer, (bytes32)) == bytes32(bytes4(0x1626ba7e));
        }
        if (signature.length != 65) return false;
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        if (uint256(s) > HALF_ORDER) return false;
        address recovered = ecrecover(digest, uint8(signature[64]), r, s);
        return recovered != address(0) && recovered == signer;
    }
}
