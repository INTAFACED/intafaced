import { useRef, useState, type KeyboardEvent } from 'react';
import { Coin, Icon, Key, Row, Rows } from '@intafaced/ui/app';
import { num } from '../../data/figures';
import { usePreferences } from '../../shared/preferences';
import { navigate } from '../../app/location';
import { actionsFor, exists, keyOf, nameOf, openOf, thingId, thingOf, type Thing } from './actions';
import { coinName, useWorld } from './store';
import { pin, useMine } from './mine';
import { doAction, openPageMenu } from './ui';
import { GlanceBody } from './Box';
import { TRIAL } from './trial';

function MoreInTrial({ thing, label }: { thing: string; label?: string }) {
  useWorld();
  const t = thingOf(thing);
  if (!t || !exists(t)) return null;
  return (
    <Key
      variant="quiet"
      data-bx="more"
      aria-haspopup="menu"
      aria-label={`What you can do with ${label ?? nameOf(t)}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        openPageMenu(t, r.right - 280, r.bottom + 4);
      }}
    >
      ⋯
    </Key>
  );
}

function WaitingOrdersInTrial({ asset }: { asset?: string }) {
  const { orders, coins } = useWorld();
  const { hideBalances } = usePreferences();
  const mine = orders.filter((o) => !asset || o.coin === asset);
  if (mine.length === 0 || hideBalances) return null;
  return (
    <section className="app-panel" aria-label="Waiting orders">
      <div className="app-panel__head">
        <h2 className="app-head">
          Waiting orders <span className="app-panel__count">{mine.length}</span>
        </h2>
      </div>
      <Rows label="Waiting orders">
        {mine.map((o) => (
          <li key={o.id} className="bx-has-more" data-thing={`order:${o.id}`}>
            <Row
              href={openOf({ kind: 'coin', coin: o.coin })}
              lead={<Coin asset={o.coin} />}
              name={`${o.side === 'buy' ? 'Buy' : 'Sell'} ${num.coin(o.amount)} ${o.coin}`}
              sub={`${coinName(o.coin)}, now ${num.price(coins.find((c) => c.coin === o.coin)?.last)}`}
              value={num.price(o.price)}
              note="waiting"
            />
            <More thing={`order:${o.id}`} />
          </li>
        ))}
      </Rows>
    </section>
  );
}

function PinsInTrial() {
  useWorld();
  const { pins } = useMine();
  const { hideBalances } = usePreferences();
  const root = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const shown = pins.flatMap((p) => {
    const t = thingOf(p.thing);
    return t && exists(t) ? [{ ...p, t }] : [];
  });
  if (shown.length === 0) return null;
  const focus = (thing: string | undefined) =>
    requestAnimationFrame(() => thing && root.current?.querySelector<HTMLElement>(`[data-thing="${CSS.escape(thing)}"]`)?.focus());
  const keys = (e: KeyboardEvent<HTMLElement>, t: Thing, size: 1 | 2) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    const id = thingId(t);
    const i = shown.findIndex((p) => p.thing === id);
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (e.key === '+' || e.key === '=') pin.resize(id, 2);
    else if (e.key === '-') pin.resize(id, 1);
    else if (e.key === 'Backspace' || e.key === 'Delete') {
      pin.remove(id);
      focus(shown[i + 1]?.thing ?? shown[i - 1]?.thing);
    } else if (e.key === 'Enter' && !e.repeat) navigate(openOf(t));
    else if (step && e.shiftKey) {
      const to = shown[i + step];
      if (to)
        pin.move(
          id,
          pins.findIndex((p) => p.thing === to.thing),
        );
      focus(id);
    } else if (step) focus(shown[i + step]?.thing);
    else if (e.key.length === 1 && !e.repeat) {
      const action = actionsFor(t).find((a) => keyOf(a) === e.key.toUpperCase());
      if (!action) return;
      doAction(action.id, t);
    } else return;
    e.preventDefault();
    e.stopPropagation();
    void size;
  };
  return (
    <div ref={root} className="bx-pins" role="group" aria-label="Pinned by you">
      {shown.map(({ t, thing, size }) => (
        <div
          key={thing}
          className="bx-w bx-pin"
          role="group"
          tabIndex={0}
          aria-label={`${nameOf(t)}. Plus makes it bigger, Shift and an arrow moves it, Backspace takes it off.`}
          data-thing={thing}
          data-big={size === 2 || undefined}
          data-dragged={dragged === thing || undefined}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', thing);
            setDragged(thing);
          }}
          onDragEnd={() => setDragged(null)}
          onDragOver={(e) => {
            if (!dragged) return;
            e.preventDefault();
            if (dragged !== thing)
              pin.move(
                dragged,
                pins.findIndex((p) => p.thing === thing),
              );
          }}
          onDrop={(e) => e.preventDefault()}
          onKeyDown={(e) => keys(e, t, size)}
          onDoubleClick={() => navigate(openOf(t))}
        >
          <GlanceBody thing={t} hidden={hideBalances} big={size === 2} />
          <span className="bx-pinkeys">
            <Key
              variant="quiet"
              tabIndex={-1}
              aria-label={size === 2 ? 'Make it smaller' : 'Make it bigger'}
              onClick={() => pin.resize(thing, size === 2 ? 1 : 2)}
            >
              {size === 2 ? '−' : <Icon name="plus" small />}
            </Key>
            <More thing={thing} />
          </span>
        </div>
      ))}
      <p className="bx-hint">
        <kbd>+</kbd> bigger <kbd>−</kbd> smaller <kbd>⇧ ←→</kbd> move <kbd>⌫</kbd> take off
      </p>
    </div>
  );
}

export const More = (props: { thing: string; label?: string }) => (TRIAL ? <MoreInTrial {...props} /> : null);
export const WaitingOrders = (props: { asset?: string }) => (TRIAL ? <WaitingOrdersInTrial {...props} /> : null);
export const Pins = () => (TRIAL ? <PinsInTrial /> : null);
