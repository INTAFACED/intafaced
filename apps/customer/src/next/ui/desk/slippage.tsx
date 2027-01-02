/** The largest slippage somebody allows, for orders and for closes at the market. Opened from the worst price on the ticket and from the desk's settings. */
import { mul, plain } from '../../base/dec';
import type { OwnSlips } from '../../base/slippage';
import { SLIP_FIELDS, slipNote, slipNow, useSlipForm } from '../../base/use-slip-form';
import type { Slippage } from '../../plug';
import { Card } from './card';
import { useFeed, usePlug, useShell, val, NO_LIVE } from './core';
import { Field } from './look/Field';
import './settings.css';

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
        Market orders {slipNow(now.open, now.most.open)} · Market closes {slipNow(now.close, now.most.close)}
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
    form = useSlipForm(now);
  const save = () => {
    const { next } = form;
    if (!next) return;
    set(next);
    popup(null);
    tell(`Max slippage: market orders ${slipNow(next.open, now.most.open)}, market closes ${slipNow(next.close, now.most.close)}.`, true);
  };
  return (
    <form
      className="slippage"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {SLIP_FIELDS.map(([key, label]) => {
        const most = now.most[key],
          { says, wrong } = form.each[key];
        return (
          <div key={key}>
            <Field
              label={label}
              value={form.typed[key]}
              unit="%"
              step="0.01"
              readOnly={most === null}
              startHere={key === 'open'}
              {...(most === null ? {} : { range: ['0.01', mul(most, '100', 'floor')] as const })}
              change={(next) => form.type(key, next)}
            />
            <small className={wrong ? 'warn' : 'muted'} role={wrong ? 'alert' : undefined}>
              {says}
            </small>
          </div>
        );
      })}
      <p>{slipNote(now)}</p>
      <div className="confirmFoot">
        <button type="button" onClick={() => popup(null)}>
          Cancel
        </button>
        <button className="primary" disabled={!form.next}>
          Save
        </button>
      </div>
    </form>
  );
}
