/**
 * What we tell somebody, one line each with its switch, and by which way it reaches them. A way we can't send by has no switch: it is said once, in the
 * sentence at the top, so that nobody counts on a mail that never comes.
 */
import { useState, type FormEvent, type JSX } from 'react';
import { PUSH_NEEDS_CODE } from '../../plug/person.ts';
import type { Answer, Telling as Told } from '../../plug/person.ts';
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
const DEVICE = [
  ['orders', 'orders that fill'],
  ['price_alerts', 'your alerts'],
] as const;
/** What a device hears of, where that is less than the kind holds elsewhere. */
const PUSHED: Readonly<Record<string, string>> = {
  orders: 'Orders that fill',
  price_alerts: 'Your alerts, and orders that wait for you',
};
/** When a trade speaks here, and when it doesn't. The service decides it: `evaluateForcedClose` and `evaluateUnprotected` in svc-trade's `urgent-notice-math.ts`. */
const DANGERS =
  'Also with the app closed, you hear of a trade near liquidation, one whose stop covers only a part or doesn’t clear liquidation, and one without a stop that a bad day could liquidate. You get no warning about any other trade without a stop. You also hear of a request on your own protected money.';
const listed = (all: readonly string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);
const placesOf = (here: boolean, others: number): string =>
  here
    ? `this device${others ? ` and ${others === 1 ? 'your other one' : `${others} others`}` : ''}`
    : others === 1
      ? 'your other device'
      : `${others || 'your'} other devices`;
