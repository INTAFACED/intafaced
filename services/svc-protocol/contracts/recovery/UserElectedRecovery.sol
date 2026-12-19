// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC1271} from "../interfaces/IAccount.sol";

/**
 * USER-ELECTED RECOVERY — ERC-1271 owner a SmartAccount may set (`socket.social-recovery`).
 *
 * Doctrine (tracker + S-K7 ADR + board S-A1): the platform must NEVER be a guardian.
 * A guardian is a second party who can take the account. This contract has:
 *   · no admin, no operator, no pause, no upgrade
 *   · no hardcoded platform address and no platform quorum
 *   · guardians the USER elects (`addGuardian`) and can revoke (`removeGuardian`)
 *
 * The current `owner` of THIS contract (constructor `owner_`, later rotated by
 * recovery) is the only address that manages the guardian set and the M-of-N
 * threshold. Each guardian backs one new owner at a time and may move to another;
 * every candidate has its own count and its own delay. Once a candidate has M
 * distinct guardians (calls, or ECDSA signatures over the recovery digest) and
 * `delay` seconds have passed since its first, anyone may rotate `owner` to it.
 * The sitting owner may `cancelRecovery` before that rotation lands, which
 * clears every candidate.
 *
 * This contract answers ERC-1271 so a SmartAccount can set it as `owner` and
 * keep signing through the current recovery-owner (EOA or nested ERC-1271).
 * Residual: it is not wired as the default SmartAccount owner — the account
 * still starts with whatever key the factory was given.
 *
 * Not upgradeable. Lose every guardian and the owner key, lose this owner.
 */
