import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { isTicketAmount, type DeskMarketKind, type MarketTicketDefaults } from '@intafaced/contracts/desk-settings-preferences';
import { canonicalDecimal } from '../../venue-api';
import { OverlaySelect } from './overlay-parts';
import { ticketDefaultsCopy } from './ticket-defaults-copy';
import {
  EVERY_MARKET,
  SHARE_SIZE_KEYS,
  ownTicketDefaults,
  withTicketDefaults,
  type TicketSizeKeys,
  type useTicketDefaults,
} from './ticket-defaults';

type Unit = TicketSizeKeys['unit'];
type Size = NonNullable<MarketTicketDefaults['size']>;

const INHERIT = 'inherit';
const NO_SIZE = 'none';
const DOLLAR_KEYS = ['100', '250', '500', '1000', '5000'];
const NO_AMOUNTS = ['', '', '', '', ''];
const PLACES = 18;
const UNITS = { quote: 'Unit quote', share: 'Unit share', base: 'Unit base' } as const satisfies Record<Unit, string>;
const isUnit = (one: string): one is Unit => Object.hasOwn(UNITS, one);
const amountOf = (unit: Unit, text: string): string | null => {
  const amount = text.trim() === '' ? '' : canonicalDecimal(text);
  return isTicketAmount(unit, amount) ? amount : null;
};
const sizeOf = (unit: Unit, amount: string) => ({ unit, amount }) as Size;

export function TicketDefaultRows({
  kind,
  name,
  shown,
  tickets,
  write,
  undone,
}: {
  kind: DeskMarketKind;
  name: string;
  shown: string | null;
  tickets: ReturnType<typeof useTicketDefaults>;
  write: (update: Parameters<ReturnType<typeof useTicketDefaults>['change']>[0]) => Promise<void>;
  undone: number;
}) {
  const { t } = ticketDefaultsCopy.useCopy();
  const [on, setOn] = useState(EVERY_MARKET);
  const { record } = tickets;
  if (record.status === 'loading') return <p role="status">{t('Loading')}</p>;
  if (record.status === 'failed')
    return (
      <div role="alert" data-testid={`perps-settings-ticket-failed-${kind}`}>
        <p className="lo-disclosure">{t('Read failed')}</p>
        <Button size="sm" onClick={record.reload}>
          {t('Retry')}
        </Button>
      </div>
    );
  const value = record.value ?? {};
  const every = on === EVERY_MARKET;
  const own = ownTicketDefaults(value, kind, on);
  const save = (patch: MarketTicketDefaults) => void write((held) => withTicketDefaults(held, kind, { on, ...patch }));
  const markets = [...new Set([...(shown ? [shown] : []), ...Object.keys(value[kind]?.markets ?? {}).sort()])];
  const units = (['share', 'quote', 'base'] as const)
    .filter((unit) => !every || unit !== 'base')
    .map((unit) => ({ value: unit, label: t(UNITS[unit]) }));
  const inherited = every ? [] : [{ value: INHERIT, label: t('Same as every') }];
  const label = (word: string) => `${word}, ${name}`;
  return (
    <div className="lo-ticket-defaults" data-testid={`perps-settings-ticket-${kind}`}>
      <div className="lo-order-row">
        <div className="lo-order-label">{t('Set for')}</div>
        <OverlaySelect
          label={label(t('Set for'))}
          value={on}
          options={[{ value: EVERY_MARKET, label: t('Every market') }, ...markets.map((one) => ({ value: one, label: one }))]}
          testId={`perps-settings-ticket-market-${kind}`}
          onChange={setOn}
        />
      </div>
      <div className="lo-order-row">
        <div className="lo-order-label">{t('Order type')}</div>
        <OverlaySelect
          label={label(t('Order type'))}
          value={own.type ?? (every ? NO_SIZE : INHERIT)}
          options={[
            ...(every ? [{ value: NO_SIZE, label: t('No default') }] : inherited),
            { value: 'limit', label: t('Type limit') },
            { value: 'market', label: t('Type market') },
          ]}
          testId={`perps-settings-ticket-type-${kind}`}
          onChange={(next) => save({ type: next === 'limit' || next === 'market' ? next : undefined })}
        />
      </div>
      <SizeRows
        key={`size:${on}:${undone}`}
        label={label}
        size={own.size}
        units={[...inherited, { value: NO_SIZE, label: t('No default') }, ...units]}
        none={every ? undefined : null}
        testId={`perps-settings-ticket-size-${kind}`}
        save={(size) => save({ size })}
      />
      <KeyRows
        key={`keys:${on}:${undone}`}
        label={label}
        keys={own.keys ?? (every ? SHARE_SIZE_KEYS : null)}
        units={[...inherited, ...units]}
        testId={`perps-settings-ticket-keys-${kind}`}
        save={(keys) => save({ keys })}
      />
    </div>
  );
}

interface RowsShared {
  label: (word: string) => string;
  units: readonly { value: string; label: string }[];
  testId: string;
}