/** The sentence at the top: where it stands, and what doesn't reach them. Push and Telegram send only a part of the kinds below, so neither counts as a general way for them. */
export function reachOf(ways: Told['ways'], canPush = false, about: Told['about'] = []): string {
  const out = ways.filter((w) => w.way !== 'app' && w.way !== 'telegram' && w.way !== 'push'),
    telegram = ways.some((w) => w.way === 'telegram' && w.state === 'on'),
    pushWay = ways.find((w) => w.way === 'push'),
    push = pushWay?.state === 'on',
    on = out.filter((w) => w.state === 'on').map((w) => BY[w.way]),
    off = out.filter((w) => w.state !== 'on').map((w) => BY[w.way]),
    told = [
      'a trade in danger',
      ...DEVICE.flatMap(([id, words]) => (about.some((a) => a.id === id && a.on.includes('push')) ? [words] : [])),
    ],
    others = pushWay?.others ?? 0,
    device = ` On ${placesOf(pushWay?.here !== false, others)} you hear of ${listed(told)}, also with the app closed.`,
    chat =
      ' On Telegram you hear of your alerts, of orders that fill, of low margin and a trade in danger, of a bill that didn’t go out and of a request on your own protected money.';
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

/** Their own chat with our bot. Telegram opens by their press on the address, and what they do there shows here by itself. */
function Telegram({
  linked,
  to,
  step,
  tell,
}: {
  linked: boolean;
  to: string | null;
  step: string | undefined;
  tell(to: string | null): Promise<Answer>;
}): JSX.Element {
  const [busy, setBusy] = useState(false),
    [answer, hear] = useState<Answer | null>(null);
  const press = (): void => {
    if (busy) return;
    setBusy(true);
    void tell(linked ? null : 'chat')
      .then(hear)
      .finally(() => setBusy(false));
  };
  const opens = !linked && answer?.result === 'done' ? answer.opens : undefined;
  const more = busy
    ? linked
      ? 'Disconnecting…'
      : 'Asking for your address…'
    : answer && 'words' in answer
      ? answer.words
      : (step ??
        (linked
          ? 'Your alerts, orders that fill and a trade in danger. The bot answers /positions and /pnl, and never trades.'
          : 'Your alerts, orders that fill and a trade in danger, in a private chat with our bot. It can’t trade or move money.'));
  return (
    <section>
      <h3>On Telegram</h3>
      <div className="y-rows y-told">
        <Row face="bell" name={linked && to ? to : 'Your Telegram chat'} more={more} end={<Switch on={linked} />} press={press} />
      </div>
      {opens ? (
        <a className="press" href={opens} target="_blank" rel="noreferrer">
          Open Telegram
        </a>
      ) : null}
    </section>
  );
}

export function Telling(): JSX.Element {
  const p = usePlug().person,
    t = useKnown(p?.telling),
    [said, say] = useState<Readonly<Record<string, string>>>({}),
    [pushBusy, setPushBusy] = useState(false),
    [pushNote, setPushNote] = useState<string | null>(null),
    [pushNeedsCode, setPushNeedsCode] = useState(false),
    [pushCode, setPushCode] = useState('');
  if (!t) return <Why what="Notifications" of={[p?.telling]} />;
  const pushWay = t.ways.find((w) => w.way === 'push');
  const canPush = Boolean(p?.can('tell me by') && pushWay && pushWay.state !== 'off');
  // Show ON only when this very browser holds the verified subscription. Each device is switched on and off for itself.
  const pushHere = pushWay?.state === 'on' && pushWay.here === true;
  const others = (pushWay?.state === 'on' && pushWay.others) || 0;
  const pushStep = !pushHere ? (pushWay?.step ?? null) : null;
  const pushNoteDevice = pushWay?.note ?? null;

  const telegram = t.ways.find((w) => w.way === 'telegram');
  const linked = telegram?.state === 'on' || Boolean(telegram?.step);

  const kinds = (way: Way): JSX.Element[] =>
    t.about
      .filter((a) => a.can.includes(way))
      .map((a) => {
        const on = a.on.includes(way),
          words = said[`${a.id}:${way}`];
        return (
          <Row
            key={a.id}
            face={FACE[a.id] ?? 'what'}
            name={(way === 'push' && PUSHED[a.id]) || a.words}
            {...(words && words !== '…' ? { more: words } : {})}
            end={a.always ? 'always' : <Switch on={on} />}
            {...(a.always ? {} : { press: () => turn(a.id, way, !on) })}
          />
        );
      });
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
        } else if (answer.result === 'refused' && answer.code === PUSH_NEEDS_CODE) {
          setPushNeedsCode(true);
          setPushNote(answer.words);
        } else if ('words' in answer) {
          setPushNeedsCode(false);
          setPushNote(answer.words);
        }
      })
      .finally(() => setPushBusy(false));
  };

  const endOthers = (): void => {
    if (!p || pushBusy) return;
    setPushBusy(true);
    void p
      .do({ do: 'tell me by', way: 'push', to: 'others-off' })
      .then((answer) => setPushNote('words' in answer ? answer.words : null))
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
      <p className="y-lead">{reachOf(t.ways, canPush, t.about)}</p>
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
                        ? `${DANGERS} ${pushNoteDevice}`
                        : DANGERS
                      : pushStep
                        ? pushStep
                        : others
                          ? 'Your other device hears from us already. Turn it on here, and both do.'
                          : 'Hear of a trade in danger, an order that fills and an alert that rings, also with the app closed.'))
              }
              {...(pushStep
                ? {}
                : {
                    end: <Switch on={pushHere} />,
                    press: togglePush,
                  })}
            />
            {others ? (
              <Row
                face="bell"
                name={others === 1 ? 'Your other device' : `Your ${others} other devices`}
                more="Hears the same. Turn it off here if you no longer have it."
                end={<Switch on />}
                press={endOthers}
              />
            ) : null}
            {kinds('push')}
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
      {telegram && telegram.state !== 'off' && p?.can('tell me by') ? (
        <Telegram
          key={String(linked)}
          linked={linked}
          to={telegram.to}
          step={telegram.step}
          tell={(to) => p.do({ do: 'tell me by', way: 'telegram', to })}
        />
      ) : null}
      {t.ways
        .filter((w) => (w.way !== 'push' || !canPush) && t.about.some((a) => a.can.includes(w.way)))
        .map((w, _, all) => (
          <section key={w.way}>
            {all.length > 1 || canPush ? <h3>{BY[w.way].replace(/^./, (c) => c.toUpperCase())}</h3> : null}
            <div className="y-rows y-told">{kinds(w.way)}</div>
          </section>
        ))}
    </div>
  );
}