contract UserElectedRecovery is IERC1271 {
    bytes4 private constant ERC1271_MAGIC = 0x1626ba7e;
    bytes4 private constant ERC1271_FAIL = 0xffffffff;

    uint256 private constant SECP256K1_HALF_N =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    address public owner;
    uint64 public immutable delay;
    uint64 public threshold;
    uint64 public guardianCount;

    mapping(address => bool) public isGuardian;

    struct Candidate {
        uint64 approvals;
        uint64 proposedAt;
    }

    /** Moves on when a recovery lands or is cancelled, so no vote or signature outlives its round. */
    uint64 public recoveryRound;
    mapping(uint64 => mapping(address newOwner => Candidate)) public candidates;
    mapping(uint64 => mapping(address guardian => address newOwner)) public backing;

    event GuardianAdded(address indexed guardian);
    event GuardianRemoved(address indexed guardian);
    event ThresholdSet(uint64 threshold);
    event RecoveryProposed(address indexed guardian, address indexed newOwner, uint64 executeAfter);
    event RecoveryApproved(address indexed guardian, address indexed newOwner, uint64 approvals);
    event RecoveryWithdrawn(address indexed guardian, address indexed newOwner, uint64 approvals);
    event RecoveryCancelled(address indexed owner, uint64 round);
    event OwnerChanged(address indexed previousOwner, address indexed newOwner);

    error NotOwner();
    error NotGuardian();
    error InvalidGuardian();
    error InvalidOwner();
    error AlreadyGuardian();
    error ThresholdTooHigh();
    error RecoveryUnavailable();
    error NoRecovery();
    error AlreadyApproved();
    error DelayNotElapsed();
    error NotEnoughApprovals();
    error InvalidSignature();

    constructor(address owner_, uint64 delay_) {
        if (owner_ == address(0) || owner_ == address(this)) revert InvalidOwner();
        owner = owner_;
        delay = delay_;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function addGuardian(address guardian) external onlyOwner {
        if (guardian == address(0) || guardian == address(this)) revert InvalidGuardian();
        if (isGuardian[guardian]) revert AlreadyGuardian();
        isGuardian[guardian] = true;
        unchecked {
            guardianCount += 1;
        }
        emit GuardianAdded(guardian);
    }

    function removeGuardian(address guardian) external onlyOwner {
        if (!isGuardian[guardian]) revert NotGuardian();
        isGuardian[guardian] = false;
        unchecked {
            guardianCount -= 1;
        }
        _withdrawBacking(guardian);
        emit GuardianRemoved(guardian);
    }

    function setThreshold(uint64 threshold_) external onlyOwner {
        if (threshold_ > guardianCount) revert ThresholdTooHigh();
        threshold = threshold_;
        emit ThresholdSet(threshold_);
    }

    /**
     * A guardian backs `newOwner`. The first to do so opens that candidate's delay
     * window. A guardian already backing someone else moves their backing here.
     */
    function proposeRecovery(address newOwner) external {
        _requireLiveGuardian(msg.sender);
        if (newOwner == address(0) || newOwner == address(this)) revert InvalidOwner();
        if (!_recoveryQuorumPossible()) revert RecoveryUnavailable();
        if (backing[recoveryRound][msg.sender] == newOwner) revert AlreadyApproved();
        _withdrawBacking(msg.sender);
        _back(newOwner, msg.sender);
    }

    /**
     * Same as `proposeRecovery` for a candidate already open, but the guardian's ECDSA over `recoveryDigest(newOwner)`
     * may be submitted by anyone. Lets M signatures land without each guardian
     * sending a transaction. A signature only casts a first backing: moving one
     * takes the guardian's own call, so an old signature cannot move it back.
     */
    function approveRecoveryWithSignature(address guardian, address newOwner, bytes calldata signature) external {
        _requireLiveGuardian(guardian);
        _requireOpen(newOwner);
        if (backing[recoveryRound][guardian] != address(0)) revert AlreadyApproved();
        (address recovered, bool valid) = _tryRecover(recoveryDigest(newOwner), signature);
        if (!valid || recovered != guardian) revert InvalidSignature();
        _back(newOwner, guardian);
    }

    function executeRecovery(address newOwner) external {
        _requireOpen(newOwner);
        if (!_recoveryQuorumPossible()) revert RecoveryUnavailable();
        Candidate memory candidate = candidates[recoveryRound][newOwner];
        if (candidate.approvals < threshold) revert NotEnoughApprovals();
        if (block.timestamp < uint256(candidate.proposedAt) + uint256(delay)) revert DelayNotElapsed();

        address previous = owner;
        recoveryRound += 1;
        owner = newOwner;
        emit OwnerChanged(previous, newOwner);
    }

    /** Clears every candidate of this round, and every signature made for it. */
    function cancelRecovery() external onlyOwner {
        uint64 round = recoveryRound;
        recoveryRound = round + 1;
        emit RecoveryCancelled(msg.sender, round);
    }

    /**
     * Digest guardians sign for `approveRecoveryWithSignature`.
     * Bound to this contract, chain, round, and the new owner so a
     * signature cannot be replayed onto a later recovery.
     */
    function recoveryDigest(address newOwner) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), block.chainid, recoveryRound, newOwner));
    }

    /**
     * @param hash Digest the SmartAccount is validating (typically userOpHash).
     * @param signature 65-byte secp256k1 (r,s,v) if `owner` is an EOA; otherwise
     *        forwarded to the nested ERC-1271 owner (e.g. PasskeyOwner).
     */
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        address current = owner;
        if (current.code.length > 0) {
            (bool ok, bytes memory returned) = current.staticcall(
                abi.encodeWithSelector(IERC1271.isValidSignature.selector, hash, signature)
            );
            return (ok && returned.length >= 32 && abi.decode(returned, (bytes4)) == ERC1271_MAGIC)
                ? ERC1271_MAGIC
                : ERC1271_FAIL;
        }
        (address recovered, bool valid) = _tryRecover(hash, signature);
        return (valid && recovered == current) ? ERC1271_MAGIC : ERC1271_FAIL;
    }

    function _back(address newOwner, address guardian) private {
        Candidate storage candidate = candidates[recoveryRound][newOwner];
        if (candidate.approvals == 0) {
            candidate.proposedAt = uint64(block.timestamp);
            emit RecoveryProposed(guardian, newOwner, uint64(block.timestamp) + delay);
        }
        candidate.approvals += 1;
        backing[recoveryRound][guardian] = newOwner;
        emit RecoveryApproved(guardian, newOwner, candidate.approvals);
    }

    /** A candidate left with nobody behind it starts its delay afresh if it is proposed again. */
    function _withdrawBacking(address guardian) private {
        address newOwner = backing[recoveryRound][guardian];
        if (newOwner == address(0)) return;
        Candidate storage candidate = candidates[recoveryRound][newOwner];
        candidate.approvals -= 1;
        delete backing[recoveryRound][guardian];
        emit RecoveryWithdrawn(guardian, newOwner, candidate.approvals);
    }

    function _requireOpen(address newOwner) private view {
        if (candidates[recoveryRound][newOwner].approvals == 0) revert NoRecovery();
    }

    function _requireLiveGuardian(address guardian) private view {
        if (!isGuardian[guardian]) revert NotGuardian();
    }

    function _recoveryQuorumPossible() private view returns (bool) {
        return threshold > 0 && guardianCount >= threshold;
    }

    function _tryRecover(bytes32 digest, bytes calldata signature) private pure returns (address, bool) {
        if (signature.length != 65) return (address(0), false);

        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);

        if (uint256(s) > SECP256K1_HALF_N) return (address(0), false);
        if (v != 27 && v != 28) return (address(0), false);

        address recovered = ecrecover(digest, v, r, s);
        if (recovered == address(0)) return (address(0), false);
        return (recovered, true);
    }
}
