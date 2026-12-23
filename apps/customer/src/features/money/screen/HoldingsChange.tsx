import { useState } from 'react';
import { ChipGroup, Fail, Key, Panel, Skel } from '@intafaced/ui/app';
import { moneyCopy } from './copy';
import { dec, num, refusalCopy } from './deps';
import { useValueText } from './display-unit';
import { VALUE_REFUSAL } from './pnl/ValueOverTime';
import { Shown } from './money-parts';
import { CHANGE_RANGES, useHoldingsChange, type BankHoldingsChange, type ChangeRangeKey } from './holdings-change-source';
import type { VenueHoldingsChange } from './where-holdings-change';
import { stamp } from '../../../shared/time';
import { usePreferences } from '../../../shared/preferences';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

function signedAmount(change: string, asset: string): string {
  return `${(dec(change) ?? 0n) > 0n ? '+' : ''}${num.coin(change)} ${asset}`;
}

export function HoldingsChange({ hidden }: { hidden: boolean }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const value = useValueText();
  const [key, setKey] = useState<ChangeRangeKey>('7d');
  const result = useHoldingsChange(CHANGE_RANGES.find((range) => range.key === key)!.hours);

  if (hidden) return null;
  let body;
  if (result.status === 'loading') body = <Skel rows={2} />;
  else if (result.status === 'error')
    body = (
      <div data-testid="money-state" data-slot="state-block" data-kind="error">
        <Fail
          name={t('Change unreadable')}
          action={
            <Key variant="grey" onClick={result.retry}>
              {t('Try again')}
            </Key>
          }
        />
      </div>
    );
  else if (result.status === 'refused') {
    const own = VALUE_REFUSAL[result.code];
    const words = refusalCopy(result.code, result);
    body = (
      <p data-testid="money-note" className="app-pline" data-refused={result.code}>
        {own ? t(own) : `${words.title}. ${words.body ?? ''}`} {words.reference ?? ''}
      </p>
    );
  } else if (result.status === 'empty' || result.data.rows.length === 0)
    body = (
      <p data-testid="money-note" className="app-pline">
        {t('Change nothing held')}
      </p>
    );
  else body = <ChangeTable data={result.data} hidden={hidden} copy={copy} value={value} />;

  return (
    <div data-testid="money-card">
      <Panel
        title={t('Holdings change')}
        label={t('Holdings change')}
        tools={
          <ChipGroup
            label={t('Change range')}
            chosen={key}
            onChoose={(next) => setKey(next as ChangeRangeKey)}
            options={CHANGE_RANGES.map((range) => ({ id: range.key, label: t(range.label) }))}
          />
        }
      >
        <div className="app-sourcetab">{body}</div>
        <p data-testid="money-note" className="app-pline">
          {t('Holdings change rule')}
        </p>
      </Panel>
    </div>
  );
}

export function ChangeTable({
  data,
  hidden,
  copy,
  value,
}: {
  data: BankHoldingsChange | VenueHoldingsChange;
  hidden: boolean;
  copy: Copy;
  value: (usd: string) => string | null;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  return (
    <table
      data-testid="money-table"
      className="app-table"
      aria-label={t('Holdings change table', { from: stamp(data.from, timeZone), to: stamp(data.to, timeZone) })}
    >
      <thead>
        <tr>
          <th scope="col">{t('Coin')}</th>
          <th scope="col" data-align="end">
            {t('Change then')}
          </th>
          <th scope="col" data-align="end">
            {t('Change now')}
          </th>
          <th scope="col" data-align="end">
            {t('Change amount')}
          </th>
          <th scope="col" data-align="end">
            {t('Change value then')}
          </th>
          <th scope="col" data-align="end">
            {t('Change value now')}
          </th>
        </tr>
      </thead>
      <tbody>
        {data.rows.map((row) => {
          const unknown = row.startAmount === null;
          const none = row.startAmount !== null && (dec(row.startAmount) ?? 0n) === 0n;
          return (
            <tr
              key={row.assetId}
              data-change-asset={row.assetId}
              data-start={row.startAmount ?? undefined}
              data-end={row.endAmount}
              data-change={row.change ?? undefined}
            >
              <th scope="row">{row.assetId}</th>
              <td data-align="end" data-label={t('Change then')}>
                {row.startAmount === null ? (
                  t('Not known')
                ) : none ? (
                  t('No holding yet')
                ) : (
                  <Shown slot="amount" text={`${num.coin(row.startAmount)} ${row.assetId}`} hidden={hidden} />
                )}
              </td>
              <td data-align="end" data-label={t('Change now')}>
                <Shown slot="amount" text={`${num.coin(row.endAmount)} ${row.assetId}`} hidden={hidden} />
              </td>
              <td data-align="end" data-label={t('Change amount')}>
                {row.change === null ? (
                  t('Not known')
                ) : (
                  <Shown slot="amount" text={signedAmount(row.change, row.assetId)} hidden={hidden} />
                )}
              </td>
              <td data-align="end" data-label={t('Change value then')}>
                {unknown ? (
                  t('Not known')
                ) : none ? (
                  '—'
                ) : row.startValueUsd === null ? (
                  t('Not priced')
                ) : (
                  <Shown slot="amount" text={value(row.startValueUsd) ?? '—'} hidden={hidden} />
                )}
              </td>
              <td data-align="end" data-label={t('Change value now')}>
                {row.endValueUsd === null ? t('Not priced') : <Shown slot="amount" text={value(row.endValueUsd) ?? '—'} hidden={hidden} />}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
