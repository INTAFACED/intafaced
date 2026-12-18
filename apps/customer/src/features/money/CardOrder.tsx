import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Button as KitButton, Checkbox, Radio, Select } from '@intafaced/ui/lit';
import { FlowTemplate, type RoomState } from '@intafaced/ui/lit/templates';
import { Button, Field, Loading } from '../../shared/ui';
import { isVerifyFirst, type ApiResult } from '../../shared/api';
import { VerifyFirstNote } from '../../shared/verify-first';
import { useSession } from '../session';
import { countryOptions } from '../public';
import { useBankRecord } from './components';
import { DepthPanel } from './DepthParts';
import { cardOrderCopy } from './card-order-copy';
import { useHoldings } from './holdings';
import { Refusal } from './CardJourney';
import './bank-depth.css';
import { BANK_CARDS_CATALOGUE, BANK_CARDS_ACCEPT_TERMS, BANK_CARDS_ORDER } from '@intafaced/contracts/bank-cards-procedures';
import { dayDate } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
const DECIMAL = /^\d+(\.\d{1,18})?$/;
const READY: RoomState = { kind: 'ready' };

export function CardOrderRoom() {
  const { t } = cardOrderCopy.useCopy();
  const { timeZone } = usePreferences();
  const { api } = useSession();
  const countries = useMemo(() => countryOptions('en'), []);
  const nameOf = (code: string) => countries.find((c) => c.code === code)?.name ?? code;
  const [country, setCountry] = useState('DE');
  const catalogue = useBankRecord(BANK_CARDS_CATALOGUE, { country });
  const held = useHoldings();
  const assets = held.resource.status === 'ready' ? held.resource.data.assets.map((a) => a.assetId) : [];
  const [chosenAsset, setAsset] = useState<string | null>(null);
  const asset = chosenAsset ?? (held.resource.status === 'ready' ? (assets.includes('USDT') ? 'USDT' : (assets[0] ?? '')) : '');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const [cardType, setCardType] = useState<'virtual' | 'physical'>('virtual');
  const [singleUse, setSingleUse] = useState(false);
  const [limit, setLimit] = useState('');
  const [design, setDesign] = useState<string | null>(null);
  const [speed, setSpeed] = useState<string | null>(null);
  const [address, setAddress] = useState({ name: '', line1: '', line2: '', city: '', postalCode: '', country: '' });
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [result, setResult] = useState<{ id: string; text: string; simulated: boolean } | null>(null);

  const room = (step: ReactNode, state: RoomState = READY, summary?: ReactNode) => (
    <FlowTemplate
      title={t('title')}
      description={t('description')}
      roomAction={
        <a className="lt-link" href="/bank/cards">
          {t('back')}
        </a>
      }
      state={state}
      step={step}
      summary={summary}
    />
  );
  if (catalogue.resource.status === 'loading') return room(<Loading />);
  if (catalogue.resource.status === 'failed' && isVerifyFirst(catalogue.resource.failure))
    return room(<VerifyFirstNote code={catalogue.resource.failure.code} />);
  if (catalogue.resource.status === 'failed') {
    return room(
      <div className="lt-stack">
        <Refusal failure={catalogue.resource.failure} />
        <KitButton tone="secondary" onClick={catalogue.reload}>
          {t('retry')}
        </KitButton>
      </div>,
    );
  }
  const c = catalogue.resource.data;
  const accepted = c.terms.acceptance;
  const product = (type: 'virtual' | 'physical') => c.products.find((p) => p.type === type);
  const chosenDesign = design ?? c.designs[0]?.id ?? null;
  const chosenSpeed = speed ?? c.speeds[0]?.speed ?? null;
  const offeredSpeed = c.speeds.find((s) => s.speed === chosenSpeed)?.speed;
  const deliverTo = address.country || c.deliveryCountries[0] || '';
  const addressOk = !!(address.name.trim() && address.line1.trim() && address.city.trim() && address.postalCode.trim());
  const blocker = !c.eligible
    ? t('needEligible')
    : !accepted
      ? t('needTerms')
      : !asset
        ? t('needAsset')
        : !DECIMAL.test(limit) || /^0+(\.0+)?$/.test(limit)
          ? t('needLimit')
          : cardType === 'physical' && !addressOk
            ? t('needAddress')
            : null;

  async function accept() {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const done = await api.call(BANK_CARDS_ACCEPT_TERMS, { termsVersion: c.terms.version, textHash: c.terms.textHash });
    setBusy(false);
    if (!done.ok) return setFailure(done);
    catalogue.reload();
  }

  async function order(event: FormEvent) {
    event.preventDefault();
    if (busy || blocker) return;
    setBusy(true);
    setFailure(null);
    const physical = cardType === 'physical';
    const input = {
      cardId: requestId,
      country,
      termsVersion: c.terms.version,
      assetId: asset,
      perAuthorizationLimit: limit,
      cardType,
      ...(physical
        ? {
            ...(chosenDesign !== null ? { designId: chosenDesign } : {}),
            ...(offeredSpeed ? { deliverySpeed: offeredSpeed } : {}),
            shippingAddress: {
              name: address.name.trim(),
              line1: address.line1.trim(),
              ...(address.line2.trim() ? { line2: address.line2.trim() } : {}),
              city: address.city.trim(),
              postalCode: address.postalCode.trim(),
              country: deliverTo,
            },
          }
        : singleUse
          ? { usesAllowed: 1 }
          : {}),
    };
    const done = await api.call(BANK_CARDS_ORDER, input);
    setBusy(false);
    if (!done.ok) return setFailure(done);
    const card = done.data;
    const text = physical
      ? t('orderedPhysical', { tail: card.panTail })
      : card.usesAllowed === 1
        ? t('issuedSingle', { tail: card.panTail })
        : t('issuedVirtual', { tail: card.panTail });
    setResult({ id: card.id, text, simulated: card.simulated });
    setRequestId(crypto.randomUUID());
    setLimit('');
    setSingleUse(false);
    catalogue.reload();
  }

  const speedName = (s: string) => (s === 'express' ? t('express') : s === 'signed' ? t('signed') : t('standard'));
  return room(
    <div className="lt-stack">
      <DepthPanel title={t('eligibilityTitle')}>
        <Select
          label={t('countryLabel')}
          value={country}
          onChange={setCountry}
          options={countries.map((o) => ({ value: o.code, label: o.name }))}
        />
        <p data-testid="card-eligibility" data-eligible={c.eligible ? 'yes' : 'no'} data-code={c.reason ?? ''} role="status">
          {c.eligible ? t('eligible', { country: nameOf(c.country) }) : t('notEligible', { country: nameOf(c.country) })}
        </p>
      </DepthPanel>
      <DepthPanel title={t('termsTitle')}>
        <div data-testid="card-terms" className="lt-stack">
          <p className="lt-muted">{t('termsVersion', { version: c.terms.version })}</p>
          <p>{c.terms.text}</p>
          {accepted ? (
            <p role="status">
              {t('accepted', {
                version: accepted.version,
                date: dayDate(accepted.acceptedAt, timeZone),
              })}
            </p>
          ) : (
            <>
              <Checkbox checked={checked} onCheckedChange={setChecked}>
                {t('acceptLabel')}
              </Checkbox>
              <Button disabled={!checked || busy} onClick={() => void accept()}>
                {t('accept')}
              </Button>
            </>
          )}
        </div>
      </DepthPanel>
      <DepthPanel title={t('orderTitle')}>
        <form className="lt-stack" onSubmit={order} noValidate>
          <fieldset>
            {(['virtual', 'physical'] as const).map((type) => (
              <Radio key={type} name="card-type" checked={cardType === type} onSelect={() => setCardType(type)}>
                {t(type)}
              </Radio>
            ))}
          </fieldset>
          <Select label={t('funding')} value={asset} onChange={setAsset} options={assets} />
          <Field
            label={t('limit', { asset })}
            inputMode="decimal"
            value={limit}
            onChange={(event) => setLimit(event.target.value.trim())}
          />
          {cardType === 'virtual' ? (
            <Checkbox checked={singleUse} onCheckedChange={setSingleUse}>
              {t('singleUse')}
            </Checkbox>
          ) : (
            <>
              <div role="radiogroup" aria-label={t('design')}>
                <strong>{t('design')}</strong>
                {c.designs.map((d) => (
                  <Radio key={d.id} name="card-design" checked={chosenDesign === d.id} onSelect={() => setDesign(d.id)}>
                    {d.name}
                  </Radio>
                ))}
              </div>
              <div role="radiogroup" aria-label={t('speed')}>
                <strong>{t('speed')}</strong>
                {c.speeds.map((s) => (
                  <Radio key={s.speed} name="card-speed" checked={chosenSpeed === s.speed} onSelect={() => setSpeed(s.speed)}>
                    {t('speedLine', { speed: speedName(s.speed), days: String(s.days) })}
                  </Radio>
                ))}
              </div>
              <Field label={t('name')} value={address.name} onChange={(event) => setAddress({ ...address, name: event.target.value })} />
              <Field label={t('line1')} value={address.line1} onChange={(event) => setAddress({ ...address, line1: event.target.value })} />
              <Field label={t('line2')} value={address.line2} onChange={(event) => setAddress({ ...address, line2: event.target.value })} />
              <Field label={t('city')} value={address.city} onChange={(event) => setAddress({ ...address, city: event.target.value })} />
              <Field
                label={t('postalCode')}
                value={address.postalCode}
                onChange={(event) => setAddress({ ...address, postalCode: event.target.value })}
              />
              <Select
                label={t('deliveryCountry')}
                value={deliverTo}
                onChange={(country) => setAddress({ ...address, country })}
                options={c.deliveryCountries.map((code) => ({ value: code, label: nameOf(code) }))}
              />
              <p className="lt-muted" data-code="hardware">
                {t('hardware')}
              </p>
            </>
          )}
          <Button type="submit" disabled={busy || blocker !== null}>
            {cardType === 'physical' ? t('orderPhysical') : t('issueVirtual')}
          </Button>
          {blocker && <p className="lt-muted">{blocker}</p>}
          {failure && <Refusal failure={failure} />}
        </form>
        {result && (
          <p role="status" data-testid="card-order-result" data-card-id={result.id}>
            {result.text} {result.simulated ? t('simulation') : null}
          </p>
        )}
      </DepthPanel>
    </div>,
    READY,
    <div className="lt-stack">
      <DepthPanel title={t('programmeTitle')}>
        <p data-testid="card-programme" data-simulated={String(c.programme.simulated)}>
          {c.programme.id === 'none'
            ? t('noIssuer')
            : c.programme.simulated
              ? t('simulation')
              : t('live', { name: c.programme.displayName })}
        </p>
      </DepthPanel>
      <DepthPanel title={t('productsTitle')}>
        <ul data-testid="card-products">
          <li data-testid="card-product-virtual">
            {t('virtualProduct')} · {t('network', { network: c.network })}
          </li>
          <li data-testid="card-product-physical">
            {t('physicalProduct')} · {t('network', { network: c.network })}
          </li>
        </ul>
        <p className="lt-muted">{t('feeNotSet')}</p>
      </DepthPanel>
      <DepthPanel title={t('limitsTitle')}>
        <ul data-testid="card-count-limit">
          <li>{t('virtualLimit', { held: String(product('virtual')?.held ?? 0), limit: String(product('virtual')?.limit ?? 0) })}</li>
          <li>{t('physicalLimit', { held: String(product('physical')?.held ?? 0), limit: String(product('physical')?.limit ?? 0) })}</li>
        </ul>
      </DepthPanel>
    </div>,
  );
}
