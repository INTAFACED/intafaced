/** One trade on the Mac: its picture at the left, and at the right everything that happened to it, from the press on. The same address while it is on its way, open and over. */
import { coverAll } from '../../base/cover.ts';
import { Suspense, lazy, useContext, type JSX } from 'react';
import { timeWords } from '../columns/locale.ts';
import { neg } from '../../base/dec.ts';
import { isWithout } from '../../base/fired.ts';
import { stopAction, stopNoun } from '../../base/stop-words.ts';
import { booked } from '../columns/cents.ts';
import { cash, day, Face, HouseIs, long, many, Sign, tone, type Col } from '../columns/kit.tsx';
import { AGAIN, lostOf, useAgain } from '../columns/again.ts';
import { signed, standsOf, useDeal, type Told } from '../columns/deal.tsx';
import { at as priceAt, nameOf, type Said } from '../columns/deal-words.ts';
import type { DealPage } from '../columns/landed.ts';
import { TradeNote } from '../columns/note.tsx';
import { reachTitle, useReach } from '../columns/reach.ts';
import { GuardedNow } from '../columns/record.tsx';
import { Why } from '../columns/state.tsx';
import { coinOf } from '../columns/trail.ts';
import { DealChart } from './deal-chart.tsx';
import { useGo } from './stage-own.tsx';
import { Group, Line, Press, Say, Tell } from './stage-parts.tsx';
import './deal.css';

const PayMyself = lazy(() => import('../rooms/payday/win-row.tsx'));
export type { Col };
const Lead = ({ t }: { t: Told }): JSX.Element | null =>
  t.figure ? (
    <div className="c-price">
      <strong className={tone(t.figure.value)}>{signed(t.figure.value)}</strong>
      <p>{t.figure.counts}</p>
    </div>
  ) : null;

