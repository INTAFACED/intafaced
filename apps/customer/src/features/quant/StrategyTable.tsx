import { quantStrategyHeadSchema, quantStrategyListOutputSchema, type QuantStrategyHead } from '@intafaced/contracts/quant-algo';
import { QUANT_STUDIO_LIST } from '@intafaced/contracts/quant-studio-procedures';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { parsesAs } from '../../shared/api';
import { DataTable } from '../../shared/ui';
import { Read } from '../more';
import { MorePages, useStrategyPages, type StrategyPageRead } from './strategy-pages';
import { studioCopy } from './studio-copy';

export { STRATEGY_PAGE } from './strategy-pages';

const page = quantStrategyListOutputSchema.extend({ strategies: z.array(quantStrategyHeadSchema) });
const headPage: StrategyPageRead<QuantStrategyHead> = (api, input, signal) =>
  api.call(QUANT_STUDIO_LIST, input, { signal, accept: parsesAs(page) });

export function StrategyTable({
  label,
  reloadKey,
  empty,
  action,
}: {
  label: string;
  reloadKey: string;
  empty: ReactNode;
  action?: (strategy: QuantStrategyHead) => ReactNode;
}) {
  const { t } = studioCopy.useCopy();
  const pages = useStrategyPages('studio.list', headPage, reloadKey);
  return (
    <Read resource={pages.first.resource} retry={pages.first.reload}>
      {(data) => {
        const { rows, cursor } = pages.rowsOf(data);
        if (!rows.length) return <>{empty}</>;
        return (
          <>
            <DataTable headers={action ? [t('name'), t('versionHeading'), t('actions')] : [t('name'), t('versionHeading')]} label={label}>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td lang="und">{s.name}</td>
                  <td>{t('version', { version: s.version })}</td>
                  {action && <td>{action(s)}</td>}
                </tr>
              ))}
            </DataTable>
            <MorePages cursor={cursor} busy={pages.busy} failure={pages.failure} more={(next) => void pages.more(next)} />
          </>
        );
      }}
    </Read>
  );
}
