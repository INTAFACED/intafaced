import { useEffect, useId, useRef, type ReactNode } from 'react';
import { amountText, scaled, typeKey, type PadKey } from '../amount.js';
import { ChipGroup } from './chip-group.js';
import { Icon, type IconName } from './icon.js';
import { Key } from './key.js';
import { Row, Rows } from './row.js';
import { Tag } from './status-word.js';

export function Sheet({
  title,
  onClose,
  tabs,
  children,
  foot,
  test = true,
}: {
  title: string;
  onClose: () => void;
  tabs?: ReactNode;
  children: ReactNode;
  foot?: ReactNode;
  test?: boolean;
}) {
  const head = useId();
  useEscapeCloses(onClose);
  return (
    <>
      <div className="app-veil" data-layer="sheet" aria-hidden="true" onClick={onClose} />
      <section className="app-sheet" role="dialog" aria-modal="true" aria-labelledby={head}>
        <div className="app-sheet__grab" aria-hidden="true" />
        <div className="app-sheet__head">
          <h2 className="app-head" id={head}>
            {title}
          </h2>
          {test && <Tag test>TEST</Tag>}
          <button type="button" className="app-iconkey" aria-label="Close" onClick={onClose}>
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

export type Place = { name: string; sub: string; icon: IconName; available?: string };
export type Line = { label: string; value: ReactNode };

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
                value={p.available === undefined ? undefined : `${amountText(p.available, decimals)} ${currency}`}
                note={p.available === undefined ? p.sub : 'available'}
                size="one"
              />
            </li>
          ))}
        </Rows>
      </div>
      <Lines lines={lines} />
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

export type MoveKind<Id extends string> = { id: Id; label: string };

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
  extra?: ReactNode;
}) {
  const amount = typed.endsWith('.') ? typed.slice(0, -1) : typed;
  const units = scaled(amount, decimals);
  const canGo = units > 0n && (from.available === undefined || units <= scaled(from.available, decimals));
  return (
    <Sheet
      title="Move money"
      onClose={onClose}
      tabs={
        <div className="app-seg" role="tablist" aria-label="Kind of move">
          {kinds.map((k) => (
            <button key={k.id} type="button" role="tab" aria-selected={k.id === kind} onClick={() => onKind(k.id)}>
              {k.label}
            </button>
          ))}
        </div>
      }
      foot={
        canGo ? (
          <Key variant="lime" wide="money-last-step" onClick={onGo}>
            {goLabel}
          </Key>
        ) : undefined
      }
    >
      <div className="app-entry">
        <div className="app-entry__amount app-num" aria-label="Amount" aria-live="polite">
          <span data-typed="">{typed}</span>
          <span className="app-entry__cur">{currency}</span>
        </div>
        {from.available !== undefined && (
          <span className="app-entry__note">
            {amountText(from.available, decimals)} {currency} available
          </span>
        )}
      </div>
      {quick && quick.length > 0 && (
        <ChipGroup
          quick
          label="Quick amounts"
          options={quick.map((q) => ({ id: q, label: q }))}
          chosen={null}
          onChoose={(q) => onType(q)}
        />
      )}
      <RouteBox from={from} to={to} lines={lines} currency={currency} decimals={decimals} onFrom={onFrom} onTo={onTo} />
      {extra}
      <div className="app-pad" role="group" aria-label="Keypad">
        {PAD.map((k) => (
          <button key={k} type="button" aria-label={k === 'back' ? 'Delete' : k} onClick={() => onType(typeKey(typed, k, decimals))}>
            {k === 'back' ? '⌫' : k}
          </button>
        ))}
      </div>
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
}: {
  title: string;
  status: ReactNode;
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
          <Icon name="check" />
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
