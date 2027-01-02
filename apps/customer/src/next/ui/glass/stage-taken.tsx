/** A trade that came as a link, beside its chart: what it says, what the reader can lose, and the ordinary review. And their own trade as such a link. */
import { useRef, useState, type JSX } from 'react';
import { stopOf, targetOf } from '../../base/exits.ts';
import { RISKS } from '../../base/risk.ts';
import { stopCap, stopFormLabel, stopNoun } from '../../base/stop-words.ts';
import type { Dec, Draft, MarketId } from '../../plug.ts';
import { makes } from '../columns/cents.ts';
import { day, plain } from '../columns/kit.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { LINK_DETAILS, SHARE_DETAILS, offOf, useGiven, useTaken } from '../columns/taken.ts';
import { Form, Head, useAsk } from './stage-forms.tsx';
import { useShown, type Line } from './stage-lines.ts';
import { useGo } from './stage-own.tsx';
import { Big, Group, Picks, Press, Say, Small, Tell } from './stage-parts.tsx';
import { Review } from './stage-sure.tsx';

const SHARES = RISKS.map((x) => [pct(x, 1, false).replace('.0%', '%'), x] as const);
const line = (id: string, price: Dec, word: string, kind: Line['kind'], drag?: (p: Dec) => void): Line => ({
  id,
  price,
  word,
  kind,
  bright: true,
  drag,
});

export function TakenForm(): JSX.Element {
  const x = useTaken(),
    go = useGo(),
    [asked, ask, back] = useAsk<Draft>(),
    { t, a, m, preview: v, stopAt } = x,
    stop = stopOf(v),
    target = targetOf(v),
    up = t?.side === 'long',
    free = x.needs && !asked;
  useShown({
    market: t?.market,
    press: free ? x.put : undefined,
    lines: t
      ? [
          line('new:at', t.entry, 'Their entry', 'entry'),
          ...(stopAt
            ? [
                line(
                  'new:stop',
                  stopAt,
                  stop.makes ? `${stopCap(t.side)} ${makes(stop.makes)}` : stopCap(t.side),
                  'stop',
                  free ? x.put : undefined,
                ),
              ]
            : []),
          ...(t.target
            ? [line('new:target', t.target, target.makes ? `Take profit ${makes(target.makes)}` : 'Take profit', 'target')]
            : []),
        ]
      : [],
    bands: t
      ? [
          ...(stopAt ? [{ to: stopAt, good: false, from: t.entry }] : []),
          ...(t.target ? [{ to: t.target, good: true, from: t.entry }] : []),
        ]
      : [],
  });
  if (!t || !a || !m)
    return (
      <Group name="Shared trade">
        <Say>{x.why ?? (t && !a && !m ? 'Market not supported.' : 'Loading trade…')}</Say>
      </Group>
    );
  const { taking } = t,
    off = (p: Dec): string => pct(offOf(p, t.entry), 1),
    review = (): void => void x.take().then((d) => d && ask(d));
  return (
    <Form asked={!!asked} review={asked ? <Review draft={asked} back={back} /> : null}>
      <Head more={<small>{t.onRecord ? 'Shared with you' : 'Shared by link'}</small>}>
        <b>
          {up ? 'Long' : 'Short'} {a.name ?? a.symbol}
        </b>
      </Head>
      <Tell name="Shared entry">
        {priced(m, t.entry)}
        {x.moved && t.closedAt === null ? <small> {pct(x.moved, 1)} since</small> : null}
      </Tell>
      <Tell name={t.stop ? `Their ${stopNoun(t.side)}, ${off(t.stop.price)}` : `Their ${stopNoun(t.side)}`}>
        {t.stop ? priced(m, t.stop.price) : 'Not shared'}
      </Tell>
      <Tell name={t.target ? `Their take profit, ${off(t.target)}` : 'Their take profit'}>
        {t.target ? priced(m, t.target) : 'Not shared'}
      </Tell>
      {t.closedAt !== null ? (
        <Tell name={`Closed ${day(t.closedAt)}`}>
          <span className={tone(t.result, 3)}>{pct(t.result, 1)}</span>
        </Tell>
      ) : null}
      {t.stop?.part ? (
        <Say warn>
          Their {stopNoun(t.side)} covers {many(t.stop.part.covers)} of {many(t.stop.part.of)} {a.symbol}.
        </Say>
      ) : null}
      {t.stop?.late ? <Say warn>Their liquidation price comes before their {stopNoun(t.side)}.</Say> : null}
      {taking.is === 'open' ? (
        <>
          <Big
            label="Risk amount"
            dollars
            counts="dollars"
            value={x.share ? (x.risk ?? '') : x.text}
            set={(p) => {
              x.pick(null);
              x.type(p);
            }}
            go={review}
            under={<span>{v?.size ? `Your size ${many(v.size)} ${a.symbol}, ${cash(v.value)}` : ' '}</span>}
          />
          <Picks label="Risk percentage" of={SHARES} on={x.share ?? ''} set={x.pick} />
          {x.needs ? (
            <Small label={stopFormLabel(t.side)} dollars value={x.stop} set={x.put} go={review} placeholder="or select on chart" />
          ) : null}
          <Tell name={stop.at ? `Est. PnL at ${stopNoun(t.side)} ${priced(m, stop.at)}` : `Est. PnL at ${stopNoun(t.side)}`}>
            {stop.makes ? <span className={tone(stop.makes)}>{makes(stop.makes)}</span> : '–'}
          </Tell>
          {t.target ? (
            <Tell name="At take profit">{target.makes ? <span className={tone(target.makes)}>{makes(target.makes)}</span> : '–'}</Tell>
          ) : null}
          {x.trouble ? <Say warn>{plain(x.trouble)}</Say> : x.note ? <Say>{plain(x.note)}</Say> : null}
          <Press press={review} off={!!x.trouble || x.busy || !v?.size} step={x.step}>
            {x.busy ? 'Checking price…' : 'Review'}
          </Press>
        </>
      ) : (
        <>
          <Say warn>{taking.words}</Say>
          <Press press={() => go(x.own?.page ?? { k: 'coin', id: a.id })} step={x.step}>
            {x.own ? (x.own.waits ? `Wait for ${priced(m, x.own.waits)}` : 'Plan trade') : `See ${a.name ?? a.symbol}`}
          </Press>
        </>
      )}
      {t.onRecord ? null : <Say>{LINK_DETAILS}</Say>}
    </Form>
  );
}

