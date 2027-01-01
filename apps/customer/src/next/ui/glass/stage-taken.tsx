/** A trade that came as a link, beside its chart: what it says, what the reader can lose, and the ordinary review. And their own trade as such a link. */
import { useRef, useState, type JSX } from 'react';
import { stopOf, targetOf } from '../../base/exits.ts';
import { RISKS } from '../../base/risk.ts';
import { stopCap, stopFormLabel, stopNoun } from '../../base/stop-words.ts';
import type { Dec, Draft, MarketId } from '../../plug.ts';
import { makes } from '../columns/cents.ts';
import { cash, day, many, pct, plain, priced, tone } from '../columns/kit.tsx';
import { offOf, useGiven, useTaken } from '../columns/taken.ts';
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
      <Group name="A trade for you">
        <Say>{x.why ?? (t && !a && !m ? 'Its market isn’t traded here.' : 'Reading it…')}</Say>
      </Group>
    );
  const { taking } = t,
    off = (p: Dec): string => pct(offOf(p, t.entry), 1),
    review = (): void => void x.take().then((d) => d && ask(d));
  return (
    <Form asked={!!asked} review={asked ? <Review draft={asked} back={back} /> : null}>
      <Head more={<small>{t.onRecord ? 'Shared with you' : 'Sent to you as a link'}</small>}>
        <b>
          {up ? 'Long' : 'Short'} {a.name ?? a.symbol}
        </b>
      </Head>
      <Tell name="They got in at">
        {priced(m, t.entry)}
        {x.moved && t.closedAt === null ? <small> {pct(x.moved, 1)} since</small> : null}
      </Tell>
      <Tell name={t.stop ? `Their ${stopNoun(t.side)}, ${off(t.stop.price)}` : `Their ${stopNoun(t.side)}`}>
        {t.stop ? priced(m, t.stop.price) : 'not said'}
      </Tell>
      <Tell name={t.target ? `Their target, ${off(t.target)}` : 'Their target'}>{t.target ? priced(m, t.target) : 'none'}</Tell>
      {t.closedAt !== null ? (
        <Tell name={`Closed ${day(t.closedAt)}`}>
          <span className={tone(t.result, 3)}>{pct(t.result, 1)}</span>
        </Tell>
      ) : null}
      {t.stop?.part ? (
        <Say warn>
          Their {stopNoun(t.side)} is for {many(t.stop.part.covers)} of their {many(t.stop.part.of)} {a.symbol} only.
        </Say>
      ) : null}
      {t.stop?.late ? <Say warn>They would be liquidated before that {stopNoun(t.side)}.</Say> : null}
      {taking.is === 'open' ? (
        <>
          <Big
            label={`Loss at the ${stopNoun(t.side)}`}
            dollars
            value={x.share ? (x.risk ?? '') : x.text}
            set={(p) => {
              x.pick(null);
              x.type(p);
            }}
            go={review}
            under={<span>{v?.size ? `So your size is ${many(v.size)} ${a.symbol}, ${cash(v.value)}` : ' '}</span>}
          />
          <Picks label="How much of what you trade with" of={SHARES} on={x.share ?? ''} set={x.pick} />
          {x.needs ? (
            <Small label={stopFormLabel(t.side)} dollars value={x.stop} set={x.put} go={review} placeholder="or press on the chart" />
          ) : null}
          <Tell name={stop.at ? `If the ${stopNoun(t.side)} at ${priced(m, stop.at)} fires` : `If the ${stopNoun(t.side)} fires`}>
            {stop.makes ? <span className={tone(stop.makes)}>{makes(stop.makes)}</span> : '–'}
          </Tell>
          {t.target ? (
            <Tell name="At take profit">{target.makes ? <span className={tone(target.makes)}>{makes(target.makes)}</span> : '–'}</Tell>
          ) : null}
          {x.trouble ? <Say warn>{plain(x.trouble)}</Say> : x.note ? <Say>{plain(x.note)}</Say> : null}
          <Press press={review} off={!!x.trouble || x.busy || !v?.size} step={x.step}>
            {x.busy ? 'Reading the price again…' : 'Review'}
          </Press>
        </>
      ) : (
        <>
          <Say warn>{taking.words}</Say>
          <Press press={() => go(x.own?.page ?? { k: 'coin', id: a.id })} step={x.step}>
            {x.own ? (x.own.waits ? `Wait for ${priced(m, x.own.waits)}` : 'Plan your own') : `See ${a.name ?? a.symbol}`}
          </Press>
        </>
      )}
      {t.onRecord ? null : <Say>Only these prices came with the link. It can’t say whose trade it is, or whether it is still open.</Say>}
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
        <Say>{g.why ?? 'Reading it…'}</Say>
      </Group>
    );
  const copy = (): void => {
    if (!url) return;
    void navigator.clipboard.writeText(url).then(
      () => tell('Copied'),
      () => {
        field.current?.select();
        tell('Copy what is marked');
      },
    );
  };
  return (
    <div className="form">
      <Head more={<small>This and nothing else goes along</small>}>
        <b>
          Share your {p.side} in {a.name ?? a.symbol}
        </b>
      </Head>
      <Tell name="You got in at">{priced(m, p.entry)}</Tell>
      <Tell name={stopCap(p.side)}>{g.stop ? priced(m, g.stop) : g.none}</Tell>
      <Tell name="Take profit">{g.target ? priced(m, g.target) : g.none}</Tell>
      <Say>
        Not how much, not what it made, and not who you are. Whoever opens it says what they can lose, and gets their own size and their own
        review.
      </Say>
      {g.note ? <Say warn>{g.note}</Say> : null}
      {g.why ? <Say warn>{g.why}</Say> : null}
      {url ? (
        <label className="small-field wide">
          <span>The link</span>
          <input ref={field} value={url} readOnly onFocus={(e) => e.target.select()} />
        </label>
      ) : null}
      <Press press={copy} off={!url}>
        {said || 'Copy the link'}
      </Press>
    </div>
  );
}
