/**
 * The chart's studies and the lines somebody wrote, with their arithmetic. It is the one the alerts use too, so that an alert and the chart say the same
 * number for a candle. Whoever imports this can work them out from the first moment on; a chart asks for it once it has one.
 */
import { ownStudy } from '@intafaced/conditions/own-line';
import { Running } from '@intafaced/conditions/running';
import { nameOf as ourName, studyOf as ours } from '@intafaced/conditions/studies';
import { type Reads, studyReads } from './studies.ts';
import { drawLane, drawTraces, spanOf } from './study-draw.ts';

/** One of ours, or a line somebody wrote (`own-lines.feature.ts`). Only the charts know those: an alert and a scan ask the services, which don't. */
export const studyOf: Reads['studyOf'] = (id) => ours(id) ?? ownStudy(id);
export const nameOf: Reads['nameOf'] = (u) => ownStudy(u.id)?.name ?? ourName(u);
studyReads.by({ studyOf, nameOf, running: () => new Running(), draw: { traces: drawTraces, lane: drawLane, span: spanOf } });

export { type Own, ownId, ownOf } from '@intafaced/conditions/own-id';
export { ownLine } from '@intafaced/conditions/own-line';
export * from '@intafaced/conditions/studies';
export { figure, loosely } from './studies.ts';
