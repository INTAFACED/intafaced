import type { Draft } from '../../plug';

/** The part of "I'm leaving" in one market. */
export type LeaveHere = Extract<Draft, { do: 'leave' }> & { readonly market: string };
export const isLeaveHere = (draft: Draft): draft is LeaveHere => draft.do === 'leave' && !!draft.market;
