import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { OnlyOn } from '../../product.js';
import { amountText, scaled, typeKey, type PadKey } from '../amount.js';
import { ChipGroup } from './chip-group.js';
import { Seg } from './controls.js';
import { Icon, type IconName } from './icon.js';
import { Key } from './key.js';
import { Row, Rows } from './row.js';

let sheetsOpen = 0;

function useSheetMarkOnRoot() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    sheetsOpen += 1;
    root.dataset.appSheet = 'open';
    return () => {
      sheetsOpen -= 1;
      if (sheetsOpen === 0) delete root.dataset.appSheet;
    };
  }, []);
}

export const SheetGrab = () => (
  <OnlyOn on="phone">
    <div className="app-sheet__grab" aria-hidden="true" />
  </OnlyOn>
);

export function Sheet({
  title,
  onClose,
  tabs,
  children,
  foot,
  test = true,
  wide = false,
  testId,
  closeLabel = 'Close',
}: {
  title: string;
  onClose: () => void;
  tabs?: ReactNode;
  children: ReactNode;
  foot?: ReactNode;
  test?: boolean;
  wide?: boolean;
  testId?: string;
  closeLabel?: string;
}) {
  const head = useId();
  useSheetMarkOnRoot();
  useEscapeCloses(onClose);
  return (
    <>
      <div className="app-veil" data-layer="sheet" aria-hidden="true" onClick={onClose} />
      <section
        className={wide ? 'app-sheet app-sheet--wide' : 'app-sheet'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={head}
        data-testid={testId}
        data-test-mode={test ? 'true' : undefined}
      >
        <SheetGrab />
        <div className="app-sheet__head">
          <h2 className="app-head" id={head}>
            {title}
          </h2>
          <button type="button" className="app-iconkey" aria-label={closeLabel} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        {tabs}
        <div className="app-sheet__body">{children}</div>
        {foot !== undefined && <div className="app-sheet__foot">{foot}</div>}
      </section>
    </>
  );
}

const openSheetsOldestFirst: { current: () => void }[] = [];

function useEscapeCloses(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const mine = close;
    openSheetsOldestFirst.push(mine);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || openSheetsOldestFirst.at(-1) !== mine) return;
      event.preventDefault();
      mine.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      openSheetsOldestFirst.splice(openSheetsOldestFirst.indexOf(mine), 1);
    };
  }, []);
}

export type Place = { name: string; sub: string; icon: IconName; available?: string; masked?: boolean };
export type Line = { label: string; value: ReactNode };

const shown = (p: Place, d: number) => (p.available === undefined ? undefined : p.masked ? '••••' : amountText(p.available, d));

const PAD: readonly PadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];

export function RouteBox({
  from,
  to,
  lines,
  currency,
  decimals,
  onFrom,
  onTo,
}: {
  from: Place;
  to: Place;
  lines: readonly Line[];
  currency: string;
  decimals: number;
  onFrom?: () => void;
  onTo?: () => void;
}) {
  return (
    <div className="app-box">
      <div className="app-route">
        <Rows label="Route">
          {[['From', from, onFrom] as const, ['To', to, onTo] as const].map(([k, p, pick]) => (
            <li key={k}>
              <Row
                onPress={pick}
                chevron={pick !== undefined}
                lead={<Icon name={p.icon} small />}
                name={p.name}
                sub={k}
                value={shown(p, decimals)}
                note={p.available === undefined ? p.sub : currency}
              />
            </li>
          ))}
        </Rows>
      </div>
      {lines.length > 0 && <Lines lines={lines} />}
    </div>
  );
}

