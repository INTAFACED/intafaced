/**
 * Cents as the engine's own sentences say them, so that a figure in the list under a sentence is the same one: what a trade makes is never shown
 * better than it is, and what something costs never smaller.
 */
import { round } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import { cash } from './kit.tsx';

type Of = Dec | null | undefined;
export const makes = (of: Of): string => cash(of && round(of, 2, 'floor'), true);
export const gets = (of: Of): string => cash(of && round(of, 2, 'floor'));
export const costs = (of: Of): string => cash(of && round(of, 2, 'ceil'));