export function DealMain({ market, id }: DealPage): JSX.Element {
  const t = useDeal(market, id),
    { d, m, b, p } = t,
    house = useContext(HouseIs),
    line = (name: string) => t.sum.find((x) => x.name === name)?.says;
  const cells: [string, string, string?][] = d
    ? [
        ['In at', d.entry ? priceAt(m, d.entry) : '–'],
        [d.is === 'open' && d.exit ? 'Out so far at' : 'Out at', d.exit ? priceAt(m, d.exit) : '–'],
        [d.side === 'short' ? 'Sold for it' : 'Bought for it', `${many(d.size, 8)} ${b}`],
        d.closedAt !== null && d.openedAt !== null ? ['Held', long(d.closedAt - d.openedAt)] : ['Open now', `${many(d.open, 8)} ${b}`],
        ['Fees', line('Fees') ?? booked(neg(d.fees), true)],
        ['Funding', line('Funding') ?? (d.funding === null ? 'not known' : booked(d.funding, true)), tone(d.funding, 6)],
      ]
    : [];
  return (
    <div className="main coin-main">
      <header className="c-head">
        <Face of={b} share={m?.group === 'stock'} />
        <div className="c-name">
          <h1>{d ? nameOf(d, b) : b}</h1>
          <p>{d ? standsOf(d) : 'This trade'}</p>
        </div>
        <Lead t={t} />
        <button type="button" className="c-desk" title="Open on the desk" onClick={() => house.desk(market)}>
          <Sign of="go" />
          <span>Open on the desk</span>
        </button>
      </header>
      <div className="c-chart">
        {d ? <DealChart d={d} m={m} liquidation={p?.liquidation ?? null} /> : <Why what="This trade" of={[t.live]} />}
      </div>
      <dl className="c-facts">
        {cells.map(([w, v, c]) => (
          <div key={w}>
            <dt>{w}</dt>
            <dd className={c}>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const StepIs = ({ s, date }: { s: Said; date: string | null }): JSX.Element => (
  <li className={s.warn ? 'warn' : ''}>
    {date ? <h4>{date}</h4> : null}
    <time>{timeWords(s.at)}</time>
    <Sign of={s.sign} />
    <p>
      <b>{s.words}</b>
      {s.more ? <small>{s.more}</small> : null}
      {s.typed ? <small>{`“${s.typed}”`}</small> : null}
    </p>
    {s.figure ? <em className={tone(s.figure, 6)}>{booked(s.figure, true)}</em> : null}
  </li>
);
export const Steps = ({ said }: { said: readonly Said[] }): JSX.Element => (
  <ol className="d-steps">
    {said.map((s, i) => {
      const now = day(s.at),
        date = i === 0 ? (now === day(Date.now()) ? null : now) : now === day(said[i - 1]!.at) ? null : now;
      return <StepIs key={s.id} s={s} date={date} />;
    })}
  </ol>
);

export function DealSide({ market, id }: DealPage): JSX.Element {
  const t = useDeal(market, id),
    { d, p, b } = t,
    go = useGo(),
    house = useContext(HouseIs),
    coin = coinOf(house.plug, market),
    all = p ? coverAll(p) : null,
    name = coin.k === 'coin' ? coin.id : b,
    again = useAgain(lostOf(d)),
    reach = useReach(house.plug, d);
  if (!d) return <Why what="This trade" of={[t.live]} />;
  /** `leads`: the one thing to do about this trade, bright only when it is certain that it lacks something. */
  const act = (w: string, press: () => void, leads = false): JSX.Element => (
    <button key={w} type="button" className={leads ? 'bright' : undefined} onClick={press}>
      {w}
    </button>
  );
  return (
    <>
      {p ? (
        <nav className="s-do" aria-label="What you can do">
          {act('Close half', () => go({ k: 'sure', draft: { do: 'close', market, share: '0.5', kind: 'market' } }))}
          {act('Close', () => go({ k: 'sure', draft: { do: 'close', market, share: '1', kind: 'market' } }))}
          {all ? act('Cover all of it', () => go({ k: 'sure', draft: all }), true) : null}
          {act(stopAction(Boolean(p.stop), p.side), () => go({ k: 'exit', id: name, market, what: 'stop' }), isWithout(p))}
          {act('Take profit', () => go({ k: 'exit', id: name, market, what: 'target' }))}
        </nav>
      ) : null}
      <div className="own">
        {d.asks ? <Say warn>Something you sent has no answer yet. We keep asking the exchange, and it isn’t sent again.</Say> : null}
        {p ? (
          <Group name="Now" more={`${many(p.size, 8)} ${b}, ${cash(p.value)}`}>
            <GuardedNow market={market} as={Tell} />
            {t.bare && p.stop ? (
              <Tell name={`Without a ${stopNoun(p.side)}`}>
                <span className="warn">
                  {many(t.bare, 8)} {b}
                </span>
              </Tell>
            ) : null}
          </Group>
        ) : null}
        {t.sum.length ? (
          <Group name="What it made" className="d-sum">
            {t.sum.map((x) => (
              <Tell key={x.name} name={x.name}>
                <span className={x.whole ? `${tone(x.value, 6)} whole` : ''}>{x.says}</span>
              </Tell>
            ))}
          </Group>
        ) : null}
        {d.is === 'closed' ? (
          <Suspense fallback={null}>
            <PayMyself
              of={d}
              draw={(words, button, to) => (
                <Group name="Pay yourself">
                  <Say>{words}</Say>
                  <div className="pay-my">
                    <Press press={() => go(to)}>{button}</Press>
                  </div>
                </Group>
              )}
            />
          </Suspense>
        ) : null}
        {reach.length ? (
          <Group name={reachTitle(reach)}>
            {reach.map((x) => (
              <Tell key={x.name} name={x.name}>
                <span className={x.value ? tone(x.value) : ''}>{x.says}</span>
              </Tell>
            ))}
          </Group>
        ) : null}
        {house.plug.notes && d.openedAt !== null ? (
          <Group name="Your note">
            <TradeNote key={d.openedAt} of={{ market, openedAt: d.openedAt }} />
          </Group>
        ) : null}
        {t.asked.length ? (
          <Group name="What you asked for" more={`${day(d.asked!.at)}, ${timeWords(d.asked!.at)}`}>
            {t.asked.map((x) => (
              <Tell key={x.name} name={x.name}>
                {x.value}
              </Tell>
            ))}
          </Group>
        ) : null}
        <Group name="What happened">
          <Steps said={t.said} />
          {d.gaps.map((g) => (
            <Say key={g} warn>
              {g}
            </Say>
          ))}
        </Group>
        <div className="from-here">
          {again ? <Line press={again} face={<Sign of="clock" />} name={AGAIN} /> : null}
          <Line to={coin} face={<Face of={b} />} name={`Open market · ${t.m?.name ?? b}`} />
        </div>
      </div>
    </>
  );
}
