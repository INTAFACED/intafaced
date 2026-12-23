import { useState } from 'react';
import { ChipGroup, Pane, PaneEmpty, PaneRow, PaneStack, Stats, TextField, TextKey } from '@intafaced/ui/app';
import { dates, num } from '../../../data';
import { isPositive } from '../../../data/decimal';
import { usePreferences } from '../../../shared/preferences';
import type { HeldAsset } from '../holdings';
import { spacePlan } from './space-plan';
import { spacesDeskCopy } from './spaces-desk-copy';

const ASSET = 'USDC';
const EXAMPLE = '1200';
const MONTHS = ['3', '6', '12', '24'] as const;
const CAN = ['Target', 'Lock', 'Save', 'RoundUp', 'Bills', 'Sorter', 'Shared'] as const;
const TOLD_BESIDE: readonly string[] = ['Sorter', 'Shared'];
const digitsOnly = (typed: string) => typed.replace(',', '.').replace(/[^\d.]/g, '');

export function SpacePlan({ held, listed }: { held: readonly HeldAsset[]; listed: boolean }) {
  const { t } = spacesDeskCopy.useCopy();
  const { hideBalances } = usePreferences();
  const [target, setTarget] = useState(EXAMPLE);
  const [saved, setSaved] = useState('');
  const [months, setMonths] = useState<(typeof MONTHS)[number]>('12');
  const [today] = useState(() => new Date());
  const plan = spacePlan({ target, saved, months: Number(months) });
  const have = held.find((one) => one.assetId === ASSET)?.available;
  const monthOf = (index: number) => dates.monthHeading(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1 + index, 15)));
  return (
    <>
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1.2fr)">
        <PaneStack>
          <Pane title={t('planTitle')} sub={t('planSub')} testId="space-plan">
            <div className="money-plan">
              <TextField
                label={t('planTarget', { asset: ASSET })}
                inputMode="decimal"
                autoComplete="off"
                value={target}
                onChange={(event) => setTarget(digitsOnly(event.target.value))}
              />
              <TextField
                label={t('planSaved', { asset: ASSET })}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                value={saved}
                onChange={(event) => setSaved(digitsOnly(event.target.value))}
              />
              <div className="money-plan__months">
                <span aria-hidden="true">{t('planMonths')}</span>
                <ChipGroup
                  label={t('planMonths')}
                  chosen={months}
                  onChoose={setMonths}
                  options={MONTHS.map((id) => ({ id, label: num.count(Number(id)) }))}
                />
              </div>
            </div>
            {have && isPositive(have) && !hideBalances ? (
              <TextKey onPress={() => setSaved(have)}>{t('planUse', { amount: num.exact(have), asset: ASSET })}</TextKey>
            ) : null}
            {plan ? (
              <Stats
                label={t('planTitle')}
                items={[
                  { key: 'left', label: t('planLeft'), value: num.cents(plan.left) },
                  { key: 'month', label: t('planMonth'), value: num.cents(plan.month) },
                  { key: 'week', label: t('planWeek'), value: num.cents(plan.week) },
                ]}
              />
            ) : null}
          </Pane>
          {plan ? (
            <Pane flush title={t('paceTitle')} testId="space-plan-paces">
              <table className="money-desk__table" aria-label={t('paceTitle')}>
                <thead>
                  <tr>
                    <th scope="col">{t('planMonth')}</th>
                    <th scope="col">{t('planMonths')}</th>
                    <th scope="col">{t('paceBy')}</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.paces.map((pace) => (
                    <tr key={pace.month} aria-current={pace.chosen || undefined}>
                      <th scope="row">{num.cents(pace.month)}</th>
                      <td>{num.count(pace.months)}</td>
                      <td>{monthOf(pace.months - 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Pane>
          ) : null}
        </PaneStack>
        <Pane flush title={t('planByMonth')} count={ASSET} testId="space-plan-months">
          {plan ? (
            <table className="money-desk__table" aria-label={t('planByMonth')}>
              <thead>
                <tr>
                  <th scope="col">{t('planColMonth')}</th>
                  <th scope="col">{t('planColAdd')}</th>
                  <th scope="col">{t('planColTotal')}</th>
                  <th scope="col">{t('planColShare')}</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((row, index) => (
                  <tr key={monthOf(index)}>
                    <th scope="row">{monthOf(index)}</th>
                    <td>{num.cents(row.add)}</td>
                    <td className="money-desk__value">{num.cents(row.total)}</td>
                    <td>{num.share(row.share)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <PaneEmpty>{t('planBad')}</PaneEmpty>
          )}
        </Pane>
      </PaneRow>
      <Pane title={t('canTitle')} testId="space-can">
        <dl className="money-can">
          {CAN.filter((key) => !listed || !TOLD_BESIDE.includes(key)).map((key) => (
            <div key={key}>
              <dt>{t(`can${key}` as const)}</dt>
              <dd>{t(`can${key}Body` as const)}</dd>
            </div>
          ))}
        </dl>
      </Pane>
    </>
  );
}
