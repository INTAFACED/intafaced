import { useMemo, useState, type ReactNode } from 'react';
import { Button, Checkbox, Field, Radio } from '@intafaced/ui/lit';
import { DecimalInput, Dialog } from '@intafaced/ui/lit/templates';
import { KeyValue, StepButtons, useSteps } from './kit';
import type { Listing } from '../../trade-api';
import { dec } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import { useBalances } from '../desk/data';
import type { CopyDesk, LeaderRow, RoomApi } from './api';
import { bpsText, deskState } from './desk';
import { roomCopy } from './copy';
import type { WriteGuard } from './guard';
import { InfoNote, RefusalNote } from './parts';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';

export type SizingChoice = 'smart_sync' | 'fixed_amount' | 'multiplier';

export function sizingWord(mode: string, t: (key: 'Smart sync' | 'Fixed amount' | 'Multiplier') => string): string {
  return mode === 'smart_sync' ? t('Smart sync') : mode === 'multiplier' ? t('Multiplier') : t('Fixed amount');
}

export function SizingChoices({ value, onChange, name }: { value: SizingChoice; onChange: (next: SizingChoice) => void; name: string }) {
  const { t } = roomCopy.useCopy();
  const options: { mode: SizingChoice; label: string }[] = [
    { mode: 'smart_sync', label: t('Smart sync') },
    { mode: 'fixed_amount', label: t('Fixed amount') },
    { mode: 'multiplier', label: t('Multiplier') },
  ];
  return (
    <fieldset className="cb-fieldset">
      <legend className="cb-label">{t('How each copy is sized')}</legend>
      <div role="radiogroup" aria-label={t('How each copy is sized')}>
        {options.map((o) => (
          <Radio key={o.mode} className="cb-check" name={name} checked={value === o.mode} onSelect={() => onChange(o.mode)}>
            {o.label}
          </Radio>
        ))}
      </div>
    </fieldset>
  );
}

export function instantOf(local: string): string | null {
  if (!local) return null;
  const when = new Date(local);
  return Number.isNaN(when.getTime()) ? null : when.toISOString();
}

type T = ReturnType<typeof roomCopy.useCopy>['t'];

export function followProblems(
  t: T,
  f: { listed: LeaderRow | null; leader: string; region: string; picked: string[]; perOrder: string; aggregate: string; expiry: string },
  quote: string | null,
) {
  return {
    leader: f.listed || f.leader.trim() ? '' : t('Enter the leader’s ID'),
    region: /^[A-Za-z]{2}$/.test(f.region.trim()) ? '' : t('Enter your country as two letters, for example ID'),
    markets: f.picked.length ? '' : t('Choose at least one market'),
    perOrder: (dec(f.perOrder) ?? 0n) > 0n ? '' : t('Enter an amount above zero'),
    aggregate:
      (dec(f.aggregate) ?? 0n) > 0n && (dec(f.aggregate) ?? 0n) >= (dec(f.perOrder) ?? 0n)
        ? ''
        : t('The total can’t be below the amount per order'),
    expiry: instantOf(f.expiry) && new Date(f.expiry).getTime() > Date.now() ? '' : t('Choose a time in the future'),
    mixedQuote: f.picked.length > 0 && quote === null ? t('Choose markets that settle in the same asset') : '',
  };
}

export function FollowFrame({
  step,
  desk,
  busy,
  onClose,
  onBack,
  onNext,
  finish,
  children,
}: {
  step: number;
  desk: CopyDesk | null;
  busy: boolean;
  onClose: () => void;
  onBack: () => void;
  onNext: () => void;
  finish: ReactNode;
  children: ReactNode;
}) {
  const { t } = roomCopy.useCopy();
  const state = deskState(desk);
  return (
    <Dialog title={t('Follow a leader')} closeLabel={t('Close')} onClose={onClose}>
      <p className="lt-hint">{t('Step {step} of 4. You set every limit. A leader’s order is only a suggestion.', { step })}</p>

      {state && !state.open ? (
        <InfoNote tone="warn">
          {t('Copy trading is closed right now, so the final step will be refused. Nothing is followed and no money moves.')}
        </InfoNote>
      ) : null}
      {children}
      <StepButtons step={step} last={4} busy={busy} onBack={onBack} onNext={onNext} finish={finish} />
    </Dialog>
  );
}

