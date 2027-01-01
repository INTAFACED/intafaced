/** Pay on the phone: the line and the people first. Forms and reviews are the sheets every room of the phone has. */
import { useEffect, useRef, useSyncExternalStore, type JSX } from 'react';
import type { PayPart } from '../../../plug/rooms/pay.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { Hold } from '../../glass/hold.tsx';
import { usePay } from '../../pay/here.ts';
import { useBetween } from '../../pay/all-between.ts';
import { PayLine } from '../../pay/lines.tsx';
import { MyCode } from '../../pay/my-code.tsx';
import { useOpens } from '../../phone/opens.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { sum } from '../../pay/words.ts';
import { GoesOut, useDue } from './next.tsx';
import { usePrepared } from './prepared.ts';
import { AtShop, Bill, Examples, Line, People, useHasCard, Ways, type Begins } from './parts.tsx';
import { Invoice } from './invoice.tsx';
import './pay.css';

export function PayPhone(props: ScreenProps<PayPart>): JSX.Element {
  const { owner } = props.engine.card,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  return user ? <Yours key={user} {...props} /> : <Outside door={props.door} />;
}
function Yours({ engine, at, to }: ScreenProps<PayPart>): JSX.Element {
  const pay = usePay(),
    open = useOpens(),
    card = useHasCard(),
    people = useKnown(usePlug().pay?.people),
    between = useBetween(usePlug().pay),
    due = useDue(between ? between.on : null),
    [kind, id] = at.split('/'),
    begins: Begins = {
      people: (asked) => open({ k: 'pay', ...asked }, -1),
      address: (address) => open({ k: 'send', to: address, name: null }, -1),
      bill: (one) => to(`bill/${one}`),
      bring: (page) => open(page, -1),
    },
    asked = useRef(''),
    begin = useRef(begins);
  // Somebody's own code was scanned: the form that pays them opens once, and nothing goes by that.
  useEffect(() => {
    begin.current = begins;
  });
  useEffect(() => {
    if (kind !== 'to' || !id || !pay || asked.current === id) return;
    asked.current = id;
    begin.current.people({ names: [id] });
  }, [kind, id, pay]);
  const prepared = usePrepared(kind === 'ai' && id ? id : null, (page) => open(page, -1));
  if (kind === 'invoice' && id)
    return (
      <Pane className="py-main" label="Pay an invoice">
        <Invoice key={id} activity={() => open({ k: 'activity' }, -1)} engine={engine} id={id} back={() => to('')} />
      </Pane>
    );
  if (kind === 'bill' && id)
    return (
      <Pane className="py-main" label="A bill">
        <Bill
          engine={engine}
          id={id}
          back={() => to('')}
          hold={({ off, go, words }) => (
            <Hold off={off} go={go} thumb>
              {words}
            </Hold>
          )}
        />
      </Pane>
    );
  return (
    <div className="pyp">
      <Pane className="py-main" label="Pay">
        {prepared ? (
          <p className="rk-warn" role="alert">
            {prepared}
          </p>
        ) : null}
        <Line engine={engine} begins={begins} figure={!!pay}>
          {!pay ? (
            <p className="rk-note">People can’t be paid by name right now. An address or a link still works.</p>
          ) : people?.length ? (
            <People begins={begins} most={8} />
          ) : people ? (
            <Examples />
          ) : null}
        </Line>
      </Pane>
      {pay && people && !people.length ? (
        <Pane label="How others pay you">
          <div className="ttl">
            <h2>How others pay you</h2>
          </div>
          <MyCode says="Say it to them, or let them scan this." go={(page) => open(page, -1)} />
        </Pane>
      ) : null}
      {pay ? <Between /> : null}
      {pay && due ? (
        <Pane className="py-next" label={due.title}>
          <div className="ttl">
            <h2>{due.title}</h2>
            {due.sum === null ? null : <span>{sum(due.sum)}</span>}
          </div>
          <GoesOut due={due} opens={(one) => open({ k: 'paid', id: one })} />
        </Pane>
      ) : null}
      {card ? (
        <Pane className="py-shop-pane" label="At a shop">
          <AtShop engine={engine} />
        </Pane>
      ) : null}
      {pay ? (
        <Pane label="Also between people">
          <div className="ttl">
            <h2>Also between people</h2>
          </div>
          <Ways begins={begins} bank={engine.bank} invoice={(invoiceId) => to('invoice/' + invoiceId)} />
        </Pane>
      ) : null}
    </div>
  );
}
const FEW = 5;
function Between(): JSX.Element | null {
  const pay = usePlug().pay!,
    said = pay.items.read(),
    all = useBetween(pay),
    // What asks for an answer, what nobody can be sure of and what goes on stand there all. What is over fills up the rest.
    stands = all ? [...all.needs, ...all.unsure, ...all.on] : [],
    shown = all ? [...stands, ...all.done.slice(0, Math.max(0, FEW - stands.length))] : [];
  if (said.is !== 'unknown' && !shown.length) return null;
  return (
    <Pane className="people" label="Between you and others">
      <div className="ttl">
        <h2>Between you and others</h2>
      </div>
      {said.is === 'unknown' ? <p className="words">This can’t be read right now. Everything else works.</p> : null}
      {shown.map((x) => (
        <PayLine key={x.id} x={x} />
      ))}
    </Pane>
  );
}
function Outside({ door }: { door(): void }): JSX.Element {
  return (
    <Pane className="py-main" label="Pay">
      <h2 className="py-says">Pay a friend, a wallet or a shop, all from one line.</h2>
      <Examples />
      <button type="button" className="press" onClick={door}>
        Sign in to pay
      </button>
    </Pane>
  );
}
