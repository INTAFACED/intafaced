/** Whether a wallet has one way in, which Home asks. The ways themselves (`ways.tsx`) come with their page. */
import type { Made } from './ways.tsx';

export const isBare = ({ outlives }: Made): boolean => outlives === 'nothing' || outlives === 'unknown';
