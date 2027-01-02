/** One thing somebody sells: its link first, then who is in, the group behind it, and what can be changed. */
import { useMemo, useState, type JSX } from 'react';
import { ChatWindow } from '../../../get-paid/chat.tsx';
import { CHAT, firstFree, PER, sum, when } from '../../../get-paid/words.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Chat, Morning, Offer } from '../../../plug/rooms/get-paid.ts';
import { known } from '../../columns/trail.ts';
import { useAmount } from '../../columns/which-number.tsx';
import { squareCode } from '../../you/qr.ts';
import { Letter, Sum } from '../family.tsx';
import { CameLoose, InAnotherCoin, useCameElse } from '../loose.tsx';
import { PaysTo } from '../pays-to.tsx';
import { billSays, LinesOf } from './invoice.tsx';
import { CameRow, Copy, No, useGo, useHere } from './kit.tsx';
import { IntoSays } from './paid-into.tsx';
import { isExample, memberSays } from './says.ts';

export function OfferPage({ offer: o, morning }: { offer: Offer; morning: Morning }): JSX.Element {
  const { engine, Box, to } = useHere(),
    url = engine.urlOf(o),
    came = morning.came.filter((c) => c.code === o.code),
    member = o.kind === 'member',
    open = o.state === 'open',
    bill = o.invoice,
    stands = bill ? billSays({ ...o, invoice: bill }, came) : null,
    // A paid one is done: its link takes nobody, so there is nothing left to end.
    change = o.state !== 'ended' && !bill?.paid ? <Change offer={o} /> : null;
  return (
    <div className={member ? 'gr' : 'gr two'}>
      <div className="gr-col">
        <Box className="gr-main">
          <header className="gr-top">
            <button type="button" className="m-copy" onClick={() => to('')}>
              ← Get paid
            </button>
          </header>
          <div className="gr-sum">
            <h2 translate="no">{o.title}</h2>
            <Sum>{sum(o.amount)}</Sum>
            <p className="rk-note">
              {bill ? `Invoice ${bill.number} for ${bill.to}` : o.every ? `${PER[o.every]} per member` : 'One-time payment'}
              {firstFree(o.freeDays)}
            </p>
            {stands === null ? null : <p className="rk-note">{stands}</p>}
          </div>
          {bill ? <LinesOf lines={bill.lines} /> : null}
          {o.state === 'ended' ? (
            <p className="rk-note">This link has ended. Nobody can join or pay, and nobody is charged any more.</p>
          ) : bill?.paid ? (
            <p className="rk-note">The link can’t be paid again.</p>
          ) : o.moved ? (
            <p className="rk-note">
              You’re paid into another wallet now, so this link can’t be paid any more, and it says so. Create a new one and send that.
            </p>
          ) : stands === 'Past due' ? (
            <>
              <p className="rk-note">The due date has passed, so this link can’t be paid any more. Create a new invoice to ask again.</p>
              <button type="button" className="press quiet" onClick={() => to('invoice')}>
                New invoice
              </button>
            </>
          ) : (
            <>
              <Link
                url={url}
                {...(bill ? { says: 'Send it to your customer. Anyone with the link can read the invoice and pay it, once.' } : {})}
              />
              <PaysTo of={o} wallet={engine.wallet} />
              {morning.paidInto ? <IntoSays into={morning.paidInto} /> : null}
            </>
          )}
          {o.state === 'closed' ? <p className="rk-note">Closed to new members. Current members keep their access.</p> : null}
          {open && morning.practice && isExample(o) ? <People offer={o} /> : null}
        </Box>
      </div>
      <div className="gr-col">
        {member ? <Members offer={o} /> : null}
        {came.length > 0 || !member ? (
          <Box title="Payments since yesterday" className="gr-list">
            {came.length > 0 ? null : o.got === '0' ? (
              <p className="rk-note">No payments yet. New ones appear here within seconds.</p>
            ) : (
              <p className="rk-note">None since yesterday. {sum(o.got)} received before that.</p>
            )}
            {came.map((c) => (
              <CameRow key={c.id} came={c} offers={morning.offers} press={() => to(`paid-${c.code}.${c.id}`)} />
            ))}
          </Box>
        ) : null}
        <ByHand code={o.code} />
        {member ? null : change}
      </div>
      {member ? (
        <div className="gr-col">
          {o.state !== 'ended' ? (
            <>
              <TheGroup offer={o} groups={morning.groups} chats={morning.chats} practice={morning.practice} />
              <Bring offer={o} />
            </>
          ) : null}
          {change}
        </div>
      ) : null}
    </div>
  );
}
/** `title`: of a sale, where the page isn't its own. */
export function ByHand({ code, title }: { code: string; title?: string }): JSX.Element | null {
  const { engine, Box, to, money } = useHere(),
    sale = known(useLive(engine.sale(code))),
    others = useCameElse(sale?.offer, engine.wallet);
  return sale && (sale.loose?.length || others.length) ? (
    <Box {...(title === undefined ? {} : { title, more: sum(sale.offer.amount), className: 'gr-hand' })}>
      <div className={title === undefined ? 'gr-in alone' : 'gr-in'}>
        <CameLoose of={sale} take={engine.byHand} stray={(id) => to(`paid-${code}.${id}`)} />
        <InAnotherCoin all={others} opens={money} />
      </div>
    </Box>
  ) : null;
}
/** The link, as a code to scan and to copy. */
export function Link({
  url,
  says = 'Share it, add it to your profile or let someone scan the code. The link never changes.',
}: {
  url: string;
  says?: string;
}): JSX.Element {
  const rows = useMemo(() => squareCode(url), [url]);
  return (
    <div className="gr-link">
      {rows ? <Square rows={rows} /> : null}
      <div>
        <code>{url.replace(/^https?:\/\//, '')}</code>
        <p className="rk-note">{says}</p>
        <div className="gr-few">
          <Copy of={url} words="Copy link" />
          <a className="m-copy" href={url} target="_blank" rel="noreferrer">
            Open payment page
          </a>
        </div>
      </div>
    </div>
  );
}
type Rows = NonNullable<ReturnType<typeof squareCode>>;
/** Dark on light whatever the room looks like: a camera reads nothing else for certain. */
function Square({ rows }: { rows: Rows }): JSX.Element {
  const size = rows.length + 4;
  return (
    <svg className="gr-code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Payment link as a QR code" shapeRendering="crispEdges">
      <path d={rows.map((row, y) => Array.from(row, (dark, x) => (dark ? `M${x + 2} ${y + 2}h1v1h-1z` : '')).join('')).join('')} />
    </svg>
  );
}
/** Where the money isn't real: made-up people who come by the link of the example, and by no other. */
function People({ offer }: { offer: Offer }): JSX.Element {
  const { engine } = useHere(),
    { busy, no, run } = useGo(),
    [came, say] = useState<number | null>(null);
  return (
    <div className="gr-try">
      <p className="rk-note">
        {came === null ? 'Made-up people buy it, join the group and appear in your list.' : `${came} made-up people are joining.`}
      </p>
      <button
        type="button"
        className="m-copy"
        disabled={busy}
        onClick={() => void run(() => engine.practice.people(offer.id)).then((n) => n !== null && say(n))}
      >
        {busy ? 'One moment' : 'Add made-up people'}
      </button>
      <No words={no} />
    </div>
  );
}
function Members({ offer }: { offer: Offer }): JSX.Element {
  const { engine, Box } = useHere(),
    now = useLive(engine.members(offer.id)),
    { busy, no, run } = useGo(),
    [sure, ask] = useState<string | null>(null),
    all = known(now);
  return (
    <Box
      title="Members"
      more={all && all.length > 0 ? String(all.filter((m) => m.state !== 'over').length) : undefined}
      className="gr-list"
    >
      {all === null ? <p className="rk-note">{now.is === 'unknown' ? now.why : 'Loading members'}</p> : null}
      {all?.length === 0 ? (
        <p className="rk-note">No members yet. Everyone who pays by your link appears here with their paid-until date.</p>
      ) : null}
      {all?.map((m) => {
        const over = m.state === 'over';
        return (
          <div key={m.id} className="gr-row">
            <Letter of={m.name} dim={over || m.invite !== null} />
            <span>
              <b className={over ? 'dim' : ''}>{m.name}</b>
              <small>{memberSays(m, offer.every)}</small>
            </span>
            {m.invite !== null ? (
              <Copy of={engine.urlOf(offer, m.invite)} words="Copy invite link" />
            ) : m.brought && !over && sure !== m.id && !m.payments.some((p) => p.state === 'arrived' || p.state === 'paid') ? (
              <button type="button" className="m-copy" disabled={busy} onClick={() => ask(m.id)}>
                Not them?
              </button>
            ) : null}
            {sure === m.id ? (
              <span className="gr-sure">
                <small>
                  Did someone else join with {m.name}’s link? A new link removes them, and {m.name} can join with it.
                </small>
                <button type="button" className="press quiet" onClick={() => ask(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="press"
                  disabled={busy}
                  onClick={() => void run(() => engine.inviteAgain(offer.id, m.id)).then(() => ask(null))}
                >
                  {busy ? 'One moment' : 'New link'}
                </button>
              </span>
            ) : null}
          </div>
        );
      })}
      <No words={no} />
    </Box>
  );
}
type GroupProps = { offer: Offer } & Pick<Morning, 'groups' | 'chats' | 'practice'>;
function TheGroup({ offer, groups, chats, practice }: GroupProps): JSX.Element {
  const { engine, Box } = useHere(),
    { busy, no, run } = useGo(),
    [opened] = useState(() => Date.now()),
    [chat, enter] = useState<string | null>(null),
    group = offer.group,
    ready = groups.filter((g) => g.state === 'ready'),
    connect = async (to: Chat): Promise<void> => {
      const made = await run(() => engine.connect(to, opened));
      if (made) await run(() => engine.change(offer.id, { group: made.id }));
    };
  if (chat !== null)
    return (
      <Box className="gr-chat">
        <ChatWindow
          call={async (what) => {
            const said = await engine.practice.chat(chat, what);
            return 'done' in said ? said.done : { no: said.words };
          }}
          moved={() => undefined}
          close={() => enter(null)}
        />
      </Box>
    );
  return (
    <Box title="Group access">
      <div className="gr-in">
        {group === null ? (
          <>
            <p className="rk-note">
              Our bot adds paying members to your Telegram group or Discord server and removes them when their membership ends. Nobody is
              charged before they’ve joined.
            </p>
            {ready.map((g) => (
              <button
                key={g.id}
                type="button"
                className="press quiet"
                disabled={busy}
                onClick={() => void run(() => engine.change(offer.id, { group: g.id }))}
              >
                {g.title ?? 'Your group'}
              </button>
            ))}
            {chats.map((c) => (
              <button key={c} type="button" className="press quiet" disabled={busy} onClick={() => void connect(c)}>
                {busy ? 'One moment' : ready.length > 0 ? `Connect another ${CHAT[c]} group` : `Connect ${CHAT[c]}`}
              </button>
            ))}
          </>
        ) : (
          <>
            <p>
              <b>{group.title ?? CHAT[group.chat]}</b>
            </p>
            <p className={group.state === 'trouble' ? 'rk-warn' : 'rk-note'}>
              {group.state === 'ready'
                ? group.chat === 'discord'
                  ? 'Our bot is connected. Paying members get the role Members, which opens the channel #members. You can give the role access to other channels.'
                  : 'Our bot is connected and manages access.'
                : group.state === 'trouble'
                  ? `${group.says ?? 'Our bot isn’t working there.'} Nobody is charged meanwhile.`
                  : group.chat === 'discord'
                    ? 'One step left: add our bot to your server. It creates a role and a channel for your members.'
                    : 'One step left: add our bot to your group and allow it to invite and remove members.'}
            </p>
            {group.door !== null ? (
              <button
                type="button"
                className="press"
                onClick={() => (practice ? enter(group.door) : window.open(group.door!, '_blank', 'noopener'))}
              >
                Add bot
              </button>
            ) : null}
          </>
        )}
        <No words={no} />
      </div>
    </Box>
  );
}
const DAY = 86_400_000;
/** One a line: a name, and the day until which they have paid elsewhere. */
function broughtBy(text: string): { people: { name: string; paidUntil: number }[]; bad: string | null } {
  const people: { name: string; paidUntil: number }[] = [];
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (line === '') continue;
    const [, name = '', year, month, day] = /^(.+?)[\s,;]+(\d{4})-(\d{2})-(\d{2})$/.exec(line) ?? [],
      // Until that day is over, where the leader lives. Its last second, so that it reads as the day they typed.
      until = new Date(Number(year), Number(month) - 1, Number(day) + 1).getTime() - 1000;
    if (name === '' || !Number.isFinite(until) || new Date(until - DAY / 2).getDate() !== Number(day)) return { people, bad: line };
    people.push({ name, paidUntil: until });
  }
  return { people, bad: null };
}
function Bring({ offer }: { offer: Offer }): JSX.Element {
  const { engine, Box } = useHere(),
    { busy, no, run } = useGo(),
    [on, open] = useState(false),
    [text, type] = useState(''),
    { people, bad } = broughtBy(text);
  if (!on)
    return (
      <Box title="Existing members">
        <div className="gr-in">
          <p className="rk-note">
            Each member gets a personal link. Once they authorize payments, they keep access until the date they’ve paid you for, and pay
            here from then on.
          </p>
          <button type="button" className="press quiet" onClick={() => open(true)}>
            Import members
          </button>
        </div>
      </Box>
    );
  return (
    <Box title="Existing members">
      <form
        className="gr-in"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => engine.bring(offer.id, people)).then((all) => all && (type(''), open(false)));
        }}
      >
        <textarea
          rows={5}
          value={text}
          placeholder={'@tom 2027-01-31\n@ana 2027-02-14'}
          aria-label="One per line: name and paid-until date"
          onChange={(e) => type(e.target.value)}
        />
        <p className={bad === null ? 'rk-note' : 'rk-warn'}>
          {bad !== null
            ? `No valid date in this line: “${bad.slice(0, 40)}”`
            : 'One per line: name and paid-until date. Each member gets a personal link.'}
        </p>
        <div className="gr-does">
          <button type="button" className="press quiet" onClick={() => open(false)}>
            Cancel
          </button>
          <button type="submit" className="press" disabled={busy || bad !== null || people.length === 0}>
            {busy ? 'One moment' : people.length === 1 ? 'Import 1 member' : `Import ${people.length} members`}
          </button>
        </div>
        <No words={no} />
      </form>
    </Box>
  );
}
function Change({ offer: o }: { offer: Offer }): JSX.Element {
  const { engine, Box } = useHere(),
    { busy, no, run } = useGo(),
    [does, begin] = useState<'price' | 'end' | null>(null),
    [price, type] = useState(o.amount),
    { field, which } = useAmount(price, type),
    amount = /^\d{1,9}(\.\d{1,6})?$/.test(price) && !/^0+(\.0+)?$/.test(price) ? price : null,
    member = o.kind === 'member',
    leave = (words: string): JSX.Element => (
      <button type="button" className="press quiet" onClick={() => begin(null)}>
        {words}
      </button>
    );
  return (
    <Box title="Manage link" more={`Created ${when(o.createdAt)}`}>
      <div className="gr-in">
        {does === null ? (
          <div className="gr-few">
            {o.kind === 'invoice' || o.kind === 'sale' ? null : (
              <button type="button" className="m-copy" onClick={() => (type(o.amount), begin('price'))}>
                Change price
              </button>
            )}
            {member ? (
              <button
                type="button"
                className="m-copy"
                disabled={busy}
                onClick={() => void run(() => engine.change(o.id, { state: o.state === 'open' ? 'closed' : 'open' }))}
              >
                {o.state === 'open' ? 'Stop new members' : 'Accept new members'}
              </button>
            ) : null}
            <button type="button" className="m-copy" onClick={() => begin('end')}>
              End link
            </button>
          </div>
        ) : does === 'price' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (amount) void run(() => engine.change(o.id, { amount })).then((done) => done && begin(null));
            }}
          >
            <label className="rk-field">
              <span>$</span>
              <input {...field} aria-label="New price" />
            </label>
            {which}
            <p className="rk-note">
              {member
                ? 'A lower price applies to everyone, and members are asked to authorize it. A higher price applies only to new members.'
                : 'Applies to payments from now on.'}
            </p>
            <div className="gr-does">
              {leave('Cancel')}
              <button type="submit" className="press" disabled={busy || amount === null}>
                {busy ? 'One moment' : 'Save price'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className="rk-note">
              {member
                ? 'Nobody is charged any more, and members keep access until their paid-until date. This can’t be undone.'
                : 'The link stops accepting payments. This can’t be undone.'}
            </p>
            <div className="gr-does">
              {leave('Keep link')}
              <button
                type="button"
                className="press"
                disabled={busy}
                onClick={() => void run(() => engine.change(o.id, { state: 'ended' }))}
              >
                {busy ? 'One moment' : 'End link'}
              </button>
            </div>
          </>
        )}
        <No words={no} />
      </div>
    </Box>
  );
}
