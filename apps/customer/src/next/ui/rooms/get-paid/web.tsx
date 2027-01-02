/** A seller's web shop: what was ordered and paid there, the key that connects it, and the month as a file. */
import { useState, type JSX } from 'react';
import { useLive } from '../../../base/use-live.ts';
import { sum } from '../../../get-paid/words.ts';
import type { Shop, WebOrder } from '../../../plug/rooms/get-paid.ts';
import { Sign } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { keep } from '../../columns/paper.tsx';
import { known } from '../../columns/trail.ts';
import { PaysTo } from '../pays-to.tsx';
import { Copy, No, useGo, useHere } from './kit.tsx';
import { orderSays, timeOf } from './says.ts';

export function WebPage(): JSX.Element {
  const { engine, Box, to } = useHere(),
    read = useLive(engine.web.orders),
    orders = known(read)?.orders,
    shops = known(useLive(engine.web.shops))?.shops.filter((s) => s.endedAt === null);
  return (
    <div className="gr two gr-web">
      <div className="gr-col">
        <Box className="gr-main">
          <header className="gr-top">
            <button type="button" className="m-copy" onClick={() => to('')}>
              ← Get paid
            </button>
          </header>
          <h2 className="gr-asks">Online shop</h2>
          {orders === undefined ? <p className="rk-note">{read.is === 'unknown' ? read.why : 'Loading orders'}</p> : null}
          {orders?.length === 0 ? <p className="rk-note">Orders from your online shop appear here, paid and unpaid.</p> : null}
          {orders?.length ? (
            <div className="gr-orders">
              {orders.map((o) => (
                <OrderRow
                  key={`${o.shop.id} ${o.order}`}
                  order={o}
                  shop={(shops?.length ?? 0) > 1}
                  {...(o.payment === null ? {} : { press: () => to(`paid-${o.code}.${o.payment}`) })}
                />
              ))}
            </div>
          ) : null}
        </Box>
      </div>
      <div className="gr-col">
        <Files />
        {shops?.map((s) => (
          <Connected key={s.id} shop={s} />
        ))}
        {shops === undefined ? null : <Connect first={shops.length === 0} />}
      </div>
    </div>
  );
}
function OrderRow({ order: o, shop, press }: { order: WebOrder; shop: boolean; press?: () => void }): JSX.Element {
  const isIn = o.state === 'paid' || o.state === 'received',
    gone = o.state === 'over' || (isIn && o.givenBack === o.received);
  return (
    <button type="button" className="gr-row" disabled={!press} onClick={press}>
      <i className="rk-dot" aria-hidden>
        <Sign of={isIn ? 'in' : 'clock'} />
      </i>
      <span>
        <b>{o.title}</b>
        <small>{[orderSays(o), shop ? o.shop.name : null].filter(Boolean).join(' · ')}</small>
      </span>
      <span className="much">
        <b className={gone ? 'none' : isIn ? 'in' : undefined}>{cash(o.amount)}</b>
        <small>{timeOf(o.paidAt ?? o.at)}</small>
      </span>
    </button>
  );
}
function Files(): JSX.Element {
  const { engine, Box } = useHere(),
    { busy, no, run } = useGo(),
    [said, say] = useState<string | null>(null),
    save = (month: 'this' | 'last'): void => {
      say(null);
      void run(() => engine.web.file(month)).then(
        (f) =>
          f &&
          void keep(Promise.resolve(f), () =>
            say(f.count === 0 ? 'Saved. Nothing came in that month.' : `Saved. Received ${sum(f.got)}, refunded ${sum(f.refunded)}.`),
          ),
      );
    };
  return (
    <Box title="For your accountant">
      <div className="gr-in">
        <p className="rk-note">Every payment and refund of the month, from your shop, links and till. Opens in any spreadsheet.</p>
        <div className="gr-does">
          <button type="button" className="press quiet" disabled={busy} onClick={() => save('this')}>
            Save this month
          </button>
          <button type="button" className="press quiet" disabled={busy} onClick={() => save('last')}>
            Save last month
          </button>
        </div>
        {said ? (
          <p className="rk-note" role="status">
            {said}
          </p>
        ) : null}
        <No words={no} />
      </div>
    </Box>
  );
}
function Connected({ shop }: { shop: Shop }): JSX.Element {
  const { engine, Box } = useHere(),
    { busy, no, run } = useGo(),
    [sure, ask] = useState(false);
  return (
    <Box title={shop.name}>
      <div className="gr-in">
        <dl className="gr-facts">
          <div>
            <dt>Shop</dt>
            <dd>{shop.site.replace(/^https?:\/\//, '')}</dd>
          </div>
          <div>
            <dt>Pays into</dt>
            <dd>{`${shop.wallet.slice(0, 6)}…${shop.wallet.slice(-4)}`}</dd>
          </div>
        </dl>
        {shop.hook === null ? <p className="rk-note">This shop checks for payments itself, every few minutes.</p> : null}
        {sure ? (
          <>
            <p className="rk-note">
              Your shop takes no new orders with this key. Open orders can still be paid, and you still get that money.
            </p>
            <div className="gr-does">
              <button type="button" className="press quiet" disabled={busy} onClick={() => ask(false)}>
                Keep connected
              </button>
              <button type="button" className="press quiet" disabled={busy} onClick={() => void run(() => engine.web.end(shop.id))}>
                {busy ? 'One moment' : 'Disconnect'}
              </button>
            </div>
          </>
        ) : (
          <button type="button" className="press quiet" onClick={() => ask(true)}>
            Disconnect
          </button>
        )}
        <No words={no} />
      </div>
    </Box>
  );
}
function Connect({ first }: { first: boolean }): JSX.Element {
  const { engine, Box } = useHere(),
    { busy, no, run } = useGo(),
    // Null: as the list says. A shop connected on another device closes an empty form, never one somebody is writing in.
    [on, open] = useState<true | null>(null),
    [opened, again] = useState(() => Date.now()),
    [name, setName] = useState(''),
    [site, setSite] = useState(''),
    // It lives on this page and nowhere else.
    [made, show] = useState<{ key: string; address: string; shop: Shop } | null>(null),
    ready = name.trim() !== '' && site.trim() !== '';
  if (made)
    return (
      <Box title="Set up your shop">
        <div className="gr-in">
          <p className="rk-note">In WordPress: Plugins, Add Plugin, Upload Plugin. Then WooCommerce: Settings, Payments, INTAFACED.</p>
          <Plugin />
          <p className="rk-note">Copy these three there. The key is shown only now.</p>
          <dl className="gr-facts gr-keys">
            <One name="Address" of={made.address} />
            <One name="Your wallet" of={made.shop.wallet} />
            <One name="Key" of={made.key} />
          </dl>
          {/* The shop refuses every other wallet than this one, so it is compared with the one that is open here. */}
          <PaysTo of={{ wallet: made.shop.wallet, amount: '0', kind: 'once' }} wallet={engine.wallet} />
          <button
            type="button"
            className="press quiet"
            onClick={() => {
              show(null);
              open(null);
              setName('');
              setSite('');
              again(Date.now());
            }}
          >
            Done
          </button>
        </div>
      </Box>
    );
  if (!on && !first && !name && !site)
    return (
      <Box>
        <button type="button" className="gr-row gr-way" onClick={() => open(true)}>
          <i className="rk-dot" aria-hidden>
            <Sign of="wallet" />
          </i>
          <span>
            <b>Connect another shop</b>
          </span>
          <Sign of="go" />
        </button>
      </Box>
    );
  return (
    <Box title="Connect your WooCommerce shop">
      <form
        className="gr-in"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void run(() => engine.web.connect({ opened, name: name.trim(), site })).then((done) => done && show(done));
        }}
      >
        <p className="rk-note">
          Customers pay into your wallet at checkout, and the order is marked paid automatically. Prices in US dollars.
        </p>
        <label className="rk-field">
          <input value={name} maxLength={60} aria-label="Shop name" placeholder="Shop name" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="rk-field">
          <input
            value={site}
            maxLength={200}
            inputMode="url"
            autoCapitalize="off"
            aria-label="Shop address"
            placeholder="https://shop.example"
            onChange={(e) => setSite(e.target.value)}
          />
        </label>
        <button type="submit" className="press" disabled={!ready || busy}>
          {busy ? 'One moment' : 'Connect'}
        </button>
        <No words={no} />
      </form>
    </Box>
  );
}
function Plugin(): JSX.Element {
  const { engine } = useHere(),
    [said, say] = useState('');
  return (
    <button type="button" className="press quiet" onClick={() => void keep(engine.web.plugin(), say)}>
      {said || 'Download the plugin'}
    </button>
  );
}
const One = ({ name, of }: { name: string; of: string }): JSX.Element => (
  <div>
    <dt>{name}</dt>
    <dd>
      <code>{of}</code>
      <Copy of={of} />
    </dd>
  </div>
);
