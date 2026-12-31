import type { ComponentProps } from 'react';
import { later } from '../../columns/later';

// The ticket needs these rows only when looking at a public account. The account menu can show its own figures immediately.
export const AccountGlance = later<ComponentProps<typeof import('./Glance').AccountGlance>>(() =>
  import('./Glance').then((m) => m.AccountGlance),
);
export const Accounts = later<ComponentProps<typeof import('./Glance').Accounts>>(() => import('./Glance').then((m) => m.Accounts));
