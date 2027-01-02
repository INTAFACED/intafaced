import { later } from './later.tsx';

export const CashDay = later(() => import('./cash-day.tsx').then((m) => m.CashDay));
