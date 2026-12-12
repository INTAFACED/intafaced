import type { ReactNode } from 'react';
import { Fail, Key, Note, grouped, type Trend } from '@intafaced/ui/app';
import { numberFormatter } from '@intafaced/i18n/display';
import { DIRECTION_GLYPH, direction, type Decimal } from '../../../data';
import { dec, fmtAmount, fmtPct, str } from './deps';

const UNKNOWN = '—';
const HIDDEN_MASK = '••••';
const HIDDEN_NAME = 'Hidden'; // literal-text-ok: a fixed accessible name the app's tests read, not a sentence

type StateAction = { label: string; onClick?: () => void; href?: string };

export type AppStateProps =
  | { kind: 'empty'; title: ReactNode; body?: ReactNode; action?: StateAction }
  | { kind: 'error'; title: string; onRetry: () => void; retryLabel: string }
  | { kind: 'refused'; title: string; body: ReactNode; code?: string; action?: StateAction };

function ActionKey({ action }: { action: StateAction }) {
  return action.href ? (
    <Key variant="grey" href={action.href}>
      {action.label}
    </Key>
  ) : (
    <Key variant="grey" onClick={action.onClick}>
      {action.label}
    </Key>
  );
}

export function AppState(props: AppStateProps) {
  if (props.kind === 'empty')
    return (
      <div data-slot="state-block" data-kind="empty">
        <Note name={props.title} sub={props.body} keys={props.action ? <ActionKey action={props.action} /> : undefined} />
      </div>
    );
  if (props.kind === 'error')
    return (
      <div data-slot="state-block" data-kind="error" data-refusal="unreachable">
        <Fail
          name={props.title}
          action={
            <Key variant="grey" onClick={props.onRetry}>
              {props.retryLabel}
            </Key>
          }
        />
      </div>
    );
  return (
    <div data-slot="state-block" data-kind="refused" data-refusal="refused">
      <Note
        name={props.title}
        sub={
          <>
            {props.body}
            {props.code ? (
              <>
                {' '}
                <span className="app-t3">{props.code}</span>
              </>
            ) : null}
          </>
        }
        keys={props.action ? <ActionKey action={props.action} /> : undefined}
      />
    </div>
  );
}

function spoken(value: string, decimals: number, prefix: string): string {
  const format = numberFormatter({ minimumFractionDigits: decimals, maximumFractionDigits: decimals }, 'en-US');
  return `${prefix}${format.format(value as Intl.StringNumericLiteral)}`;
}

export function AppHeroFigure({
  value,
  decimals,
  prefix,
  unit,
  hidden,
}: {
  value: string | null;
  decimals: number;
  prefix: string;
  unit?: string;
  hidden: boolean;
}) {
  const parts = value === null ? null : grouped(value, decimals);
  return (
    <span data-slot="hero-number" data-hidden={hidden || undefined} className="app-hero__figure" dir="ltr" data-ltr="">
      {hidden ? (
        <span aria-label={HIDDEN_NAME}>
          {unit ? null : prefix}
          {HIDDEN_MASK}
        </span>
      ) : value === null || parts === null ? (
        <span>{UNKNOWN}</span>
      ) : (
        <span role="img" aria-label={spoken(value, decimals, prefix)}>
          <span aria-hidden="true">
            {unit ? null : prefix}
            {parts.whole}
            {parts.cents ? <span className="app-hero__cents">{parts.cents}</span> : null}
          </span>
        </span>
      )}
      {unit ? <span className="app-hero__cur"> {unit}</span> : null}
    </span>
  );
}

export function HomePanel({
  id,
  title,
  count,
  action,
  testId,
  children,
}: {
  id: string;
  title: ReactNode;
  count?: ReactNode;
  action?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section className="app-panel" data-testid={testId} aria-labelledby={id}>
      <div className="app-panel__head">
        <h2 className="app-head" id={id}>
          {title}
          {count !== undefined ? <span className="app-panel__count">{count}</span> : null}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Shown({
  value,
  hidden,
  slot = 'money',
  testId,
}: {
  value: string | null | undefined;
  hidden: boolean;
  slot?: 'money' | 'amount';
  testId?: string;
}) {
  return (
    <span
      data-slot={slot}
      data-testid={testId}
      data-hidden={hidden || undefined}
      aria-label={hidden ? HIDDEN_NAME : undefined}
      dir="ltr"
      data-ltr=""
    >
      {hidden ? HIDDEN_MASK : (value ?? UNKNOWN)}
    </span>
  );
}

const unsigned = (value: Decimal) => value.trim().replace(/^-/, '');

export function plainUsd(value: Decimal | null | undefined, signed = false): string | null {
  if (value == null || dec(value) === null) return null;
  const sign = direction(value);
  const text = fmtAmount(unsigned(value), { places: 2, fixed: true });
  return `${sign === 'down' ? '−' : signed && sign === 'up' ? '+' : ''}${text}`;
}

export function moveText(pct: Decimal | null | undefined, usd?: Decimal | null): string | null {
  const way = direction(usd ?? pct);
  if (way === null) return null;
  const share = pct != null && dec(pct) !== null ? fmtPct(unsigned(pct), { signed: false }) : null;
  const amount = usd != null ? plainUsd(unsigned(usd)) : null;
  const figures = amount === null ? share : share === null ? amount : `${amount} (${share})`;
  return `${DIRECTION_GLYPH[way]} ${figures}`.trim();
}

export const trendOf = (value: Decimal | null | undefined): Trend => {
  const way = direction(value);
  return way === 'up' ? 'gain' : way === 'down' ? 'loss' : 'flat';
};

export function sumOf(values: readonly Decimal[]): Decimal | null {
  const read = values.map((value) => dec(value));
  return read.some((value) => value === null) ? null : str(read.reduce<bigint>((sum, value) => sum + (value ?? 0n), 0n));
}
