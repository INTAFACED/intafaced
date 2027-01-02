/** The worst price of an order at the market, and how far from the best one that is. A press on it opens the person's own largest slippage, the desk's setting. */
import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { slipSaid } from '../../base/slippage.ts';
import { SLIP_FIELDS, slipNote, useSlipForm } from '../../base/use-slip-form.ts';
import type { Market, Plug, Preview, Slippage } from '../../plug.ts';
import { priced } from '../columns/figure.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { NO_LIVE } from '../desk/core.tsx';
import { Fact, useTyped } from './forms.tsx';
import { tick } from './touch.ts';

type Set = NonNullable<Plug['slippage']>['set'];
export function WorstPrice({ v, m }: { v: Preview; m: Market }): JSX.Element {
  const { slippage } = usePlug(),
    now = useKnown<Slippage | null>(slippage ?? NO_LIVE),
    [asks, ask] = useState(false),
    far = slipSaid(v);
  return (
    <>
      <Fact name="Worst price">
        {priced(m, v.worst!)}
        {far && slippage && now ? (
          <button
            type="button"
            className="f-cut p-slip"
            aria-expanded={asks}
            aria-label={`Max slippage ${far}. Change it`}
            onClick={() => {
              tick(4);
              ask(!asks);
            }}
          >
            {far}
          </button>
        ) : far ? (
          ` · ${far}`
        ) : null}
      </Fact>
      {asks && slippage && now ? <Limits now={now} set={slippage.set} shut={() => ask(false)} /> : null}
    </>
  );
}
function Limits({ now, set, shut }: { now: Slippage; set: Set; shut(): void }): JSX.Element {
  const form = useSlipForm(now),
    card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => card.current?.scrollIntoView?.({ block: 'nearest' }), []);
  return (
    <div className="p-slips" ref={card} role="group" aria-label="Max slippage">
      {SLIP_FIELDS.map(([key, label]) => (
        <Limit
          key={key}
          label={label}
          value={form.typed[key]}
          off={now.most[key] === null}
          type={(to) => form.type(key, to)}
          {...form.each[key]}
        />
      ))}
      <p>{slipNote(now)}</p>
      <div>
        <button type="button" className="press" onClick={shut}>
          Cancel
        </button>
        <button
          type="button"
          className="press"
          disabled={!form.next}
          onClick={() => {
            tick(6);
            set(form.next!);
            shut();
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}
function Limit(at: { label: string; value: string; off: boolean; says: string; wrong: boolean; type(to: string): void }): JSX.Element {
  const n = useTyped(at.value, at.type);
  return (
    <label>
      <span>
        {at.label}
        <small className={at.wrong ? 'warn' : undefined} role={at.wrong ? 'alert' : undefined}>
          {at.says}
        </small>
      </span>
      <input
        aria-label={at.label}
        value={n.value}
        disabled={at.off}
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        onFocus={(e) => e.currentTarget.select()}
        onChange={n.onChange}
        onBlur={n.left}
      />
      %
    </label>
  );
}
