import { encodeFunctionData } from 'viem';
import type { Address, Hex } from 'viem';
import { smartAccountAbi } from '../chain/abi.js';
import { hashSessionSpec, type SessionSpec } from './spec.js';

export interface UnsignedCall {
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
  readonly summary: string;
}

export class SessionRelay {
  buildSessionGrant(account: Address, spec: SessionSpec): UnsignedCall & { specHash: Hex } {
    return {
      to: account,
      data: encodeFunctionData({
        abi: smartAccountAbi,
        functionName: 'grantSession',
        args: [
          {
            key: spec.key,
            validAfter: spec.validAfter,
            validUntil: spec.validUntil,
            spendLimitWei: spec.spendLimitWei,
            targets: [...spec.targets],
            selectors: [...spec.selectors],
          },
        ],
      }),
      value: 0n,
      specHash: hashSessionSpec(spec),
      summary:
        `Grant ${spec.key} permission to call ${spec.targets.length} contract(s) ` +
        `until ${new Date(spec.validUntil * 1000).toISOString()}, spending at most ${spec.spendLimitWei} wei`,
    };
  }

  buildSessionRevoke(account: Address, sessionKey: Address): UnsignedCall {
    return {
      to: account,
      data: encodeFunctionData({ abi: smartAccountAbi, functionName: 'revokeSession', args: [sessionKey] }),
      value: 0n,
      summary: `Revoke session key ${sessionKey}`,
    };
  }

  buildRevokeAllSessions(account: Address): UnsignedCall {
    return {
      to: account,
      data: encodeFunctionData({ abi: smartAccountAbi, functionName: 'bumpSessionEpoch' }),
      value: 0n,
      summary: 'Revoke every session key on this account',
    };
  }
}
