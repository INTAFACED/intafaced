import type { Row } from '../../base/command/index.ts';

/** A line of the finder that would ask one more thing in a window of its own. There is no such window here, so it isn't offered. */
export const endsHere = (r: Row): boolean => (r.do ?? r.acts?.[0]?.do)?.to === 'ask' || r.id === 'topic:person';
