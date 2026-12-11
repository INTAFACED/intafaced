import { useId, type ReactNode } from 'react';
import { amountText, scaled, typeKey, type PadKey } from '../amount.js';
import { ChipGroup } from './chip-group.js';
import { Icon, type IconName } from './icon.js';
import { Key } from './key.js';
import { Row, Rows } from './row.js';
import { Tag } from './status-word.js';

/** A sheet over the screen: from the foot on a phone, centred on a laptop. Its key is the lime one. */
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
  return (
    <>
      <div className="app-veil" aria-hidden="true" onClick={onClose} />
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

export type Place = { name: string; sub: string; icon: IconName; available?: string };
export type Line = { label: string; value: ReactNode };

const PAD: readonly PadKey[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];

/** A route box: From and To, then the lines of the move, each 40 high. */
export function RouteBox({
  from,
  to,
  lines,
  currency,
  decimals,
}: {
  from: Place;
  to: Place;
  lines: readonly Line[];
  currency: string;
  decimals: number;
}) {
  return (
    <div className="app-box">
      <div className="app-route">
        <Rows label="Route">
          {[['From', from] as const, ['To', to] as const].map(([k, p]) => (
            <li key={k}>
              <Row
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

/**
 * Move money: one sheet, four kinds of move as a segmented control, the amount typed at 56 on a keypad, the route
 * and its lines, and the one full-width lime key that names the move and amount. A move of 0, or more than is there,
 * shows no key. Pressing it hands the move to `onGo`; this part moves no money.
 */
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
      <RouteBox from={from} to={to} lines={lines} currency={currency} decimals={decimals} />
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

/**
 * Every move ends on a receipt: what happened, its status and time, lines at 40, and one key back: grey and
 * full width, since nothing is left to press.
 */
export function Receipt({
  title,
  status,
  lines,
  backLabel,
  onBack,
  onClose,
}: {
  title: string;
  status: ReactNode;
  lines: readonly Line[];
  backLabel: string;
  onBack: () => void;
  onClose: () => void;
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
        {status}
      </div>
      <div className="app-box">
        <Lines lines={lines} />
      </div>
    </Sheet>
  );
}
