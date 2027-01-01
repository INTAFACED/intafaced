/** What is open between them and others, on the laptop, and answered where it stands: pay or say no, remind who hasn't paid, see when the next one goes. What is over is a list beside it. */
import type { JSX, ReactNode } from 'react';
import type { PayItem } from '../../../plug/pay.ts';
import { Sign, useKnown, useOpen, usePlug } from '../../columns/kit.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import { useAct } from '../../pay/acts.ts';
import { useBetween, type Between } from '../../pay/all-between.ts';
import { Bar } from '../../pay/between.tsx';
import { MyName } from '../../pay/my-name.tsx';
import {
  answerOf,
  at as nameOf,
  capital,
  dayOf,
  EVERY,
  fullDay,
  hasPaid,
  isOpen,
  moneyOf,
  needsMe,
  nothingMoved,
  saysOf,
  short,
  sum,
  withOf,
} from '../../pay/words.ts';
import { Letter } from '../family.tsx';
import { isShop, together, type ShopsPaid } from './shops-paid.ts';

/** Whom it is with, or what it is where it is with several. */
const Face = ({ x }: { x: PayItem }): JSX.Element =>
  x.who ? (
    <Letter of={x.who.handle} />
  ) : (
    <i className="rk-dot" aria-hidden>
      <Sign of={x.kind === 'bill' ? 'people' : x.kind === 'link' ? 'link' : 'person'} />
    </i>
  );
export const useOpenOnes = (): { all: Between | null; open: readonly PayItem[] } => {
  const all = useBetween(usePlug().pay);
  return { all, open: all ? [...all.needs, ...all.unsure, ...all.on] : [] };
};
const canRemind = (x: PayItem): boolean => x.may.includes('remind') && (x.reminded?.next ?? 0) <= Date.now();