export function Lines({ lines }: { lines: readonly Line[] }) {
  return (
    <dl className="app-lines">
      {lines.map((l) => (
        <div key={l.label}>
          <dt>{l.label}</dt>
          <dd>{l.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function useTypedKeys(press: (key: PadKey) => void) {
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    const typedKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
      const pressed = event.key === 'Backspace' ? 'back' : event.key === ',' ? '.' : event.key;
      const key = PAD.find((k) => k === pressed);
      if (key === undefined) return;
      event.preventDefault();
      latest.current(key);
    };
    window.addEventListener('keydown', typedKey);
    return () => window.removeEventListener('keydown', typedKey);
  }, []);
}

export type MoveKind<Id extends string> = { id: Id; label: string };

export function moveCanGo(typed: string, from: Place, decimals = 2): boolean {
  const amount = typed.endsWith('.') ? typed.slice(0, -1) : typed;
  const units = scaled(amount, decimals);
  const over = from.available !== undefined && units > scaled(from.available, decimals);
  return units > 0n && !over;
}

export function MoveMoneyForm({
  typed,
  onType,
  quick,
  from,
  to,
  lines,
  currency,
  decimals = 2,
  onFrom,
  onTo,
  note,
  extra,
}: {
  typed: string;
  onType: (next: string) => void;
  quick?: readonly string[];
  from: Place;
  to: Place;
  lines: readonly Line[];
  currency: string;
  decimals?: number;
  onFrom?: () => void;
  onTo?: () => void;
  note?: (available: string, over: boolean) => string;
  extra?: ReactNode;
}) {
  const amount = typed.endsWith('.') ? typed.slice(0, -1) : typed;
  const units = scaled(amount, decimals);
  const over = from.available !== undefined && units > scaled(from.available, decimals);
  useTypedKeys((key) => onType(typeKey(typed, key, decimals)));
  return (
    <>
      <div className="app-entry" data-over={over || undefined}>
        <div className="app-entry__amount app-num" aria-label="Amount" aria-live="polite">
          <span data-typed="">{typed}</span>
          <OnlyOn on="desktop">
            <span className="app-entry__caret" aria-hidden="true" />
          </OnlyOn>
          <span className="app-entry__cur">{currency}</span>
        </div>
        {from.available !== undefined && (
          <span className="app-entry__note">
            {note ? note(shown(from, decimals) ?? '', over) : `${shown(from, decimals)} ${currency} available`}
          </span>
        )}
        {quick && quick.length > 0 && (
          <ChipGroup
            quick
            label="Quick amounts"
            options={quick.map((q) => ({ id: q, label: q }))}
            chosen={null}
            onChoose={(q) => onType(q)}
          />
        )}
      </div>
      <RouteBox from={from} to={to} lines={lines} currency={currency} decimals={decimals} onFrom={onFrom} onTo={onTo} />
      {extra}
      <OnlyOn on="phone">
        <div className="app-pad" role="group" aria-label="Keypad">
          {PAD.map((k) => (
            <button key={k} type="button" aria-label={k === 'back' ? 'Delete' : k} onClick={() => onType(typeKey(typed, k, decimals))}>
              {k === 'back' ? '⌫' : k}
            </button>
          ))}
        </div>
      </OnlyOn>
    </>
  );
}

export function MoveMoney<Id extends string>({
  kinds,
  kind,
  onKind,
  typed,
  onType,
  quick,
  from,
  to,
  lines,
  currency,
  decimals = 2,
  goLabel,
  onGo,
  onClose,
  onFrom,
  onTo,
  note,
  extra,
}: {
  kinds: readonly MoveKind<Id>[];
  kind: Id;
  onKind: (id: Id) => void;
  typed: string;
  onType: (next: string) => void;
  quick?: readonly string[];
  from: Place;
  to: Place;
  lines: readonly Line[];
  currency: string;
  decimals?: number;
  goLabel: string;
  onGo: () => void;
  onClose: () => void;
  onFrom?: () => void;
  onTo?: () => void;
  note?: (available: string, over: boolean) => string;
  extra?: ReactNode;
}) {
  const canGo = moveCanGo(typed, from, decimals);
  return (
    <Sheet
      title="Move money"
      onClose={onClose}
      tabs={<Seg options={kinds} chosen={kind} onChoose={onKind} label="Kind of move" />}
      foot={
        canGo ? (
          <Key variant="lime" wide="money-last-step" onClick={onGo}>
            {goLabel}
          </Key>
        ) : undefined
      }
    >
      <MoveMoneyForm
        typed={typed}
        onType={onType}
        quick={quick}
        from={from}
        to={to}
        lines={lines}
        currency={currency}
        decimals={decimals}
        onFrom={onFrom}
        onTo={onTo}
        note={note}
        extra={extra}
      />
    </Sheet>
  );
}

export function Receipt({
  title,
  status,
  lines,
  backLabel,
  onBack,
  onClose,
  hero,
  after,
  mark = 'check',
}: {
  title: string;
  status: ReactNode;
  /** The check says it is done, so anything still under way or failed names another. */
  mark?: IconName;
  lines: readonly Line[];
  backLabel: string;
  onBack: () => void;
  onClose: () => void;
  hero?: ReactNode;
  after?: ReactNode;
}) {
  return (
    <Sheet
      title="Receipt"
      onClose={onClose}
      foot={
        <Key variant="grey" wide="receipt-back" onClick={onBack}>
          {backLabel}
        </Key>
      }
    >
      <div className="app-receipt">
        <span className="app-receipt__mark" aria-hidden="true">
          <Icon name={mark} />
        </span>
        <h3 className="app-title">{title}</h3>
        {hero}
        {status}
      </div>
      <div className="app-box">
        <Lines lines={lines} />
      </div>
      {after}
    </Sheet>
  );
}
