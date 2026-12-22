import type { Plug } from '../plug';

/** What a screen may do. The second engineer fills these; until then a screen asks `acts.preview` and gets nothing. */
export type Acts = Pick<Plug, 'preview' | 'review' | 'send'>;
export const acts: Partial<Acts> = {};