export function ShareTrade({ market }: { market: MarketId }): JSX.Element {
  const g = useGiven(market),
    { p, a, m, url } = g,
    [said, tell] = useState(''),
    field = useRef<HTMLInputElement>(null);
  if (!p || !a || !m)
    return (
      <Group name="Share a trade">
        <Say>{g.why ?? 'Loading trade…'}</Say>
      </Group>
    );
  const copy = (): void => {
    if (!url) return;
    void navigator.clipboard.writeText(url).then(
      () => tell('Copied'),
      () => {
        field.current?.select();
        tell('Couldn’t copy. Copy the selected link.');
      },
    );
  };
  return (
    <div className="form">
      <Head more={<small>Shared prices</small>}>
        <b>
          Share your {p.side} in {a.name ?? a.symbol}
        </b>
      </Head>
      <Tell name="Your entry">{priced(m, p.entry)}</Tell>
      <Tell name={stopCap(p.side)}>{g.stop ? priced(m, g.stop) : g.none}</Tell>
      <Tell name="Take profit">{g.target ? priced(m, g.target) : g.none}</Tell>
      <Say>{SHARE_DETAILS}</Say>
      {g.note ? <Say warn>{g.note}</Say> : null}
      {g.why ? <Say warn>{g.why}</Say> : null}
      {url ? (
        <label className="small-field wide">
          <span>Trade link</span>
          <input ref={field} value={url} readOnly onFocus={(e) => e.target.select()} />
        </label>
      ) : null}
      <Press press={copy} off={!url}>
        {said || 'Copy link'}
      </Press>
    </div>
  );
}
