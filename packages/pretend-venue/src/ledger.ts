import { abs, d, text } from './decimal.js';

/**
 * Every movement of money the venue lists in `userNonFundingLedgerUpdates`, with its own field names. All but the last three were read on the
 * test network; those two before the last stand only in the documentation ("L1 data schemas"), and the last is made up: a kind nobody knows yet.
 */
export const LEDGER_KINDS = [
  'deposit',
  'withdraw',
  'accountClassTransfer',
  'internalTransfer',
  'subAccountTransfer',
  'send',
  'spotTransfer',
  'spotGenesis',
  'vaultCreate',
  'vaultDeposit',
  'vaultWithdraw',
  'vaultDistribution',
  'vaultLeaderCommission',
  'liquidation',
  'rewardsClaim',
  'cStakingTransfer',
  'borrowLend',
  'deployGasAuction',
  'activateDexAbstraction',
  'accountActivationGas',
  'perpDexClassTransfer',
  'somethingNew',
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** Kinds that leave the perps money as it was: coins, staking and gas are elsewhere, and a liquidation is a loss, not a transfer. */
export const NOT_PERPS_MONEY: ReadonlySet<LedgerKind> = new Set([
  'spotTransfer',
  'spotGenesis',
  'liquidation',
  'rewardsClaim',
  'cStakingTransfer',
  'deployGasAuction',
]);

export interface Movement {
  readonly user: string;
  /** Below zero it goes out of the user's account. The fee comes on top, but for an `internalTransfer`: there it comes out of what arrives. */
  readonly usdc: string;
  readonly fee?: string;
  /** Whoever is on the other side. */
  readonly other?: string;
  readonly vault?: string;
  /** Of a `send`: '' is the perps account, 'spot' the coins, anything else another perps exchange. */
  readonly sourceDex?: string;
  readonly destinationDex?: string;
  readonly nonce?: number;
}

/** The `delta` of one row. */
export function ledgerRow(kind: LedgerKind, m: Movement): Record<string, unknown> {
  const { other = `0x${'9'.repeat(40)}`, vault = `0x${'8'.repeat(40)}`, nonce = 1, sourceDex = '', destinationDex = '' } = m;
  const amount = text(abs(d(m.usdc)));
  const [fee, isIn] = [text(d(m.fee ?? '0')), d(m.usdc) >= 0n];
  const [from, to] = isIn ? [other, m.user] : [m.user, other];
  const feeToken = fee === '0.0' ? '' : 'USDC';
  const type = kind;
  switch (kind) {
    case 'deposit':
      return { type, usdc: amount };
    case 'withdraw':
      return { type, usdc: amount, nonce, fee };
    case 'accountClassTransfer':
      return { type, usdc: amount, toPerp: isIn };
    case 'internalTransfer':
      return { type, usdc: amount, user: from, destination: to, fee };
    case 'subAccountTransfer':
      return { type, usdc: amount, user: from, destination: to };
    case 'send':
      return {
        type,
        user: from,
        destination: to,
        sourceDex,
        destinationDex,
        token: 'USDC',
        amount,
        usdcValue: amount,
        fee,
        nativeTokenFee: '0.0',
        nonce,
        feeToken,
      };
    case 'spotTransfer':
      return {
        type,
        token: 'USDC',
        amount,
        usdcValue: amount,
        user: from,
        destination: to,
        fee,
        nativeTokenFee: '0.0',
        nonce: null,
        feeToken,
      };
    case 'spotGenesis':
      return { type, token: 'USDC', amount: text(d(m.usdc)) };
    case 'vaultCreate':
      return { type, vault, usdc: amount, fee };
    case 'vaultDeposit':
    case 'vaultDistribution':
      return { type, vault, usdc: amount };
    case 'vaultWithdraw':
      return {
        type,
        vault,
        user: m.user,
        requestedUsd: amount,
        commission: '0.0',
        closingCost: '0.0',
        basis: amount,
        netWithdrawnUsd: amount,
      };
    case 'vaultLeaderCommission':
      return { type, user: m.user, usdc: amount };
    case 'liquidation':
      return {
        type,
        liquidatedNtlPos: amount,
        accountValue: '0.0',
        leverageType: 'Cross',
        liquidatedPositions: [{ coin: 'BTC', szi: '0.001' }],
      };
    case 'rewardsClaim':
      return { type, amount, token: '' };
    case 'cStakingTransfer':
      return { type, token: 'HYPE', amount, isDeposit: !isIn };
    case 'borrowLend':
      return { type, token: 'USDC', operation: isIn ? 'withdraw' : 'supply', amount, interestAmount: '0.0' };
    case 'deployGasAuction':
      return { type, token: 'HYPE', amount };
    case 'activateDexAbstraction':
      return { type, dex: 'other', token: 'USDC', amount };
    case 'accountActivationGas':
      return { type, amount, token: 'USDC' };
    case 'perpDexClassTransfer':
      return { type, amount, token: 'USDC', dex: '', toPerp: isIn };
    case 'somethingNew':
      return { type, amount };
  }
}
