const LABEL: Readonly<Record<string, string>> = {
  balance_remaining: 'asset with a balance',
  open_loan: 'open loan',
  active_card: 'card not closed',
  active_schedule: 'active scheduled payment',
  pending_ramp: 'pending deposit or withdrawal',
  earn_position: 'earn position',
  open_order: 'open order',
  open_position: 'open position',
  convert_hold: 'convert in progress',
  open_offer: 'open P2P offer',
  open_trade: 'open P2P trade',
  open_dispute: 'open P2P dispute',
  open_withdrawal_hold: 'withdrawal not finished',
  open_screening_case: 'open screening case',
  open_deposit_hold: 'deposit not finished',
};

export function describeBlockers(blockers: readonly { code: string; count: number }[] | undefined): string | null {
  if (!blockers || blockers.length === 0) return null;
  return blockers.map((b) => (Object.hasOwn(LABEL, b.code) ? `${b.count} × ${LABEL[b.code]}` : `${b.count} × ${b.code}`)).join(', ');
}
