export interface DeskRoom {
  readonly id: string;
  readonly href: string;
  readonly label: string;
  readonly job: string;
}

export const DESK_ROOMS: readonly DeskRoom[] = [
  {
    id: 'kill-switch',
    href: '/trade-ops/kill-switch',
    label: 'Kill switch',
    job: 'Stop new orders for the whole trade module; venue halt.',
  },
  {
    id: 'markets',
    href: '/trade-ops/markets',
    label: 'Markets',
    job: 'Status of each market; halt, reduce-only, post-only, resume, delist.',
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
    id: 'builder-account',
    href: '/trade-ops/builder-account',
    label: 'Builder account',
    job: 'Our builder address’s account mode at each venue beside the mode required for builder fees; its alerts.',
  },
];
