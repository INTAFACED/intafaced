/** Every way the lock says no. Each is one fact, so that whoever reads it knows what to do next. */
export const REAL_MONEY_REFUSALS = {
  not_production: 'real money needs APP_ENV exactly "prod", and no beta posture beside it',
  build_unknown: 'this program does not know the commit it was built from',
  founders_unset: "the two founders' public addresses are not set",
  founders_invalid: "the founders' setting does not hold exactly two different addresses",
  release_missing: 'there is no release',
  release_unreadable: 'the release cannot be read exactly as it was signed',
  signature_missing: 'the release does not carry two signatures',
  signed_twice_by_one: 'one founder signed twice',
  signature_not_a_founders: 'a signature does not belong to a founder for exactly this text',
  other_build: 'the release is for another commit',
  other_network: 'the release is for another network',
  release_ended: 'the release has ended',
  clock_unsure: "the network's time is not known, or the clock of this machine is far from it",
  not_allowed: 'the release does not allow this kind of move',
  account_not_allowed: 'the release does not name this account',
  amount_unknown: 'the size in US dollars is not known, so no limit can hold',
  above_largest: 'this is above the largest single amount of the release',
  day_total_reached: 'this would pass the largest total of the release for 24 hours',
  key_reused: 'this name already stands for another amount, account or signature',
  tally_unreadable: 'what was already sent cannot be read or written',
} as const;

export type RealMoneyRefusal = keyof typeof REAL_MONEY_REFUSALS;

export class RealMoneyRefusedError extends Error {
  readonly code: `real_money.${RealMoneyRefusal}`;
  constructor(
    readonly reason: RealMoneyRefusal,
    detail?: string,
  ) {
    super(`refused: ${REAL_MONEY_REFUSALS[reason]}${detail ? ` (${detail})` : ''}`);
    this.code = `real_money.${reason}`;
    this.name = 'RealMoneyRefusedError';
  }
}