function SizeRows({
  label,
  size,
  units,
  none,
  testId,
  save,
}: RowsShared & { size: MarketTicketDefaults['size']; none: null | undefined; save: (size: MarketTicketDefaults['size']) => void }) {
  const { t } = ticketDefaultsCopy.useCopy();
  const [unit, setUnit] = useState<Unit | null>(size?.unit ?? null);
  const [text, setText] = useState(size?.amount ?? '');
  const [left, setLeft] = useState(false);
  const nothing = size === null || none === undefined ? NO_SIZE : INHERIT;
  const bad = unit !== null && left && text !== '' && amountOf(unit, text) === null;
  const saidId = `${testId}-said`;
  const keep = () => {
    setLeft(true);
    const amount = unit === null ? null : amountOf(unit, text);
    if (unit !== null && amount !== null && !(size?.unit === unit && size.amount === amount)) save(sizeOf(unit, amount));
  };
  return (
    <>
      <div className="lo-order-row">
        <div className="lo-order-label">{t('Default size')}</div>
        <OverlaySelect
          label={label(t('Default size'))}
          value={unit ?? nothing}
          options={units}
          testId={testId}
          onChange={(next) => {
            const picked = isUnit(next) ? next : null;
            setUnit(picked);
            setText(picked !== null && size?.unit === picked ? size.amount : '');
            setLeft(false);
            if (picked === null) save(next === NO_SIZE ? none : undefined);
          }}
        />
      </div>
      {unit === null ? null : (
        <div className="lo-order-row">
          <div className="lo-order-label">{`${t('Amount')} (${t(UNITS[unit])})`}</div>
          <DecimalInput
            className="lo-order-amount"
            aria-label={label(`${t('Amount')} (${t(UNITS[unit])})`)}
            aria-describedby={saidId}
            aria-invalid={bad || undefined}
            data-testid={`${testId}-amount`}
            value={text}
            precision={PLACES}
            onValueChange={(next) => {
              setText(next);
              setLeft(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') keep();
            }}
            onBlur={keep}
          />
          <p className="lo-disclosure lo-ticket-said" id={saidId} role="status">
            {bad ? t(unit === 'share' ? 'Bad share' : 'Bad amount') : text === '' ? t('Amount needed') : null}
          </p>
        </div>
      )}
    </>
  );
}

function KeyRows({
  label,
  keys,
  units,
  testId,
  save,
}: RowsShared & { keys: TicketSizeKeys | null; save: (keys: MarketTicketDefaults['keys']) => void }) {
  const { t } = ticketDefaultsCopy.useCopy();
  const [unit, setUnit] = useState<Unit | null>(keys?.unit ?? null);
  const [texts, setTexts] = useState<readonly string[]>(keys?.amounts ?? NO_AMOUNTS);
  const [left, setLeft] = useState(false);
  const amounts = unit === null ? [] : texts.map((text) => amountOf(unit, text));
  const whole = amounts.length > 0 && amounts.every((one) => one !== null);
  const twice = new Set(amounts.filter((one) => one !== null)).size < amounts.filter((one) => one !== null).length;
  const blank = texts.some((text) => text === '');
  const said = twice
    ? t('Keys twice')
    : blank
      ? t('Keys needed')
      : left && !whole
        ? t(unit === 'share' ? 'Bad share' : 'Bad amount')
        : null;
  const saidId = `${testId}-said`;
  const store = (as: Unit, next: readonly (string | null)[]) => save({ unit: as, amounts: next } as TicketSizeKeys);
  const keep = () => {
    setLeft(true);
    const changed = keys?.unit !== unit || amounts.some((one, i) => one !== keys.amounts[i]);
    if (unit !== null && whole && !twice && changed) store(unit, amounts);
  };
  return (
    <>
      <div className="lo-order-row">
        <div className="lo-order-label">{t('Size keys')}</div>
        <OverlaySelect
          label={label(t('Size keys'))}
          value={unit ?? INHERIT}
          options={units}
          testId={testId}
          onChange={(next) => {
            const picked = isUnit(next) ? next : null;
            if (picked === unit) return;
            const kept = picked !== null && keys?.unit === picked ? keys.amounts : null;
            const start = kept ?? (picked === 'share' ? SHARE_SIZE_KEYS.amounts : picked === 'quote' ? DOLLAR_KEYS : NO_AMOUNTS);
            setUnit(picked);
            setTexts(start);
            setLeft(false);
            if (picked === null) save(undefined);
            else if (kept === null && picked !== 'base') store(picked, start);
          }}
        />
      </div>
      {unit === null ? null : (
        <div className="lo-ticket-keys" role="group" aria-label={label(`${t('Size keys')} (${t(UNITS[unit])})`)}>
          {texts.map((text, at) => (
            <DecimalInput
              key={at}
              className="lo-order-amount"
              aria-label={t('Size key', { number: String(at + 1) })}
              aria-describedby={saidId}
              aria-invalid={(left && text !== '' && amounts[at] === null) || undefined}
              data-testid={`${testId}-${at + 1}`}
              value={text}
              precision={PLACES}
              onValueChange={(next) => {
                setTexts((now) => now.map((one, i) => (i === at ? next : one)));
                setLeft(false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') keep();
              }}
              onBlur={keep}
            />
          ))}
          <p className="lo-disclosure lo-ticket-said" id={saidId} role="status">
            {said}
          </p>
        </div>
      )}
    </>
  );
}
