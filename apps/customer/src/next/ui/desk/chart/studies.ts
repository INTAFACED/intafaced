/** The chart's studies. Their arithmetic is the one the alerts use too, so that an alert and the chart say the same number for a candle. */
import { ownStudy } from '@intafaced/conditions/own-line';
import { nameOf as ourName, studyOf as ours, type Study, type Used } from '@intafaced/conditions/studies';

export * from '@intafaced/conditions/studies';
export { type Own, ownId, ownLine, ownOf } from '@intafaced/conditions/own-line';

/** One of ours, or a line somebody wrote (`own-lines.feature.ts`). Only the charts know those: an alert and a scan ask the services, which don't. */
export const studyOf = (id: string): (Study & { readonly needs?: number }) | undefined => ours(id) ?? ownStudy(id);
export const nameOf = (u: Used): string => ownStudy(u.id)?.name ?? ourName(u);