export function CostBox({ fee, share }: { fee: string; share: string }) {
  const { t } = roomCopy.useCopy();
  return (
    <section aria-label={t('What it costs')} className="cb-cost">
      <h3>{t('What it costs')}</h3>
      <KeyValue
        items={[
          { label: t('Fee on each copied order'), value: fee },
          { label: t('Leader’s share'), value: share },
          { label: t('Extra charge on your profit'), value: t('None. Leaders are never paid from your profit') },
        ]}
      />
    </section>
  );
}

export function LeaderStep({
  listed,
  leader,
  onLeader,
  region,
  onRegion,
  problems,
}: {
  listed: LeaderRow | null;
  leader: string;
  onLeader: (leader: string) => void;
  region: string;
  onRegion: (region: string) => void;
  problems: { leader: string; region: string };
}) {
  const { t } = roomCopy.useCopy();
  return (
    <div className="lt-stack">
      {listed ? (
        <KeyValue items={[{ label: t('Leader'), value: listed.displayName }]} />
      ) : (
        <Field
          label={t('Leader’s code')}
          hint={t('The code the leader gave you')}
          error={problems.leader}
          required
          value={leader}
          onChange={(e) => onLeader(e.target.value)}
          maxLength={120}
          autoComplete="off"
        />
      )}
      <Field
        label={t('Your country')}
        hint={t('Two letters. Copy trading is only offered in some countries.')}
        error={problems.region}
        required
        value={region}
        onChange={(e) => onRegion(e.target.value.toUpperCase())}
        maxLength={2}
        autoComplete="country"
      />
    </div>
  );
}

export function MarketsStep({
  symbols,
  picked,
  onPicked,
  error,
  refused,
}: {
  symbols: string[];
  picked: string[];
  onPicked: (update: (picked: string[]) => string[]) => void;
  error: string;
  refused?: ReactNode;
}) {
  const { t } = roomCopy.useCopy();
  return (
    <div className="lt-stack">
      <fieldset className="cb-fieldset">
        <legend className="cb-label">{t('Markets you allow')}</legend>
        {refused ??
          (symbols.length === 0 ? (
            <InfoNote>{t('No markets are open for copying right now.')}</InfoNote>
          ) : (
            <ul className="cb-checklist">
              {symbols.map((symbol) => (
                <li key={symbol}>
                  <Checkbox
                    checked={picked.includes(symbol)}
                    onCheckedChange={(checked) => onPicked((p) => (checked ? [...p, symbol] : p.filter((s) => s !== symbol)))}
                  >
                    {symbol}
                  </Checkbox>
                </li>
              ))}
            </ul>
          ))}
        {error ? (
          <p className="cb-error" role="alert">
            {error}
          </p>
        ) : null}
      </fieldset>
      <InfoNote>{t('Only the leader’s trades in these markets can be copied. Nothing else.')}</InfoNote>
    </div>
  );
}

