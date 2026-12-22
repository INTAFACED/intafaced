export interface DeskRoom {
  readonly id: string;
  readonly href: string;
  readonly label: string;
  readonly job: string;
}

export const DESK_ROOMS: readonly DeskRoom[] = [
  { id: 'overview', href: '/trade-ops', label: 'Health', job: 'Is matching up, is the book accepting orders, what is open right now.' },
  {
    id: 'markets',
    href: '/trade-ops/markets',
    label: 'Markets',
    job: 'Status of each market; halt, reduce-only, post-only, resume, delist.',
  },
  {
    id: 'fees',
    href: '/trade-ops/fees',
    label: 'Fees and convert',
    job: 'Fee versions by pair group, VIP tiers, rebates and notices with a second founder; Convert limits, quotes and fiat buy fees.',
  },
  {
    id: 'feeds',
    href: '/trade-ops/feeds',
    label: 'Market feeds',
    job: "Each market's candle stream: age, last tick, delayed or stale past the owner's ages; the feed source and symbol control.",
  },
  {
    id: 'charts-settings',
    href: '/trade-ops/charts/settings',
    label: 'Charts settings',
    job: 'Owner values the charts module enforces; a data class change needs a second founder.',
  },
  {
    id: 'kill-switch',
    href: '/trade-ops/kill-switch',
    label: 'Kill switch',
    job: 'Stop new orders for the whole trade module; mass cancel; venue halt.',
  },
  {
    id: 'risk-limits',
    href: '/trade-ops/risk-limits',
    label: 'Risk limits',
    job: 'Per-market limits the engine enforces, and who may change them.',
  },
  {
    id: 'approvals',
    href: '/trade-ops/approvals',
    label: 'Freezes & approvals',
    job: 'Trading restrictions per account; second-person approvals.',
  },
  {
    id: 'vip-applications',
    href: '/trade-ops/vip-applications',
    label: 'VIP applications',
    job: 'Decide applications for a VIP fee tier with a second founder; grant the trial the owner publishes.',
  },
  {
    id: 'routing',
    href: '/trade-ops/routing',
    label: 'Routing',
    job: 'Our users’ orders routed to each venue: volume and our builder fees as each venue reports them; house exposure none.',
  },
  {
    id: 'builder-account',
    href: '/trade-ops/builder-account',
    label: 'Builder account',
    job: 'Our builder address’s account mode at each venue beside the mode required for builder fees; its alerts.',
  },
  { id: 'orders', href: '/trade-ops/orders', label: 'Orders', job: 'Open orders across accounts; open one; seeded or customer.' },
  {
    id: 'accounts',
    href: '/trade-ops/accounts',
    label: 'Accounts',
    job: 'One person’s venue account and ratio history beside their partner balance, read-only, each from its source.',
  },
  { id: 'audit', href: '/trade-ops/audit', label: 'Audit', job: 'Who changed what: kill switches, restrictions, approvals.' },
];
