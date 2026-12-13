import { useLocation } from '../../app/location';
import { helpSelection } from './help-guards';
import { HelpArticleRoom } from './help/HelpArticleRoom';
import { HelpHome } from './help/HelpHome';
import type { HelpPart } from './help/help-part';

export function PublicHelp({ at }: { at?: HelpPart | undefined } = {}) {
  useLocation();
  const selection = at ? ({ kind: 'browse' } as const) : helpSelection(location.pathname, location.search);
  return selection.kind === 'browse' ? <HelpHome at={at} /> : <HelpArticleRoom selection={selection} switchedOff={<HelpHome />} />;
}
