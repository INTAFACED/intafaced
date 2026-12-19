import { isStarred as starred } from '../box/actions';
import { runInlineAction } from '../box/ui';

/** Watching goes through the foundation's own "watch" action, so the box, the menu and this star agree. */
export const isStarred = starred;
export const doActionStar = (coin: string) => runInlineAction('watch', { kind: 'coin', coin });
