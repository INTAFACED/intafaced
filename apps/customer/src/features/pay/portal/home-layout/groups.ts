import type { layoutCopy as c } from './copy';

type Key = Exclude<Parameters<typeof c.t>[0], 'paymentReference'>;
type NavOptions = { match?: string; when?: 'payfac' };
export type NavItem = [href: string, label: Key, options?: NavOptions];
export type NavGroup = { label: Key; items: NavItem[] };

export const noBusinessGroup: NavGroup = { label: 'openBusiness', items: [['/pay/onboarding', 'openBusiness']] };

export const groups: NavGroup[] = [
  {
    label: 'settings',
    items: [['/pay/developer/keys', 'developers', { match: '/pay/developer' }]],
  },
];