export function OpenOnes({
  of,
  answer,
}: {
  of: readonly PayItem[];
  /** Opens the review of paying it. */ answer(item: string): void;
}): JSX.Element {
  const a = useAct(),
    open = useOpen(),
    act = (id: string, what: 'no' | 'remind', words: string): JSX.Element => (
      <button type="button" className="m-copy" disabled={!!a.busy} onClick={() => void a.act(id, what)}>
        {a.busy === `${id} ${what}` ? 'Sending' : words}
      </button>
    ),
    head = (x: PayItem, title: string, under: ReactNode, right: ReactNode): JSX.Element => (
      <button type="button" className="py-head" onClick={() => open(x.id, { k: 'paid', id: x.id })}>
        <Face x={x} />
        <span>
          <b>{title}</b>
          <small>{under}</small>
        </span>
        {right}
      </button>
    );
  return (
    <Pane className="py-open" label="Pending payments">
      <Title>Pending payments</Title>
      {a.bad ? (
        <p className="rk-warn" role="alert">
          {a.bad}
        </p>
      ) : null}
      <div className="py-cardlets">
        {of.map((x) => {
          const says = saysOf(x);
          if (needsMe(x))
            return (
              <div key={x.id} className="needs">
                {head(
                  x,
                  capital(`${withOf(x)} requested ${short(x.amount)}`),
                  [x.note, x.ends ? `expires ${fullDay(x.ends)}` : null].filter(Boolean).join(' · ') || 'No note',
                  null,
                )}
                <div className="py-does">
                  <button type="button" className="m-copy yes" onClick={() => answer(x.id)}>
                    Pay {short(x.amount)}
                  </button>
                  {x.may.includes('no') ? act(x.id, 'no', 'Decline') : null}
                </div>
              </div>
            );
          if (x.kind === 'bill')
            return (
              <div key={x.id}>
                {head(x, says.title, says.under, <strong>{moneyOf(x)}</strong>)}
                <Bar x={x} />
                <div className="py-parts">
                  {(x.parts ?? []).map((p) => (
                    <span key={p.id} className={hasPaid(p) ? 'good' : ''}>
                      <b>{p.who ? nameOf(p.who) : withOf(p)}</b>
                      {canRemind(p) ? act(p.id, 'remind', `Remind · ${short(p.amount)}`) : <small>{answerOf(p)[0]}</small>}
                    </span>
                  ))}
                </div>
              </div>
            );
          if (x.kind === 'repeat') {
            const next = x.waits === 'frozen' ? undefined : x.each?.find((e) => e.state === 'planned'),
              gone = x.each?.filter((e) => e.state === 'arrived').length ?? 0;
            return (
              <div key={x.id}>
                {head(
                  x,
                  `${short(x.amount)} ${x.every ? EVERY[x.every] : 'recurring'} to ${withOf(x)}`,
                  saysOf(x).under,
                  x.each?.length ? (
                    <strong className="py-of">
                      {gone} of {x.each.length}
                    </strong>
                  ) : null,
                )}
                {x.each?.length ? (
                  <div className="py-times" aria-hidden>
                    {x.each.map((e) => (
                      <i key={e.at} className={e.state === 'arrived' ? 'gone' : e === next ? 'next' : ''} />
                    ))}
                  </div>
                ) : null}
              </div>
            );
          }
          return (
            <div key={x.id}>
              {head(x, says.title, <span className={says.tone}>{says.under}</span>, <strong>{moneyOf(x)}</strong>)}
              {canRemind(x) && isOpen(x) ? <div className="py-does">{act(x.id, 'remind', 'Remind')}</div> : null}
            </div>
          );
        })}
      </div>
    </Pane>
  );
}
/** What is over, the newest first. That something arrived goes without saying here; whatever else became of it is said. */
export function Lately({ all, shops, to }: { all: Between | null; shops: ShopsPaid; to(where: string): void }): JSX.Element {
  const plug = usePlug(),
    said = plug.pay?.items.read(),
    me = useKnown(plug.person?.me),
    open = useOpen(),
    done = all ? together(all.done, shops.all) : [];
  return (
    <Pane className="py-lately" label="Recent payments">
      <Title>Recent payments</Title>
      {me ? <MyName className="rk-note" go={(to) => open('', to)} /> : null}
      {said?.is === 'unknown' ? <p className="rk-note">Recent payments unavailable. You can still pay.</p> : null}
      {shops.lost ? <p className="rk-note">Shops you paid couldn’t be read. Activity may have them.</p> : null}
      {shops.backsLost && !shops.lost ? <p className="rk-note">Refunds couldn’t be read. Activity may have them.</p> : null}
      {all && shops.all && !shops.lost && !done.length ? <p className="rk-note">No payments yet.</p> : null}
      <div className="list">
        {done.map((x) => {
          if (isShop(x))
            return (
              <button key={x.id} type="button" className="py-row" onClick={() => to(x.where)}>
                <Letter of={x.shop} />
                <span>
                  <b>{x.shop}</b>
                  <small>{x.says}</small>
                </span>
                <span className="py-much">
                  <b className={x.back ? 'none' : ''}>{sum(x.amount)}</b>
                  <small>{dayOf(x.at)}</small>
                </span>
              </button>
            );
          const says = saysOf(x),
            came = x.way === 'in' && x.state === 'arrived';
          return (
            <button key={x.id} type="button" className="py-row" onClick={() => open(x.id, { k: 'paid', id: x.id })}>
              <Face x={x} />
              <span>
                <b>{says.title}</b>
                <small className={x.state === 'arrived' ? '' : says.tone}>
                  {x.state === 'arrived' && x.kind === 'payment' && x.final ? (x.note ?? says.under) : says.under}
                </small>
              </span>
              <span className="py-much">
                <b className={came ? 'in' : nothingMoved(x) ? 'none' : ''}>
                  {x.kind === 'payment' ? `${came ? '+' : ''}${sum(x.amount)}` : moneyOf(x)}
                </b>
                <small>{dayOf(x.at)}</small>
              </span>
            </button>
          );
        })}
      </div>
    </Pane>
  );
}
