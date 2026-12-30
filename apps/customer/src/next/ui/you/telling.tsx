/**
 * What we tell somebody, one line each with its switch, and by which way it reaches them. A way we can't send by has no switch: it is said once, in the
 * sentence at the top, so that nobody counts on a mail that never comes.
 */
import { useState, type FormEvent, type JSX } from 'react';
import type { Telling as Told } from '../../plug/person.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { Why } from '../columns/state.tsx';
import { Press, type MarkOf } from './bits.tsx';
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
/** The sentence at the top: where it stands, and what doesn't reach them. Push and Telegram send only their own warnings and none of the kinds below, so neither counts as a general way for them. */
export function reachOf(ways: Told['ways'], canPush = false): string {
  const out = ways.filter((w) => w.way !== 'app' && w.way !== 'telegram' && w.way !== 'push'),
    telegram = ways.some((w) => w.way === 'telegram' && w.state === 'on'),
    pushWay = ways.find((w) => w.way === 'push'),
    push = pushWay?.state === 'on',
    on = out.filter((w) => w.state === 'on').map((w) => BY[w.way]),
    off = out.filter((w) => w.state !== 'on').map((w) => BY[w.way]),
    device =
      pushWay?.here === false
        ? ' On your chosen device you hear only of a bare trade, a near forced close and a danger to your protected money, and of nothing else.'
        : ' On this device you hear only of a bare trade, a near forced close and a danger to your protected money, and of nothing else.',
    chat =
      ' On Telegram you hear of orders that fill, of margin use at 80% and 90%, and of your profit target for the week, and of nothing else.';
  if (on.length)
    return `It stands in What happened, and reaches you ${listed(on)} too.${off.length ? ` Nothing comes ${listed(off)}.` : ''}${push ? device : ''}${telegram ? chat : ''}`;
  const why = out.some((w) => w.state !== 'off')
    ? 'no way is set up'
    : pushWay && pushWay.state !== 'off'
      ? 'we can’t send mail or text messages'
      : 'we can’t send mail, text messages or anything to your phone';
  const extra = `${push ? device : ''}${telegram ? chat : ''}`;
  return `It stands in What happened, with a sign at your name.${
    extra
      ? `${extra} Look in here for the rest.`
      : ` Outside the app nothing reaches you: ${why}. So ${canPush ? 'turn on alerts on this device below, or ' : ''}look in here when a trade is open.`
  }`;
}

export function Telling(): JSX.Element {
  const p = usePlug().person,
    t = useKnown(p?.telling),
    [said, say] = useState<Readonly<Record<string, string>>>({}),
    [pushBusy, setPushBusy] = useState(false),
    [pushNote, setPushNote] = useState<string | null>(null),
    [pushNeedsCode, setPushNeedsCode] = useState(false),
    [pushCode, setPushCode] = useState('');
  if (!t) return <Why what="What we tell you" of={[p?.telling]} />;
  const pushWay = t.ways.find((w) => w.way === 'push');
  const canPush = Boolean(p?.can('tell me by') && pushWay && pushWay.state !== 'off');
  // Show ON only when this very browser holds the verified subscription; another device's registration offers to switch here instead of deleting it.
  const pushHere = pushWay?.state === 'on' && pushWay.here === true;
  const pushElsewhere = pushWay?.state === 'on' && !pushHere;
  const pushStep = !pushHere ? (pushWay?.step ?? null) : null;
  const pushNoteDevice = pushWay?.note ?? null;

  const turn = (id: string, way: Way, on: boolean): void => {
    const key = `${id}:${way}`;
    if (said[key] === '…') return;
    say({ ...said, [key]: '…' });
    void p!
      .do({ do: 'tell me about', id, way, on })
      .then((a) => say((was) => ({ ...was, [key]: a.result === 'done' || !('words' in a) ? '' : a.words })));
  };

  const togglePush = (): void => {
    if (!p || pushBusy) return;
    setPushBusy(true);
    setPushNote(null);
    void p
      .do({ do: 'tell me by', way: 'push', to: pushHere ? null : 'this-device' })
      .then((answer) => {
        if (answer.result === 'done') {
          setPushNeedsCode(false);
          setPushCode('');
          setPushNote(answer.words);
        } else if (answer.result === 'refused' && answer.code === 'push_needs_code') {
          setPushNeedsCode(true);
          setPushNote(answer.words);
        } else if ('words' in answer) {
          setPushNeedsCode(false);
          setPushNote(answer.words);
        }
      })
      .finally(() => setPushBusy(false));
  };

  const submitCode = (): void => {
    if (!p || pushBusy) return;
    const code = pushCode.trim();
    if (code.length < 6) return;
    setPushBusy(true);
    setPushNote(null);
    void p
      .do({ do: 'tell me by', way: 'push', to: code })
      .then((answer) => {
        if (answer.result === 'done') {
          setPushNeedsCode(false);
          setPushCode('');
          setPushNote(answer.words);
        } else if ('words' in answer) {
          setPushNote(answer.words);
        }
      })
      .finally(() => setPushBusy(false));
  };

  const confirmCode = (e: FormEvent): void => {
    e.preventDefault();
    submitCode();
  };

  return (
    <div className="y-form">
      <p className="y-lead">{reachOf(t.ways, canPush)}</p>
      {canPush ? (
        <section>
          <h3>On this device</h3>
          <div className="y-rows y-told">
            <Row
              face="bell"
              name="Alerts on this device"
              more={
                pushBusy
                  ? pushHere
                    ? 'Turning off…'
                    : 'Turning on…'
                  : (pushNote ??
                    (pushHere
                      ? pushNoteDevice
                        ? `Urgent warnings reach you on this device even when the app is closed. ${pushNoteDevice}`
                        : 'Urgent warnings reach you on this device even when the app is closed.'
                      : pushStep
                        ? pushStep
                        : pushElsewhere
                          ? 'Alerts currently go to another device. Turn on here to receive them on this browser instead.'
                          : 'Get urgent warnings about a bare trade, a near forced close or your protected money when the app is closed.'))
              }
              {...(pushStep
                ? {}
                : {
                    end: <Switch on={pushHere} />,
                    press: togglePush,
                  })}
            />
          </div>
          {pushNeedsCode || pushWay?.state === 'asked' ? (
            <form className="y-form" onSubmit={confirmCode}>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="6-digit code"
                aria-label="6-digit verification code"
                value={pushCode}
                onChange={(e) => setPushCode(e.target.value)}
                disabled={pushBusy}
              />
              <Press press={submitCode} off={pushBusy || pushCode.trim().length < 6}>
                {pushBusy ? 'Confirming…' : 'Confirm this device'}
              </Press>
            </form>
          ) : null}
        </section>
      ) : null}
      {t.ways
        .filter((w) => t.about.some((a) => a.can.includes(w.way)))
        .map((w, _, all) => (
          <section key={w.way}>
            {all.length > 1 || canPush ? <h3>{BY[w.way].replace(/^./, (c) => c.toUpperCase())}</h3> : null}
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
