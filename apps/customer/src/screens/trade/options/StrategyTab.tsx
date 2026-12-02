import { useState } from 'react';
import { Button, Segmented } from '@intafaced/ui/lit';
import { DecimalInput, KeyValue, Table, type Column } from '@intafaced/ui/lit/templates';
import { dec, fmtAmount } from '../rooms/ui';
import type { ListedMarket } from '../rooms/api';
import { useRoomApi } from '../rooms/read';
import { roomWords, type Words } from '../rooms/refusals';
import { optionsCopy } from './copy';
import { PayoffChart } from './PayoffChart';
import { analyse, buildPreset, legIssues, PRESET_IDS, UNLIMITED, type Leg, type LegField, type PayoffRow, type PresetId } from './model';
import { kvRows, PickField } from './shared';

type GreeksView =
  { kind: 'ok'; delta: string; gamma: string; vega: string; theta: string; npv: string } | { kind: 'refused'; words: Words };

const blankLeg = (from: ListedMarket | null): Leg => ({
  side: 'buy',
  right: from?.optionType ?? 'call',
  strike: from?.strike ?? '',
  qty: '1',
  premium: '',
});

const places = 6;

export function StrategyTab({
  selected,
  onGreeksLinked,
}: {
  selected: ListedMarket | null;
  onGreeksLinked: (linked: boolean | null) => void;
}) {
  const { t } = optionsCopy.useCopy();
  const api = useRoomApi();
  const [legs, setLegs] = useState<Leg[]>([]);
  const [multiplier, setMultiplier] = useState('1');
  const [preset, setPreset] = useState<PresetId>('straddle');
  const [centre, setCentre] = useState(selected?.strike ?? '');
  const [step, setStep] = useState('');
  const [presetError, setPresetError] = useState(false);
  const [inputs, setInputs] = useState({ spot: '', vol: '', tte: '', rate: '0', yld: '0' });
  const [greeks, setGreeks] = useState<Array<GreeksView> | null>(null);
  const [asking, setAsking] = useState(false);

  const change = (next: Leg[]) => {
    setLegs(next);
    setGreeks(null);
  };
  const patch = (i: number, part: Partial<Leg>) => change(legs.map((leg, at) => (at === i ? { ...leg, ...part } : leg)));
  const analysis = analyse(legs, multiplier);

  function applyPreset() {
    const built = buildPreset(preset, centre, step);
    setPresetError(built === null);
    if (built) change(built);
  }

  const inputsReady =
    dec(inputs.spot) !== null &&
    dec(inputs.spot)! > 0n &&
    dec(inputs.vol) !== null &&
    dec(inputs.vol)! > 0n &&
    dec(inputs.tte) !== null &&
    dec(inputs.tte)! > 0n &&
    dec(inputs.rate) !== null &&
    dec(inputs.yld) !== null;

  async function askGreeks() {
    setAsking(true);
    const answers = await Promise.all(
      legs.map((leg) =>
        api.greeks({
          right: leg.right,
          spot: inputs.spot,
          strike: leg.strike,
          volatility: inputs.vol,
          timeToExpiry: inputs.tte,
          riskFreeRate: inputs.rate,
          dividendYield: inputs.yld,
        }),
      ),
    );
    const views = answers.map((answer): GreeksView => {
      if (!answer.ok) return { kind: 'refused', words: roomWords({ reason: answer.reason, message: answer.message, code: answer.code }) };
      if (!answer.data.ok) return { kind: 'refused', words: roomWords({ code: answer.data.code, message: answer.data.message }) };
      const { delta, gamma, vega, theta, npv } = answer.data;
      return { kind: 'ok', delta, gamma, vega, theta, npv };
    });
    setGreeks(views);
    onGreeksLinked(
      views.some((v) => v.kind === 'ok')
        ? true
        : views.some((v) => v.kind === 'refused' && v.words.code?.includes('unlinked'))
          ? false
          : null,
    );
    setAsking(false);
  }

  const fieldError = (leg: Leg, field: LegField): string | undefined => {
    const issue = legIssues(leg)[field];
    if (issue !== 'invalid') return undefined;
    return field === 'premium' ? t('Price cannot be negative') : t('Must be above zero');
  };

  const payoffColumns: Column<PayoffRow>[] = [
    {
      key: 'spot',
      label: t('Price at expiry'),
      align: 'end',
      cell: (r) => fmtAmount(r.spot, { places }),
    },
    {
      key: 'pnl',
      label: t('Result'),
      align: 'end',
      cell: (r) => {
        const v = dec(r.pnl)!;
        return (
          <span
            className={v > 0n ? 'text-up-text' : v < 0n ? 'text-down-text' : undefined}
          >{`${v > 0n ? '+' : ''}${fmtAmount(r.pnl, { places })}`}</span>
        );
      },
    },
    { key: 'word', label: t('Outcome'), cell: (r) => (dec(r.pnl)! > 0n ? t('Profit') : dec(r.pnl)! < 0n ? t('Loss') : t('Break-even')) },
  ];

  const money = (value: string) => fmtAmount(value, { places });

  return (
    <div className="lt-stack">
      <p className="lt-hint">{t('Strategy intro')}</p>

      <section aria-label={t('Presets')} className="lt-field-row">
        <PickField<PresetId>
          label={t('Preset')}
          size="sm"
          value={preset}
          options={PRESET_IDS.map((id) => ({ value: id, label: t(`Preset ${id}`) }))}
          onChange={setPreset}
        />
        <DecimalInput label={t('Centre strike')} precision={8} value={centre} onValueChange={setCentre} className="w-32" />
        <DecimalInput
          label={t('Strike step')}
          error={presetError ? t('Preset needs numbers') : undefined}
          precision={8}
          value={step}
          onValueChange={setStep}
          className="w-32"
        />
        <Button size="sm" onClick={applyPreset}>
          {t('Fill legs')}
        </Button>
        <Button tone="quiet" size="sm" onClick={() => change([...legs, blankLeg(selected)])}>
          {t('Add leg')}
        </Button>
        <Button tone="quiet" size="sm" disabled={legs.length === 0} onClick={() => change([])}>
          {t('Clear')}
        </Button>
      </section>

      {legs.length === 0 ? <p className="lt-hint">{t('No legs')}</p> : null}
      <ul className="lt-list">
        {legs.map((leg, i) => {
          const g = greeks?.[i];
          return (
            <li key={i} className="flex flex-col gap-2 rounded-sm border border-line bg-panel p-3">
              <div className="flex flex-wrap items-start gap-3">
                <Segmented<Leg['side']>
                  label={t('Leg side', { n: String(i + 1) })}
                  value={leg.side}
                  onChange={(v) => patch(i, { side: v })}
                  options={[
                    { value: 'buy', label: t('Buy') },
                    { value: 'sell', label: t('Sell') },
                  ]}
                />
                <Segmented<Leg['right']>
                  label={t('Leg type', { n: String(i + 1) })}
                  value={leg.right}
                  onChange={(v) => patch(i, { right: v })}
                  options={[
                    { value: 'call', label: t('Call') },
                    { value: 'put', label: t('Put') },
                  ]}
                />
                <DecimalInput
                  label={t('Strike')}
                  error={fieldError(leg, 'strike')}
                  precision={8}
                  value={leg.strike}
                  onValueChange={(v) => patch(i, { strike: v })}
                  className="w-28"
                />
                <DecimalInput
                  label={t('Quantity')}
                  error={fieldError(leg, 'qty')}
                  precision={8}
                  value={leg.qty}
                  onValueChange={(v) => patch(i, { qty: v })}
                  className="w-24"
                />
                <DecimalInput
                  label={t('Your price')}
                  hint={t('Entered by you')}
                  error={fieldError(leg, 'premium')}
                  precision={8}
                  value={leg.premium}
                  onValueChange={(v) => patch(i, { premium: v })}
                  className="w-28"
                />
                <Button
                  tone="quiet"
                  size="sm"
                  aria-label={t('Remove leg', { n: String(i + 1) })}
                  onClick={() => change(legs.filter((_, at) => at !== i))}
                >
                  {t('Remove')}
                </Button>
              </div>
              {g ? (
                <p className="lt-hint" aria-live="polite">
                  {g.kind === 'ok'
                    ? `${t('Delta')} ${fmtAmount(g.delta, { places })} · ${t('Gamma')} ${fmtAmount(g.gamma, { places })} · ${t('Vega')} ${fmtAmount(g.vega, { places })} · ${t('Theta')} ${fmtAmount(g.theta, { places })} · ${t('Value')} ${fmtAmount(g.npv, { places })}`
                    : `${t('Delta')} —  ${t('Gamma')} —  ${t('Vega')} —  ${t('Theta')} —  · ${g.words.title}. ${g.words.body}`}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>

      {legs.length > 0 && analysis === null ? <p className="m-0 text-sm text-warn">{t('Finish the legs')}</p> : null}

      {analysis ? (
        <section aria-label={t('Result at expiry')} className="lt-stack">
          <p className="lt-hint">{t('Not a quote')}</p>
          <KeyValue
            rows={kvRows([
              {
                label: t('Net price'),
                value:
                  analysis.netPremium.kind === 'flat'
                    ? t('Even')
                    : `${analysis.netPremium.kind === 'debit' ? t('You pay') : t('You receive')} ${money(analysis.netPremium.amount)}`,
              },
              { label: t('Best result'), value: analysis.maxProfit === UNLIMITED ? t('Unlimited') : money(analysis.maxProfit) },
              { label: t('Worst result'), value: analysis.maxLoss === UNLIMITED ? t('Unlimited') : money(analysis.maxLoss) },
              { label: t('Break-even'), value: analysis.breakEvens.length ? analysis.breakEvens.map(money).join(', ') : t('None') },
            ])}
          />
          <PayoffChart
            rows={analysis.rows}
            label={t('Payoff chart label')}
            lowLabel={t('Price {value}', { value: money(analysis.rows[0]!.spot) })}
            highLabel={t('Price {value}', { value: money(analysis.rows[analysis.rows.length - 1]!.spot) })}
          />
          <Table caption={t('Result at expiry')} dense scroll columns={payoffColumns} rows={analysis.rows} rowKey={(r) => r.spot} />
          <p className="lt-hint">{t('Margin blocker')}</p>
        </section>
      ) : null}

      <section aria-label={t('Greeks')} className="lt-stack">
        <h3 className="m-0 text-md font-medium text-fg">{t('Greeks')}</h3>
        <p className="lt-hint">{t('Greeks intro')}</p>
        <div className="lt-field-row">
          <DecimalInput
            label={t('Contract size')}
            hint={t('Contract size hint')}
            precision={8}
            value={multiplier}
            onValueChange={setMultiplier}
            className="w-24"
          />
          <DecimalInput
            label={t('Spot price')}
            precision={8}
            value={inputs.spot}
            onValueChange={(v) => setInputs({ ...inputs, spot: v })}
            className="w-28"
          />
          <DecimalInput
            label={t('Volatility')}
            hint={t('Volatility hint')}
            precision={8}
            value={inputs.vol}
            onValueChange={(v) => setInputs({ ...inputs, vol: v })}
            className="w-24"
          />
          <DecimalInput
            label={t('Years to expiry')}
            precision={8}
            value={inputs.tte}
            onValueChange={(v) => setInputs({ ...inputs, tte: v })}
            className="w-24"
          />
          <DecimalInput
            label={t('Interest rate')}
            precision={8}
            value={inputs.rate}
            onValueChange={(v) => setInputs({ ...inputs, rate: v })}
            className="w-24"
          />
          <DecimalInput
            label={t('Dividend yield')}
            precision={8}
            value={inputs.yld}
            onValueChange={(v) => setInputs({ ...inputs, yld: v })}
            className="w-24"
          />
          <Button
            size="sm"
            className="mt-[22px]"
            busy={asking}
            disabled={analysis === null || !inputsReady}
            onClick={() => void askGreeks()}
          >
            {t('Get Greeks')}
          </Button>
        </div>
        {analysis === null ? (
          <p className="lt-hint">{t('Greeks need legs')}</p>
        ) : !inputsReady ? (
          <p className="lt-hint">{t('Greeks need inputs')}</p>
        ) : null}
      </section>
    </div>
  );
}
