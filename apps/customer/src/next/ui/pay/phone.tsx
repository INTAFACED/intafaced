/**
 * Paying people on the phone. One form for a payment, a request and a shared bill: how much, who, what for. What moves money goes through its review
 * and is held; asking moves nothing, so its button is the press. Everything between people has one page, from the first second to the last.
 */
import { useContext, useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import { cmp } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import type { Every, Payee, PayDraft, PayItem } from '../../plug/pay.ts';
import { HouseIs, Sign, useKnown, usePlug } from '../columns/kit.tsx';
import { useCol, useStep } from '../columns/pieces.tsx';
import { useSpokenField } from '../../speech/field.ts';
import { InShop } from '../../speech/in-shop.tsx';
import { Meant } from '../../speech/meant.tsx';
import { useSpeech, type Speech } from '../../speech/speech.ts';
import { SpeechSwitch } from '../../speech/switch.tsx';
import { unsureIn } from '../../base/command/field-number.ts';
import { useNumber } from '../columns/number.ts';
import { WhichNumber } from '../columns/which-number.tsx';
import { Anew } from '../columns/sure.tsx';
import type { Page } from '../columns/trail.ts';
import { Hold } from '../glass/hold.tsx';
import { ASKED, useAsking, WalletAsking, WalletCut } from './wallet-asks.tsx';
import { Amount, Fact, GoBar } from '../phone/forms.tsx';
import { Title } from '../phone/home.tsx';
import { afterLift, useOpens } from '../phone/opens.ts';
import { Pane } from '../phone/pool.tsx';
import { tick } from '../phone/touch.ts';
import { MyName } from './my-name.tsx';
import { cutNow, offAtFoot, LINK_DAYS, MOST_TIMES, usePayForm, type Hunted, type PayAsked, type PayForm as Form } from './form.ts';
import type { PayWay } from '../../base/pay-said.ts';
import { letThemGo } from '../../base/stopped.ts';
import { answerOf, capital, at as nameOf, fullDay, hasPaid, needsMe, owedOf, saysOf, stateOf, short, sum, withOf } from './words.ts';
import { changedOf, dayOf, keyOf, lastOf, meansOf, mustSays, NAME_CHANGED, namesNow, runsSay, spokenThere, whoSees } from './more-words.ts';
import { useBetween } from './all-between.ts';
import { BillBar, Face, PayLine } from './lines.tsx';
import {
  agreesTo,
  COLLECTS,
  doesOf,
  ASKED_ONCE,
  factsOf,
  holds,
  GOES,
  GOING,
  tooLittle,
  useAct,
  useBring,
  useOnItsWay,
  useCollect,
  useLack,
  usePayItem,
  useSurePay,
  inWords,
  noWord,
} from './acts.ts';
import { Before, Tells } from './before.tsx';
import { LimitNear } from './limit-near.tsx';
import { useRaise } from './limit-words.ts';
import { pastedInto } from './elsewhere.ts';
import { usePayRoom, useTellsRoom } from './here.ts';
import { MyCode } from './my-code.tsx';
import { TestMoney } from '../rooms/test-money.tsx';
import './pay.css';

const TABS: readonly (readonly [PayWay, string])[] = [
  ['pay', 'Pay'],
  ['ask', 'Ask'],
  ['split', 'Split'],
];
const Tick = (): JSX.Element => (
  <svg viewBox="0 0 16 16" aria-hidden>
    <path d="M3.6 8.400l3 3 5.800-6.400" />
  </svg>
);

/** The till has no form for the money that is missing: how much was worked out already, its fee included, so its review comes next, in the till's language. */
export function broughtAs(page: Page, shop: unknown): Page {
  if (!shop) return page;
  if (page.k === 'shift' && page.amount)
    return { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: page.amount, from: page.from, to: page.to }, shop: true };
  return page.k === 'move' ? { ...page, shop: true } : page;
}
function PayClosed(): JSX.Element {
  const { say } = useSpeech();
  return <p className="words">{say('Payments to people aren’t available right now.')}</p>;
}
// ---------------------------------------------------------------- the form
export function PhonePay({ asked, at }: { asked: PayAsked; at: number }): JSX.Element {
  const plug = usePlug();
  return <InShop is={!!asked.supplier}>{plug.pay ? <PayFields asked={asked} at={at} /> : <PayClosed />}</InShop>;
}
function PayFields({ asked, at }: { asked: PayAsked; at: number }): JSX.Element {
  const open = useOpens(),
    line = useTellsRoom(),
    f = usePayForm(asked, {
      address: ({ to, ...what }) => open({ k: 'send', to, name: null, asset: 'USDC', ...what }, at),
      line,
    }),
    plug = usePlug(),
    speech = useSpeech(),
    { say } = speech,
    { leave } = useContext(HouseIs),
    wallet = useStep('wallet'),
    lack = useLack(f.short),
    onItsWay = useOnItsWay(lack),
    raise = useRaise(f.short),
    bring = useBring(lack, (page) => open(broughtAs(page, asked.supplier), at)),
    [asking, wait] = useState(false),
    [refused, refuse] = useState<string | null>(null),
    once = useRef(false);
  const press = (): void => {
    if (f.way === 'pay') {
      if (f.draft) open({ k: 'surepay', draft: f.draft, ...(asked.supplier === 'simulated' ? { simulated: true } : {}) }, at);
      return;
    }
    if (!f.request || once.current) return;
    once.current = true;
    wait(true);
    refuse(null);
    void plug
      .pay!.ask(f.request)
      .catch(noWord(ASKED_ONCE))
      .then((o) => {
        once.current = false;
        wait(false);
        // Nothing moved, and pressing again is the same request: so the form stays until it is certain.
        if (o.result === 'accepted') afterLift(() => open({ k: 'paid', id: o.item }, at));
        else {
          refuse(o.words);
          // Who has the name now stands in the form before anybody is asked.
          if (o.result === 'refused' && o.code === NAME_CHANGED) void f.lookAnew();
        }
      });
  };
  const stops = f.bad?.weight === 'stops',
    cut = cutNow(f),
    off = asking || (f.way === 'pay' ? !f.draft : !f.request);
  return (
    <>
      <div className="sh-body pay-form" onPaste={pastedInto(f.hears)}>
        {asked.supplier ? (
          <div className="pay-tabs">
            <b>{say('Pay a supplier')}</b>
          </div>
        ) : (
          <div className="pay-tabs" role="tablist" aria-label="What you want to do">
            {TABS.map(([k, w]) => (
              <button key={k} type="button" role="tab" aria-selected={f.way === k} onClick={() => (tick(4), f.turn(k))}>
                {w}
              </button>
            ))}
          </div>
        )}
        {asked.supplier === 'simulated' ? <TestMoney /> : null}
        {f.stopped ? <p className="f-say warn">{f.bad?.words}</p> : null}
        {speech.lang === 'es' ? (
          <SpokenAmount f={f} wrong={stops && f.bad?.field === 'amount'} />
        ) : (
          <Amount
            label={f.way === 'split' ? 'The whole bill' : f.way === 'ask' ? 'You ask for' : f.link ? 'In the link' : 'They get'}
            unit="$"
            text={f.text}
            set={f.type}
            share={null}
            pick={() => {}}
            shares={[]}
            wrong={stops && f.bad?.field === 'amount' ? f.bad.words : null}
          />
        )}
        {f.bad?.field === 'amount' ? <p className={`f-say${stops && !onItsWay ? ' warn' : ''}`}>{onItsWay ?? f.bad.words}</p> : null}
        {f.supplier && !f.stopped ? <LimitNear amount={f.amount} said={f.bad?.words} note="f-say" /> : null}
        <Who f={f} />
        {f.way === 'split' && f.who.length ? <SharesOf f={f} /> : null}
        <label className="f-amount note">
          <span>{say(f.supplier ? 'Invoice' : 'For')}</span>
          <input
            data-field="note"
            value={f.note}
            maxLength={120}
            placeholder={f.supplier ? say('Its number, or what it is for') : f.way === 'split' ? 'Dinner' : 'Say what it is for'}
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => f.write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
        {f.paidBefore ? <p className="f-say warn">{f.paidBefore}</p> : null}
        {f.way === 'pay' && !f.link && !f.supplier && f.oftens ? <Often f={f} /> : null}
        {f.bad && !cut && !f.stopped && !offAtFoot(f) && f.bad.field !== 'amount' && !f.who[0]?.noWallet ? (
          <p className={`f-say${stops ? ' warn' : ''}`}>{f.bad.words}</p>
        ) : null}
        {refused ? (
          <p className="f-say warn" role="alert">
            {refused}
          </p>
        ) : null}
        {f.way === 'ask' ? <MyCode says="Or tell them your name. They can also scan this." go={(to) => open(to, at)} /> : null}
        <div className="sh-end" />
      </div>
      <GoBar
        off={off}
        hold={cut ? <WalletCut words={cut} /> : undefined}
        step={
          cut
            ? undefined
            : inWords(f.byThem ? letThemGo(leave) : f.way === 'pay' && !f.missing ? (wallet ?? raise ?? bring) : undefined, speech)
        }
        press={press}
        answer={cut || offAtFoot(f) ? null : f.bad ? f.bad.words : f.same && f.way === 'split' ? `${sum(f.same)} each` : null}
        note={cut ? null : noteOf(f, lack, speech)}
      >
        {asking ? 'Asking' : f.does}
      </GoBar>
    </>
  );
}
/** In Spanish the amount is read here and not by the app's field, which takes "1,500" for a thousand and a half in every language. */
function SpokenAmount({ f, wrong }: { f: Form; wrong: boolean }): JSX.Element {
  const id = useId(),
    { say, money } = useSpeech(),
    { value, read, hear } = useSpokenField(f.text, f.type),
    label = say(f.link ? 'In the link' : 'They get');
  return (
    <>
      <label className={`f-amount${wrong ? ' wrong' : ''}`} htmlFor={id}>
        <span>{label}</span>
        <input
          id={id}
          aria-label={label}
          value={value}
          placeholder="0"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          onChange={(e) => hear(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <em>{money('$')}</em>
      </label>
      {read.is === 'empty' ? null : (
        <div className="f-say">
          <Meant of={read} pick={hear} />
        </div>
      )}
    </>
  );
}
function noteOf(f: Form, lack: Dec | null, speech: Speech): ReactNode {
  if (f.way !== 'pay') return `Nothing leaves your account. They can pay for ${LINK_DAYS} days, or say no.`;
  // The form says it already.
  if (f.stopped) return null;
  if (f.now?.off) return <span className="warn">{speech.heard(f.now.off, 'Payments can’t go out right now.')}</span>;
  if (f.now?.cant) return f.bad?.field === 'account' ? null : holds(f.now, speech);
  if (f.now?.most === null) return speech.say('Your available balance can’t be read right now.');
  // Too little is said at the amount, with the same figure.
  return f.now && lack === null ? holds(f.now, speech) : null;
}

/** Those who are chosen, those they know as faces to press, and a field for everybody else. */
function Who({ f }: { f: Form }): JSX.Element {
  const id = useId(),
    speech = useSpeech(),
    { say } = speech,
    many = f.way === 'split',
    faces = f.query ? [] : f.people.slice(0, many ? 12 : 8);
  if (f.link)
    return (
      <div className="pay-to">
        <span className="pay-face">
          <Sign of="link" />
        </span>
        <span>
          <b>{say('Whoever has the link')}</b>
          <small>{say('You send it yourself. It can be taken back until somebody collects it.')}</small>
        </span>
        <button type="button" className="press" onClick={() => f.byLink(false)}>
          {say('Choose a person')}
        </button>
      </div>
    );
  return (
    <section className="pay-who" aria-label={many ? 'Who shares it' : f.way === 'ask' ? 'Who you ask' : say('Who gets it')}>
      <label className="pay-seek" htmlFor={id}>
        <span>{many ? 'With' : f.way === 'ask' ? 'From' : say('To')}</span>
        {!many && f.who[0] ? (
          <button
            type="button"
            className="pay-one"
            onClick={() => f.drop(f.who[0]!)}
            aria-label={say('{name}. Choose somebody else', { name: nameOf(f.who[0]) })}
          >
            <Face of={f.who[0]} />
            <b>{nameOf(f.who[0])}</b>
            <i aria-hidden>×</i>
          </button>
        ) : (
          <input
            id={id}
            data-field="name"
            value={f.query}
            placeholder={many && f.who.length ? 'Add somebody' : say('Their @handle')}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            onChange={(e) => f.seek(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              if (f.hits.length === 1) f.add(f.hits[0]!);
              else f.lookUp();
            }}
          />
        )}
      </label>
      {f.query ? (
        <div className="pay-hits" role="status">
          {f.hits.map((p) => (
            <Hit key={keyOf(p)} p={p} press={() => f.add(p)} />
          ))}
          {f.none ? <p className="f-say">{f.none}</p> : null}
        </div>
      ) : null}
      {f.hunted.map((h) => (
        <HuntedLine key={h.name} h={h} settle={(p) => f.settle(h, p)} />
      ))}
      {(many || !f.who.length) && (faces.length || (f.way === 'pay' && f.now?.links)) && !f.query ? (
        <div className="pay-faces nodrag">
          {f.way === 'pay' && f.now?.links ? (
            <button type="button" onClick={() => (tick(4), f.byLink(true))}>
              <span className="pay-face">
                <Sign of="link" />
              </span>
              <b>{say('By link')}</b>
            </button>
          ) : null}
          {faces.map((p) => (
            <button key={keyOf(p)} type="button" aria-pressed={f.chosen(p)} onClick={() => (tick(4), f.toggle(p))}>
              <Face of={p} />
              {f.chosen(p) ? (
                <i>
                  <Tick />
                </i>
              ) : null}
              <b>{p.handle}</b>
            </button>
          ))}
        </div>
      ) : null}
      {f.who
        .flatMap((p) => changedOf(p, speech) ?? [])
        .map((words) => (
          <p key={words} className="f-say warn">
            {words}
          </p>
        ))}
      {f.way === 'pay' && f.who[0]?.noWallet ? (
        <p className="f-say">
          {say('{name} has no wallet yet, so nothing can arrive.', { name: nameOf(f.who[0]) })}{' '}
          {f.now?.links ? (
            <button type="button" className="f-cut" onClick={() => f.byLink(true)}>
              {say('Send them a link')}
            </button>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
function Hit({ p, press }: { p: Payee; press(): void }): JSX.Element {
  const speech = useSpeech(),
    { say } = speech;
  return (
    <button type="button" className="pay-hit" onClick={press}>
      <Face of={p} />
      <span>
        <b>{nameOf(p)}</b>
        <small className={p.other ? 'warn' : ''}>
          {capital(
            p.other
              ? say('somebody else than last time')
              : p.was
                ? say('was {name}', { name: `@${p.was}` })
                : (lastOf(p, speech) ?? say('you never paid them')),
          )}
        </small>
      </span>
    </button>
  );
}
const HuntedLine = ({ h, settle }: { h: Hunted; settle(p: Payee | null): void }): JSX.Element => {
  const { say } = useSpeech();
  return (
    <div className="pay-hunt" role={h.is === 'looking' ? undefined : 'alert'}>
      <span>
        <b>{h.name}</b>
        <small className={h.is === 'looking' ? '' : 'warn'}>{h.words}</small>
      </span>
      {h.of.map((p) => (
        <button key={keyOf(p)} type="button" className="press" onClick={() => settle(p)}>
          {nameOf(p)}
        </button>
      ))}
      {h.is === 'looking' ? null : (
        <button type="button" className="press quiet" onClick={() => settle(null)}>
          {say('Leave out')}
        </button>
      )}
    </div>
  );
};

/** Each person with their share. A share that is typed stands, and the others share what is left. */
function SharesOf({ f }: { f: Form }): JSX.Element {
  const share = (p: Payee): Dec | null => f.shares?.each.get(keyOf(p)) ?? null;
  return (
    <div className="facts pay-shares">
      {f.who.map((p) => (
        <ShareLine
          key={keyOf(p)}
          name={nameOf(p)}
          value={share(p)}
          own={f.own.get(keyOf(p)) ?? null}
          set={(t) => f.share(p, t)}
          drop={() => f.drop(p)}
        />
      ))}
      <div className="fct pay-me">
        <label className="check">
          <input type="checkbox" checked={f.me} onChange={(e) => f.withMe(e.target.checked)} />
          <span>You{f.me ? '' : ', not in it'}</span>
        </label>
        <b>{f.shares?.mine ? sum(f.shares.mine) : '–'}</b>
      </div>
    </div>
  );
}
function ShareLine({
  name,
  value,
  own,
  set,
  drop,
}: {
  name: string;
  value: Dec | null;
  own: string | null;
  set(t: string | null): void;
  drop(): void;
}): JSX.Element {
  const [types, begin] = useState(false),
    typed = useNumber(own ?? '', (t) => set(t || null), { counts: 'dollars' }),
    unsure = unsureIn(own ?? '') !== null;
  return (
    <div className="fct">
      <button type="button" className="pay-drop" aria-label={`Leave ${name} out`} onClick={drop}>
        ×
      </button>
      <span>{name}</span>
      <input
        className={own === null ? '' : 'own'}
        aria-label={`${name} pays`}
        inputMode="decimal"
        autoComplete="off"
        enterKeyHint="done"
        placeholder="–"
        value={types || unsure ? typed.value : value ? sum(value) : ''}
        onFocus={() => begin(true)}
        onChange={typed.onChange}
        onBlur={() => {
          typed.left();
          begin(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <WhichNumber value={own ?? ''} pick={set} unit="$" />
    </div>
  );
}
/** Once, or again and again with an end that is seen before it begins. */
function Often({ f }: { f: Form }): JSX.Element {
  const each: readonly (readonly [Every | null, string])[] = [
    [null, 'Once'],
    ['week', 'Every week'],
    ['month', 'Every month'],
    ...(f.every === 'day' ? ([['day', 'Every day']] as const) : []),
  ];
  return (
    <>
      <div className="f-chips small">
        {each.map(([k, w]) => (
          <button key={w} type="button" aria-pressed={f.every === k} onClick={() => (tick(4), f.repeat(k))}>
            {w}
          </button>
        ))}
      </div>
      {f.every ? (
        <div className="pay-times">
          <span>How often in all</span>
          <button type="button" className="press" aria-label="Once less" disabled={f.times <= 2} onClick={() => f.setTimes(f.times - 1)}>
            −
          </button>
          <b aria-live="polite">{f.times} times</b>
          <button
            type="button"
            className="press"
            aria-label="Once more"
            disabled={f.times >= MOST_TIMES}
            onClick={() => f.setTimes(f.times + 1)}
          >
            +
          </button>
        </div>
      ) : null}
    </>
  );
}

/** Money that comes over for a payment: the payment waits filled in under this sheet, and here is the way back to it. */
export function GoOnPaying({ id, at }: { id: string; at: number }): JSX.Element | null {
  const { from } = useCol(),
    { say } = useSpeech(),
    open = useOpens(),
    moved = useKnown(usePlug().money?.moves)?.find((m) => m.id === id);
  if (from !== 'surepay' && from !== 'pay') return null;
  const here = moved?.state === 'arrived';
  return (
    <div className="pay-on nodrag">
      <button type="button" className={here ? 'go' : 'go quiet'} onClick={() => open(null, at - 1)}>
        {say(here ? 'Go on with your payment' : 'Back to your payment')}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- the review
export const PhoneSurePay = (p: { draft: PayDraft; at: number; simulated?: true | undefined }): JSX.Element => (
  <Anew>
    <InShop is={!!p.simulated || p.draft.do === 'link' || ('supplier' in p.draft && !!p.draft.supplier)}>
      <Sure {...p} />
    </InShop>
  </Anew>
);
function Sure({ draft, at, simulated }: { draft: PayDraft; at: number; simulated?: true | undefined }): JSX.Element {
  /** See `Hold`. */
  const unsent = useRef(false);
  const shop = simulated || ('supplier' in draft && draft.supplier),
    open = useOpens(),
    speech = useSpeech(),
    { say } = speech,
    asks = useAsking(),
    s = useSurePay(
      draft,
      (id) => afterLift(() => open({ k: 'paid', id }, at)),
      (page) => open(broughtAs(page, shop), at),
    ),
    { r } = s;
  return (
    <div className="sure pay-sure">
      <div className="s-head">
        {draft.do === 'link' ? <Sign of="link" /> : <Face of={s.who} />}
        <span>
          <b>{s.title}</b>
          <small>
            {s.no
              ? say(s.unsure ? 'Not certain yet' : 'Not sent')
              : say(
                  s.before.length
                    ? 'Look at this one first'
                    : s.state === 'sending' && asks
                      ? ASKED
                      : (GOES[s.state] ?? 'Look once, then hold to send'),
                )}
          </small>
        </span>
      </div>
      {simulated ? <TestMoney /> : null}
      {s.no && (!s.cut || s.unsure) ? (
        <p className="lead warn">{s.no}</p>
      ) : s.before.length ? (
        <Before of={s.before} />
      ) : r ? (
        <p className="lead">{agreesTo(r, speech)}</p>
      ) : (
        <p className="lead">{s.waits}</p>
      )}
      {r ? <Tells of={r} /> : null}
      {r ? (
        <div className="facts">
          {factsOf(r, s.most, speech).map(([k, v]) => (
            <Fact key={k} name={k}>
              {v}
            </Fact>
          ))}
        </div>
      ) : null}
      {r && tooLittle(r) ? <p className="note warn">{tooLittle(r)}</p> : null}
      {r?.runs?.map((x) => (
        <p key={x.id} className="note warn">
          {runsSay(x, r.id, speech)}
        </p>
      ))}
      {r && r.asks > 1 ? <p className="note">{say('Your wallet asks {n} times, once for each payment.', { n: r.asks })}</p> : null}
      {r?.must.length ? (
        <div className="s-must nodrag">
          {r.must.map((m) => (
            <label key={m.id} className="check">
              <input type="checkbox" checked={s.given.includes(m.id)} onChange={(e) => s.agree(m.id, e.target.checked)} />
              {mustSays(m, r.to, speech)}
            </label>
          ))}
        </div>
      ) : null}
      <div className="hold-box nodrag">
        {s.cut ? (
          <WalletCut words={s.cut} />
        ) : s.before[0] ? (
          <div className="pay-before">
            <button type="button" className="go" onClick={() => open({ k: 'paid', id: s.before[0]!.id }, at)}>
              {say('Check it')}
            </button>
            <button type="button" className="press" onClick={() => s.agree('pay anyway', true)}>
              {say('Pay again anyway')}
            </button>
          </div>
        ) : s.no && s.step ? (
          <button type="button" className="go" onClick={() => void s.step!.start()}>
            {s.step.words}
          </button>
        ) : (
          <>
            <WalletAsking />
            <Hold
              thumb
              off={!s.ready || s.state !== 'read'}
              unsent={s.state === 'read' && !s.missing ? unsent : undefined}
              why={s.missing ? say('Accept the line above first.') : undefined}
              go={s.go}
            >
              {say(
                s.state === 'sending' && asks
                  ? ASKED
                  : s.state === 'read'
                    ? draft.do === 'link'
                      ? 'Hold to make the link'
                      : 'Hold to pay'
                    : GOING[s.state],
              )}
            </Hold>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one thing between people
export function PhonePaid(p: { id: string; at: number }): JSX.Element {
  const x = usePayItem(p.id);
  return (
    <InShop is={spokenThere(x)}>
      <Paid {...p} />
    </InShop>
  );
}
function Paid({ id, at }: { id: string; at: number }): JSX.Element {
  const plug = usePlug(),
    x = usePayItem(id),
    open = useOpens(),
    a = useAct(),
    speech = useSpeech(),
    { say, money } = speech,
    [no, sayNo] = useState(false);
  if (!x) return <p className="words">{say(x === null ? 'This isn’t here any more.' : 'Reading it.')}</p>;
  const says = saysOf(x, speech),
    [state, tone] = x.way === 'out' && (x.kind === 'ask' || x.kind === 'bill') ? answerOf(x) : stateOf(x, speech),
    means = meansOf(x, speech);
  return (
    <div className="sure pay-item">
      <div className="s-head">
        {x.kind === 'link' && !x.who ? <Sign of="link" /> : x.kind === 'bill' ? <Sign of="people" /> : <Face of={x.who} />}
        <span>
          <b>{says.title}</b>
          <small>{[x.kind === 'bill' ? null : x.note, speech.date(dayOf(x.at), x.at)].filter(Boolean).join(' · ')}</small>
        </span>
      </div>
      <div className="pay-sum">
        <b>{x.kind === 'bill' ? sum(x.got ?? '0') : money(sum(x.amount))}</b>
        <span className={`pay-state ${says.tone}`}>
          {x.kind === 'bill' ? `of ${sum(owedOf(x))} is in` : needsMe(x) ? 'They ask for this' : state}
        </span>
      </div>
      {x.kind === 'bill' ? <BillBar x={x} /> : null}
      {means ? <p className={`note${tone === 'doubt' ? ' warn' : ''}`}>{means}</p> : null}
      {namesNow(x, speech).map((words) => (
        <p key={words} className="note">
          {words}
        </p>
      ))}
      {x.kind === 'bill' ? <Parts x={x} a={a} /> : null}
      {x.kind === 'repeat' && x.each ? (
        <ol className="pay-each">
          {x.each.map((e) => (
            <li key={e.at} className={stateOf(e)[1]}>
              <span>{fullDay(e.at)}</span>
              <b>{stateOf(e)[0]}</b>
            </li>
          ))}
        </ol>
      ) : null}
      {x.kind === 'link' && x.way === 'out' && x.state === 'waits' ? <LinkOf x={x} /> : null}
      {x.reminded && x.way === 'out' && x.state === 'asked' && x.reminded.times ? (
        <p className="note">
          Reminded {x.reminded.times === 1 ? 'once' : `${x.reminded.times} times`}
          {x.reminded.next ? `, again from ${fullDay(x.reminded.next)}` : ', and that was the last time'}
        </p>
      ) : null}
      {a.bad ? (
        <p className="note warn" role="alert">
          {a.bad}
        </p>
      ) : null}
      {no ? (
        <div className="pay-no" role="group" aria-label="Say no">
          <p>{whoSees(x)} only sees that you said no. You don’t have to say why.</p>
          <button
            type="button"
            className="press"
            disabled={!!a.busy}
            onClick={() => void a.act(x.id, 'no').then((ok) => ok && sayNo(false))}
          >
            Say no
          </button>
          {x.may.includes('no for good') ? (
            <button
              type="button"
              className="press"
              disabled={!!a.busy}
              onClick={() => void a.act(x.id, 'no for good').then((ok) => ok && sayNo(false))}
            >
              No, and no more asking
            </button>
          ) : null}
        </div>
      ) : null}
      {x.may.includes('again') ? (
        <div className="hold-box nodrag">
          <Hold thumb off={!!a.busy} go={() => void a.act(x.id, 'again')}>
            {say(a.busy ? GOING.sending : 'Hold to try it again')}
          </Hold>
        </div>
      ) : null}
      <div className="pay-acts nodrag">
        {x.may.includes('no') && !no ? (
          <button type="button" className="press" onClick={() => sayNo(true)}>
            {say('Say no')}
          </button>
        ) : null}
        {(['remind', 'hurry', 'take back', 'stop', 'drop'] as const)
          .filter((k) => x.may.includes(k) && (k !== 'remind' || (x.reminded?.next ?? 0) <= Date.now()))
          .map((k) => (
            <button
              key={k}
              type="button"
              className="press"
              disabled={!!a.busy}
              onClick={() => void a.act(x.id, k).then((ok) => ok && k === 'drop' && open(null, at - 1))}
            >
              {say(a.busy === `${x.id} ${k}` ? 'One moment' : doesOf(x, k))}
            </button>
          ))}
        {x.proof ? (
          <a className="press" href={x.proof} target="_blank" rel="noreferrer">
            {say('See it on the network')}
          </a>
        ) : null}
        {x.kind === 'payment' && x.final && x.who && !x.may.length ? (
          <button
            type="button"
            className="press"
            onClick={() =>
              open(
                {
                  k: 'pay',
                  who: [x.who!],
                  ...(x.supplier ? { supplier: plug.mode === 'practice' ? 'simulated' : 'real' } : {}),
                },
                at,
              )
            }
          >
            {say('Pay {name} again', { name: nameOf(x.who) })}
          </button>
        ) : null}
        {needsMe(x) || x.may.includes('finish') ? (
          <button type="button" className="go" onClick={() => open({ k: 'surepay', draft: { do: 'answer', item: x.id } }, at)}>
            {say(x.heldBack ? 'Pay {amount} now' : 'Pay {amount}', { amount: money(short(x.amount)) })}
          </button>
        ) : null}
      </div>
    </div>
  );
}
/** Who has paid and who hasn't, those who haven't first. */
function Parts({ x, a }: { x: PayItem; a: ReturnType<typeof useAct> }): JSX.Element {
  const all = [...(x.parts ?? [])].sort((p, q) => Number(hasPaid(p)) - Number(hasPaid(q)));
  return (
    <div className="facts pay-parts">
      {all.map((p) => {
        const [words, tone] = answerOf(p),
          again = p.may.includes('remind') && (p.reminded?.next ?? 0) <= Date.now();
        return (
          <div key={p.id} className="fct">
            <Face of={p.who} state={hasPaid(p) ? 'good' : undefined} />
            <span>
              {withOf(p)}
              <small className={tone}>
                {p.reminded?.times && p.state === 'asked'
                  ? `Reminded ${p.reminded.times === 1 ? 'once' : `${p.reminded.times} times`}`
                  : words}
              </small>
            </span>
            {again ? (
              <button type="button" className="press" disabled={!!a.busy} onClick={() => void a.act(p.id, 'remind')}>
                Remind
              </button>
            ) : p.may.includes('take back') && !again ? (
              <button type="button" className="press" disabled={!!a.busy} onClick={() => void a.act(p.id, 'take back')}>
                Let it go
              </button>
            ) : null}
            <b>{sum(p.amount)}</b>
          </div>
        );
      })}
      {x.mine && cmp(x.mine, '0') > 0 ? (
        <div className="fct">
          <span className="pay-face" aria-hidden>
            You
          </span>
          <span>Your part</span>
          <b>{sum(x.mine)}</b>
        </div>
      ) : null}
    </div>
  );
}
/** The link itself: whoever has it can collect the money, so it is handed on and never shown in full. */
function LinkOf({ x }: { x: PayItem }): JSX.Element {
  const [copied, copy] = useState(false),
    { say } = useSpeech(),
    url = x.url;
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(copy, 2000, false);
    return () => clearTimeout(t);
  }, [copied]);
  if (!url)
    return (
      <p className="note">{say('The link itself is only in the browser it was made in. You can still take the money back from here.')}</p>
    );
  const shares = typeof navigator.share === 'function';
  return (
    <div className="pay-link">
      <span>{url.replace(/^https?:\/\//, '').replace(/#.*$/, '#…')}</span>
      <button type="button" className="press" onClick={() => void navigator.clipboard.writeText(url).then(() => copy(true))}>
        {say(copied ? 'Copied' : 'Copy')}
      </button>
      {shares ? (
        <button type="button" className="press" onClick={() => void navigator.share({ url }).catch(() => undefined)}>
          {say('Send it')}
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- a link that came
export const PhoneCollect = (p: { at: number }): JSX.Element => (
  <InShop is>
    <Collect {...p} />
  </InShop>
);
function Collect({ at }: { at: number }): JSX.Element {
  const { say, money } = useSpeech(),
    open = useOpens(),
    c = useCollect((id) => afterLift(() => open({ k: 'paid', id }, at)));
  return (
    <div className="sure pay-item">
      <SpeechSwitch />
      <div className="s-head">
        {c.who ? <Face of={c.who} /> : <Sign of="link" />}
        <span>
          <b>{c.title}</b>
          <small>{c.x?.note ?? say('By link')}</small>
        </span>
      </div>
      {c.x ? (
        <div className="pay-sum">
          <b>{money(sum(c.x.amount))}</b>
        </div>
      ) : null}
      {c.says ? (
        <p className="note warn" role="status">
          {c.says}
        </p>
      ) : (
        <p className="note">{say(COLLECTS)}</p>
      )}
      {c.press ? (
        <div className="pay-acts nodrag">
          <button type="button" className="go" disabled={c.busy} onClick={() => (c.step ? void c.step.start() : c.go())}>
            {c.press}
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- in the Money room and on Home
/** What waits for an answer, what still goes on, and the faces they pay. */
export function PhonePeople({ address }: { /** The way to an address outside, which stays. */ address: ReactNode }): JSX.Element {
  const pay = usePlug().pay!,
    open = useOpens(),
    room = usePayRoom(),
    people = useKnown(pay.people) ?? [],
    known = pay.items.read(),
    all = useBetween(pay),
    now = useKnown(pay.now),
    // What asks for an answer, what nobody can be sure of and what goes on stand there all. What is over fills up the rest.
    stands = all ? [...all.needs, ...all.unsure, ...all.on] : [],
    done = all ? all.done.slice(0, Math.max(0, 3 - all.unsure.length - all.on.length)) : [];
  return (
    <Pane className="people" label="People">
      <Title more={address}>People</Title>
      <div className="pay-three">
        {TABS.map(([way, w]) => (
          <button
            key={way}
            type="button"
            className={way === 'pay' ? 'press' : 'press quiet'}
            onClick={() => (way === 'pay' && room ? room() : open({ k: 'pay', way }, -1))}
          >
            {w}
          </button>
        ))}
      </div>
      {people.length ? (
        <div className="pay-faces nodrag">
          {people.slice(0, 12).map((p) => (
            <button key={keyOf(p)} type="button" onClick={() => open({ k: 'pay', who: [p] }, -1)}>
              <Face of={p} />
              <b>{p.handle}</b>
            </button>
          ))}
        </div>
      ) : null}
      <MyName className="words" go={(to) => open(to, -1)} />
      {now?.off ? <p className="words warn">{now.off}</p> : null}
      {known.is === 'unknown' ? <p className="words">Payments between people can’t be read right now. Everything else works.</p> : null}
      {[...stands, ...done].map((x) => (
        <PayLine key={x.id} x={x} />
      ))}
    </Pane>
  );
}
