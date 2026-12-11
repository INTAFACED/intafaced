export const CONVENTIONS = ['pnl', 'drawdown', 'prices', 'entry', 'modes'] as const;
export type Convention = (typeof CONVENTIONS)[number];
export const conventionPath = (id: Convention) => `/wallet/conventions/${id}`;
