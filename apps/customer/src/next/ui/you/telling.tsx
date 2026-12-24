/**
 * What we tell somebody, one line each with its switch, and by which way it reaches them. A way we can't send by has no switch: it is said once, in the
 * sentence at the top, so that nobody counts on a mail that never comes.
 */
import { useState, type JSX } from 'react';
import type { Telling as Told } from '../../plug/person.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { Why } from '../columns/state.tsx';
import type { MarkOf } from './bits.tsx';
import { Row, Switch } from './parts.tsx';

type Way = Told['ways'][number]['way'];
const BY: Readonly<Record<Way, string>> = {
  app: 'in the app',
  email: 'by mail',
  push: 'on this device',
  sms: 'by text message',
  telegram: 'on Telegram',
};
const FACE: Readonly<Record<string, MarkOf>> = {
  security: 'lock',
  orders: 'check',
  price_alerts: 'bell',
  promotions: 'plus',
  news: 'what',
  status: 'cold',
};
const listed = (all: readonly string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);
/** The sentence at the top: where it stands, and what doesn't reach them. Telegram sends three things of its own and none of the kinds below, so it never counts as a way for them. */
export function reachOf(ways: Told['ways']): string {
  const out = ways.filter((w) => w.way !== 'app' && w.way !== 'telegram'),
    telegram = ways.some((w) => w.way === 'telegram' && w.state === 'on'),
    on = out.filter((w) => w.state === 'on').map((w) => BY[w.way]),
    off = out.filter((w) => w.state !== 'on').map((w) => BY[w.way]),
    chat =
      ' On Telegram you hear of orders that fill, of margin use at 80% and 90%, and of your profit target for the week, and of nothing else.';
  if (on.length)
    return `It stands in What happened, and reaches you ${listed(on)} too.${off.length ? ` Nothing comes ${listed(off)}.` : ''}${telegram ? chat : ''}`;
  const why = out.some((w) => w.state !== 'off') ? 'no way is set up' : 'we can’t send mail, text messages or anything to your phone';
  return `It stands in What happened, with a sign at your name.${
    telegram
      ? `${chat} Look in here for the rest.`
      : ` Outside the app nothing reaches you yet: ${why}. So look in here when a trade is open.`
  }`;
}

export function Telling(): JSX.Element {
  const p = usePlug().person,
    t = useKnown(p?.telling),
    [said, say] = useState<Readonly<Record<string, string>>>({});
  if (!t) return <Why what="What we tell you" of={[p?.telling]} />;
  const turn = (id: string, way: Way, on: boolean): void => {
    const key = `${id}:${way}`;
    if (said[key] === '…') return;
    say({ ...said, [key]: '…' });
    void p!
      .do({ do: 'tell me about', id, way, on })
      .then((a) => say((was) => ({ ...was, [key]: a.result === 'done' || !('words' in a) ? '' : a.words })));
  };
  return (
    <div className="y-form">
      <p className="y-lead">{reachOf(t.ways)}</p>
      {t.ways
        .filter((w) => t.about.some((a) => a.can.includes(w.way)))
        .map((w, _, all) => (
          <section key={w.way}>
            {all.length > 1 ? <h3>{BY[w.way].replace(/^./, (c) => c.toUpperCase())}</h3> : null}
            <div className="y-rows y-told">
              {t.about
                .filter((a) => a.can.includes(w.way))
                .map((a) => {
                  const on = a.on.includes(w.way),
                    words = said[`${a.id}:${w.way}`];
                  return (
                    <Row
                      key={a.id}
                      face={FACE[a.id] ?? 'what'}
                      name={a.words}
                      {...(words && words !== '…' ? { more: words } : {})}
                      end={a.always ? 'always' : <Switch on={on} />}
                      {...(a.always ? {} : { press: () => turn(a.id, w.way, !on) })}
                    />
                  );
                })}
            </div>
          </section>
        ))}
    </div>
  );
}
