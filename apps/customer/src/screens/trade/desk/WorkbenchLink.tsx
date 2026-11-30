import { chartsHref } from '../../charts/workbench';
import { flowCopy } from './order-flow-copy';

/** The desk market's chart workbench, `/charts/<pair>`: the way from the spot desk (and so from Trade's Markets) to the full chart. */
export function WorkbenchLink({ symbol }: { symbol: string }) {
  const { t } = flowCopy.useCopy();
  return (
    <a className="lt-link" data-testid="dk-open-workbench" href={chartsHref(symbol.replace('/', '-'))}>
      {t('Full chart')}
    </a>
  );
}