export function FollowWizard({
  open,
  onOpenChange,
  api,
  guard,
  desk,
  markets,
  initialLeader,
  listed = null,
  onFollowed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: RoomApi;
  guard: WriteGuard;
  desk: CopyDesk | null;
  markets: Listing[];
  initialLeader: string;
  listed?: LeaderRow | null;
  onFollowed: () => void;
}) {
  const { timeZone } = usePreferences();
  const { t } = roomCopy.useCopy();
  const { step, show, back, next, restart } = useSteps();
  const [leader, setLeader] = useState(initialLeader);
  const [region, setRegion] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [perOrder, setPerOrder] = useState('');
  const [aggregate, setAggregate] = useState('');
  const [maxLoss, setMaxLoss] = useState('');
  const [sizing, setSizing] = useState<SizingChoice>('fixed_amount');
  const useFixed = sizing === 'fixed_amount';
  const [fixed, setFixed] = useState('');
  const [expiry, setExpiry] = useState('');
  const [requestKey, setRequestKey] = useState('');
  const balances = useBalances();
  const [openedFor, setOpenedFor] = useState<{ open: boolean; initialLeader: string } | null>(null);
  if (!openedFor || openedFor.open !== open || openedFor.initialLeader !== initialLeader) {
    setOpenedFor({ open, initialLeader });
    if (open) {
      setLeader(initialLeader);
      setRequestKey(`copy-start:${Date.now().toString(36)}`);
    }
  }

  const quote = useMemo(() => {
    const assets = new Set(markets.filter((m) => picked.includes(m.symbol)).map((m) => m.quote));
    return assets.size === 1 ? [...assets][0]! : null;
  }, [markets, picked]);

  const free = quote && balances.status === 'ready' ? (dec(balances.data[quote]?.free ?? '0') ?? 0n) : null;
  const problems = {
    ...followProblems(t, { listed, leader, region, picked, perOrder, aggregate, expiry }, quote),
    maxLoss: !maxLoss || (dec(maxLoss) ?? 0n) > 0n ? '' : t('Enter an amount above zero, or leave it empty'),
    fixed: !useFixed
      ? ''
      : (dec(fixed) ?? 0n) <= 0n
        ? t('Enter an amount above zero')
        : (dec(fixed) ?? 0n) > (dec(perOrder) ?? 0n)
          ? t('The most per order is {cap} {asset}', { cap: displayAmount(perOrder || '0'), asset: quote ?? '' })
          : '',
    reserve: free !== null && (dec(aggregate) ?? 0n) > free ? t('That is more than your free {asset}', { asset: quote ?? '' }) : '',
    sizing: sizing === 'multiplier' ? t('Multiplier sizing is not offered: the platform has not decided it.') : '',
    belowMin:
      desk?.minInvestment && (dec(aggregate) ?? 0n) > 0n && (dec(aggregate) ?? 0n) < (dec(desk.minInvestment) ?? 0n)
        ? t('The minimum investment is {min} {asset}', { min: displayAmount(desk.minInvestment), asset: quote ?? '' })
        : '',
  };
  const valid = [
    !problems.leader && !problems.region,
    !problems.markets && !problems.mixedQuote,
    !problems.perOrder &&
      !problems.aggregate &&
      !problems.belowMin &&
      !problems.sizing &&
      !problems.maxLoss &&
      !problems.fixed &&
      !problems.reserve &&
      !problems.expiry,
  ];

  const reset = () => {
    restart();
    guard.setFailure(null);
  };
  const confirm = () => {
    const expiresAt = instantOf(expiry);
    if (!expiresAt || guard.busy || guard.locked) return;
    void guard.run(
      { kind: 'copy', id: `follow:${listed ? listed.leaderRef : leader.trim()}:${Date.now()}`, symbol: picked.join(',') },
      async () => {
        const followed = await api.follow({
          ...(listed ? { leaderRef: listed.leaderRef } : { leaderId: leader.trim() }),
          region: region.trim().toUpperCase(),
          permittedMarkets: picked,
          maxNotionalPerOrder: perOrder,
          maxAggregateExposure: aggregate,
          ...(maxLoss ? { maxLoss } : {}),
          ...(useFixed ? { fixedOrderSize: fixed } : {}),
          sizingMode: sizing === 'smart_sync' ? 'smart_sync' : 'fixed_amount',
          expiresAt,
          clientRequestId: requestKey,
        });
        if (!followed.ok) return followed;
        return api.grantCopying(followed.data.followId);
      },
      () => {
        onFollowed();
        onOpenChange(false);
        reset();
      },
    );
  };

  const asset = quote ?? '';
  const share = bpsText(desk?.leaderShareBps ?? null);
  return open ? (
    <FollowFrame
      step={step}
      desk={desk}
      busy={guard.busy}
      onClose={() => {
        onOpenChange(false);
        reset();
      }}
      onBack={back}
      onNext={() => next(valid)}
      finish={
        <Button tone="primary" onClick={confirm} busy={guard.busy} disabled={guard.locked || !guard.signedIn}>
          {t('Start copying')}
        </Button>
      }
    >
      {step === 1 ? (
        <LeaderStep
          listed={listed}
          leader={leader}
          onLeader={setLeader}
          region={region}
          onRegion={setRegion}
          problems={{ leader: show(problems.leader), region: show(problems.region) }}
        />
      ) : null}

      {step === 2 ? (
        <MarketsStep
          symbols={markets.map((m) => m.symbol)}
          picked={picked}
          onPicked={setPicked}
          error={show(problems.markets || problems.mixedQuote)}
        />
      ) : null}

      {step === 3 ? (
        <div className="lt-stack">
          <DecimalInput
            label={t('Most per order ({asset})', { asset })}
            error={show(problems.perOrder)}
            required
            value={perOrder}
            onValueChange={setPerOrder}
            precision={8}
            unit={asset}
          />
          <DecimalInput
            label={t('Most in total ({asset})', { asset })}
            hint={t('All copied orders together can never go past this.')}
            error={show(problems.aggregate)}
            required
            value={aggregate}
            onValueChange={setAggregate}
            precision={8}
            unit={asset}
          />
          <InfoNote>
            {desk?.minInvestment
              ? t('Minimum investment: {min} {asset}', { min: displayAmount(desk.minInvestment), asset })
              : t('The platform hasn’t set a minimum investment, so no copy can start.')}
          </InfoNote>
          {show(problems.belowMin) ? (
            <p className="cb-error" role="alert">
              {problems.belowMin}
            </p>
          ) : null}
          <KeyValue
            items={[
              {
                label: t('Free {asset} now', { asset }),
                value: balances.status === 'ready' ? `${displayAmount(balances.data[asset]?.free ?? '0')} ${asset}` : t('Balance unread'),
              },
              { label: t('Reserved for this copy'), value: aggregate ? `${displayAmount(aggregate)} ${asset}` : t('Not set') },
            ]}
          />
          {show(problems.reserve) ? (
            <p className="cb-error" role="alert">
              {problems.reserve}
            </p>
          ) : null}
          <SizingChoices value={sizing} onChange={setSizing} name="copy-sizing" />
          {sizing === 'multiplier' ? (
            <p className="cb-error" role="alert">
              {problems.sizing}
            </p>
          ) : null}
          {sizing === 'smart_sync' ? (
            <InfoNote>
              {t(
                'Smart sync copies each of the leader’s orders scaled by your most in total over the leader’s balance when you start, never past your limits.',
              )}
            </InfoNote>
          ) : null}
          {useFixed ? (
            <DecimalInput
              label={t('Fixed amount per copied order ({asset})', { asset })}
              hint={t('Each copied order uses this much, never more than the most per order.')}
              error={show(problems.fixed)}
              required
              value={fixed}
              onValueChange={setFixed}
              precision={8}
              unit={asset}
            />
          ) : null}
          <DecimalInput
            label={t('Stop at a loss of ({asset})', { asset })}
            hint={t('Optional. Copying stops when losses reach this.')}
            error={show(problems.maxLoss)}
            value={maxLoss}
            onValueChange={setMaxLoss}
            precision={8}
            unit={asset}
          />
          <Field
            label={t('Permission ends')}
            hint={t('After this time no new trades are copied.')}
            error={show(problems.expiry)}
            required
            type="datetime-local"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          />
          <InfoNote>{t('The leader can never raise these limits.')}</InfoNote>
        </div>
      ) : null}

      {step === 4 ? (
        <div className="lt-stack">
          {guard.failure ? <RefusalNote failure={guard.failure} /> : null}
          <KeyValue
            items={[
              listed ? { label: t('Leader'), value: listed.displayName } : { label: t('Leader'), value: leader.trim(), mono: true },
              { label: t('Country'), value: region.trim().toUpperCase() },
              { label: t('Markets'), value: picked.join(', ') },
              { label: t('Most per order'), value: `${displayAmount(perOrder)} ${asset}` },
              { label: t('Most in total'), value: `${displayAmount(aggregate)} ${asset}` },
              { label: t('Reserved for this copy'), value: `${displayAmount(aggregate)} ${asset}` },
              { label: t('How each copy is sized'), value: sizingWord(sizing, t) },
              {
                label: t('Fixed amount per copied order'),
                value: useFixed ? `${displayAmount(fixed)} ${asset}` : t('Not set'),
              },
              { label: t('Stop at a loss of'), value: maxLoss ? `${displayAmount(maxLoss)} ${asset}` : t('Not set') },
              { label: t('Permission ends'), value: stamp(expiry, timeZone) },
            ]}
          />
          <CostBox
            fee={t('The same trading fee as trading alone')}
            share={share ? t('{share} of that fee, paid by the platform from the fee', { share }) : t('Not approved')}
          />
          <InfoNote>
            {t(
              'Start copying also turns on automatic copying: each new trade the leader makes is placed for you, as you, within these limits, until you turn it off or the permission ends.',
            )}
          </InfoNote>
          <InfoNote>{t('If you stop, new copies stop at once. Positions already open stay yours until you close them.')}</InfoNote>
        </div>
      ) : null}
    </FollowFrame>
  ) : null;
}
