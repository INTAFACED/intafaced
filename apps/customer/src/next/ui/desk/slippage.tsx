/** The largest slippage somebody allows, for orders and for closes at the market. Opened from the worst price on the ticket and from the desk's settings. */
import { useState } from 'react';
import { mul, plain } from '../../base/dec';
import { percent } from '../../base/offer';
import { slipTyped, type OwnSlips } from '../../base/slippage';
import type { Dec, Slippage } from '../../plug';
import { Card } from './card';
import { useFeed, usePlug, useShell, val, NO_LIVE } from './core';
import { Field } from './look/Field';
import './settings.css';

const inPercent = (share: Dec | null): string => (share === null ? '' : mul(share, '100', 'floor'));
const said = (own: Dec | null, most: Dec | null): string => ((own ?? most) ? percent((own ?? most)!) : 'Unknown');

/** In the desk's settings: how it stands. */
export function SlippageSetting() {
  const p = usePlug(),
    { popup } = useShell(),
    now = val(useFeed<Slippage | null>(p.slippage ?? NO_LIVE));
  if (!p.slippage || !now) return null;
  return (
    <div className="facts ticketPreferences">
      <div className="spread">
        <button type="button" className="minor" onClick={() => popup('slippage')}>
          Max slippage
        </button>
      </div>
      <small>
        Market orders {said(now.open, now.most.open)} · Market closes {said(now.close, now.most.close)}
      </small>
    </div>
  );
}

export function SlippageCard() {
  const p = usePlug(),
    now = val(useFeed<Slippage | null>(p.slippage ?? NO_LIVE));
  return <Card title="Max slippage">{now && p.slippage && <Limits now={now} set={p.slippage.set} />}</Card>;
}
function Limits({ now, set }: { now: Slippage; set(next: OwnSlips): void }) {
  const { popup, tell } = useShell(),
    [typed, type] = useState({ open: inPercent(now.open ?? now.most.open), close: inPercent(now.close ?? now.most.close) });
  const read = (key: keyof OwnSlips) => (now.most[key] === null ? { slip: now[key] } : slipTyped(typed[key], now.most[key]!)),
    each = { open: read('open'), close: read('close') },
    wrong = 'no' in each.open || 'no' in each.close;
  const save = () => {
    if ('no' in each.open || 'no' in each.close) return;
    set({ open: each.open.slip, close: each.close.slip });
    popup(null);
    tell(
      `Max slippage: market orders ${said(each.open.slip, now.most.open)}, market closes ${said(each.close.slip, now.most.close)}.`,
      true,
    );
  };
  const field = (key: keyof OwnSlips, label: string) => {
    const most = now.most[key],
      one = each[key];
    return (
      <div>
        <Field
          label={label}
          value={typed[key]}
          unit="%"
          step="0.01"
          readOnly={most === null}
          startHere={key === 'open'}
          {...(most === null ? {} : { range: ['0.01', mul(most, '100', 'floor')] as const })}
          change={(next) => type({ ...typed, [key]: next })}
        />
        <small className={'no' in one ? 'warn' : 'muted'} role={'no' in one ? 'alert' : undefined}>
          {'no' in one ? one.no : most === null ? 'Limit unknown right now' : `Limit ${percent(most)}`}
        </small>
      </div>
    );
  };
  return (
    <form
      className="slippage"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {field('open', 'Market orders')}
      {field('close', 'Market closes')}
      <p>
        A tighter limit can leave part of an order or a close unfilled. Stop losses keep their own
        {now.most.close && ', ' + percent(now.most.close)}.
      </p>
      <div className="confirmFoot">
        <button type="button" onClick={() => popup(null)}>
          Cancel
        </button>
        <button className="primary" disabled={wrong}>
          Save
        </button>
      </div>
    </form>
  );
}
