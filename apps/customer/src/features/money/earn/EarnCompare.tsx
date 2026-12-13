import { useState } from 'react';
import { Checkbox } from '@intafaced/ui/lit';
import type { z } from 'zod';
import { amount, bps } from '../components';
import type { earnPoolSchema } from '../contracts';
import { earnPoolCopy } from '../earn-pool-copy';
import { COMPARE_MAX, rowDiffers, togglePick } from '../earn-rate-history';
import { BankSection } from '../bank-frame/BankFrame';

export type EarnPool = z.infer<typeof earnPoolSchema>;
type Copy = ReturnType<typeof earnPoolCopy.useCopy>['t'];

export const poolHref = (poolId: string) => `/bank/earn/pool?id=${encodeURIComponent(poolId)}`;

export function poolFactRows(pool: EarnPool, t: Copy): Array<{ key: string; label: string; value: string }> {
  return [
    { key: 'rate', label: t('rowRate'), value: bps(pool.aprBps) },
    { key: 'term', label: t('rowTerm'), value: pool.termDays === null ? t('flexibleTerm') : t('termDays', { days: pool.termDays }) },
    {
      key: 'program',
      label: t('rowProgram'),
      value: pool.unbondingDays === null ? t('programSavings') : t('programStaking'),
    },
    {
      key: 'lock',
      label: t('rowLock'),
      value:
        pool.termDays !== null
          ? t('lockDays', { days: pool.termDays })
          : pool.unbondingDays !== null
            ? t('unbondingLock', { days: pool.unbondingDays })
            : t('noLock'),
    },
    {
      key: 'unbonding',
      label: t('rowUnbonding'),
      value: pool.unbondingDays === null ? t('noUnbonding') : t('unbondingDays', { days: pool.unbondingDays }),
    },
    { key: 'payout', label: t('rowPayout'), value: t('everyDay') },
    { key: 'compounding', label: t('rowCompounding'), value: t('simple') },
    { key: 'minimum', label: t('rowMinimum'), value: amount(pool.minDeposit, pool.assetId) },
    { key: 'capacity', label: t('rowCapacity'), value: pool.capacity === null ? t('capacityNotSet') : amount(pool.capacity, pool.assetId) },
    { key: 'paidIn', label: t('rowPaidIn'), value: pool.rewardAssetId },
    {
      key: 'bands',
      label: t('rowBands'),
      value:
        pool.rateBands === null
          ? t('bandsNotSet')
          : pool.rateBands.map((band) => `${amount(band.from, pool.assetId)}: ${bps(band.rateBps)}`).join(' · '),
    },
    {
      key: 'commission',
      label: t('rowCommission'),
      value: pool.commissionBps === null ? t('commissionNotSet') : bps(pool.commissionBps),
    },
    { key: 'yield', label: t('rowYield'), value: t('reserve') },
  ];
}

export function EarnCompare({ pools }: { pools: EarnPool[] }) {
  const { t } = earnPoolCopy.useCopy();
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = picked.map((id) => pools.find((pool) => pool.id === id)).filter((pool): pool is EarnPool => pool !== undefined);
  const full = chosen.length >= COMPARE_MAX;
  const columns = chosen.map((pool) => poolFactRows(pool, t));
  return (
    <div data-testid="earn-compare">
      <BankSection title={t('compareTitle')} description={t('compareDescription')}>
        <fieldset className="lt-actions">
          <legend className="lt-sr">{t('compareTitle')}</legend>
          {pools.map((pool) => {
            const on = picked.includes(pool.id);
            return (
              <Checkbox
                key={pool.id}
                checked={on}
                disabled={!on && full}
                aria-label={t('comparePick', { name: pool.name })}
                data-pool={pool.id}
                onCheckedChange={() => setPicked((current) => togglePick(current, pool.id))}
              >
                <span lang="und" dir="auto">
                  {pool.name}
                </span>
              </Checkbox>
            );
          })}
        </fieldset>
        {full && (
          <p className="lt-hint" data-testid="earn-compare-full">
            {t('compareMax')}
          </p>
        )}
        {chosen.length < 2 ? (
          <p className="lt-hint" data-testid="earn-compare-few">
            {t('compareFew')}
          </p>
        ) : (
          <div>
            <table className="lt-table" data-testid="earn-compare-table">
              <caption className="lt-hint">{t('compareCaption')}</caption>
              <thead>
                <tr>
                  <td />
                  {chosen.map((pool) => (
                    <th scope="col" key={pool.id} data-pool={pool.id}>
                      <a className="lt-link" href={poolHref(pool.id)} aria-label={t('compareOpen', { name: pool.name })}>
                        <span lang="und" dir="auto">
                          {pool.name}
                        </span>
                      </a>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {columns[0]!.map((row, index) => {
                  const values = columns.map((column) => column[index]!.value);
                  const differs = rowDiffers(values);
                  return (
                    <tr key={row.key} data-row={row.key} data-differs={differs ? 'true' : 'false'}>
                      <th scope="row">
                        {row.label}
                        {differs && <span className="lt-hint"> · {t('differs')}</span>}
                      </th>
                      {values.map((value, column) => (
                        <td key={chosen[column]!.id} data-pool={chosen[column]!.id}>
                          {value}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </BankSection>
    </div>
  );
}
