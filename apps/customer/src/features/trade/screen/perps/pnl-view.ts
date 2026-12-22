const PNL_VIEWS = ['lines', 'calendar', 'markets'] as const;
export type PnlView = (typeof PNL_VIEWS)[number];

export const pnlViewOf = (kept: unknown): PnlView | null => PNL_VIEWS.find((view) => view === kept) ?? null;
