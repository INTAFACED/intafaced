/** One thing somebody sells: its link first, then who is in, the group behind it, and what can be changed. */
import { useMemo, useState, type JSX } from 'react';
import { ChatWindow } from '../../../get-paid/chat.tsx';
import { CHAT, PER, sum, when } from '../../../get-paid/words.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Chat, Morning, Offer } from '../../../plug/rooms/get-paid.ts';
import { known } from '../../columns/trail.ts';
import { squareCode } from '../../you/qr.ts';
import { Letter, Sum } from '../family.tsx';
import { CameRow, Copy, No, useGo, useHere } from './kit.tsx';
import { isExample, memberSays } from './says.ts';

export function OfferPage({ offer: o, morning }: { offer: Offer; morning: Morning }): JSX.Element {
  const { engine, Box, to } = useHere(),
    url = engine.urlOf(o.code),
    came = morning.came.filter((c) => c.code === o.code),
    member = o.kind === 'member',
    open = o.state === 'open';
  const change = o.state !== 'ended' ? <Change offer={o} /> : null;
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
            <h2>{o.title}</h2>
            <Sum>{sum(o.amount)}</Sum>
            <p className="rk-note">
              {o.every ? `${PER[o.every]} from each member` : 'Once from each'}
              {o.freeDays > 0 ? `, the first ${o.freeDays} days free` : ''}
            </p>
          </div>
          {o.state === 'ended' ? (
            <p className="rk-note">This has ended. Its link takes nobody, and nobody is charged for it any more.</p>
          ) : (
            <Link url={url} />
          )}
          {o.state === 'closed' ? <p className="rk-note">Its link takes nobody new. Whoever is a member stays one.</p> : null}
          {open && morning.practice && isExample(o) ? <People offer={o} /> : null}
        </Box>
      </div>
      <div className="gr-col">
        {member ? <Members offer={o} /> : null}
        {came.length > 0 || !member ? (
          <Box title="What came in since yesterday" className="gr-list">
            {came.length > 0 ? null : o.got === '0' ? (
              <p className="rk-note">Nobody has paid yet. It stands here seconds after somebody does.</p>
            ) : (
              <p className="rk-note">Nothing since yesterday. {sum(o.got)} came before that.</p>
            )}
            {came.map((c) => (
              <CameRow key={c.id} came={c} press={() => to(`paid-${c.code}.${c.id}`)} />
            ))}
          </Box>
        ) : null}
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
/** The link, as a code to scan and to copy. */
export function Link({ url }: { url: string }): JSX.Element {
  const rows = useMemo(() => squareCode(url), [url]);
  return (
    <div className="gr-link">
      {rows ? <Square rows={rows} /> : null}
      <div>
        <code>{url.replace(/^https?:\/\//, '')}</code>
        <p className="rk-note">Send it, put it in your profile, or let somebody scan it. It stays the same.</p>
        <div className="gr-few">
          <Copy of={url} words="Copy the link" />
          <a className="m-copy" href={url} target="_blank" rel="noreferrer">
            See what they see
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
    <svg className="gr-code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="The link as a code to scan" shapeRendering="crispEdges">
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
        {came === null
          ? 'Made-up people buy it, get into the group and stand in your list.'
          : `${came} made-up people are on their way. Watch them arrive.`}
      </p>
      <button
        type="button"
        className="m-copy"
        disabled={busy}
        onClick={() => void run(() => engine.practice.people(offer.id)).then((n) => n !== null && say(n))}
      >
        {busy ? 'One moment' : 'Let them in'}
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
      {all === null ? <p className="rk-note">{now.is === 'unknown' ? now.why : 'Reading who is in'}</p> : null}
      {all?.length === 0 ? (
        <p className="rk-note">Nobody yet. Whoever pays by your link stands here, with the day they have paid until.</p>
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
              <Copy of={engine.urlOf(offer.code, m.invite)} words="Their link" />
            ) : m.brought && !over && sure !== m.id && !m.payments.some((p) => p.state === 'arrived' || p.state === 'paid') ? (
              <button type="button" className="m-copy" disabled={busy} onClick={() => ask(m.id)}>
                Not them?
              </button>
            ) : null}
            {sure === m.id ? (
              <span className="gr-sure">
                <small>
                  Somebody else signed with the link of {m.name}? A new link puts them out, and {m.name} comes by it.
                </small>
                <button type="button" className="press quiet" onClick={() => ask(null)}>
                  Leave it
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
    <Box title="The group it opens">
      <div className="gr-in">
        {group === null ? (
          <>
            <p className="rk-note">
              Our bot lets whoever paid into your Telegram group or your Discord server, and shuts it to them when their time is over.
              Nobody is charged before they are in.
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
                {busy ? 'One moment' : ready.length > 0 ? `Another one in ${CHAT[c]}` : `Connect ${CHAT[c]}`}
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
                  ? 'Our bot is in and keeps the door. Whoever pays gets the role Members, which opens the room #members. Let it open any other room you like.'
                  : 'Our bot is in and keeps the door.'
                : group.state === 'trouble'
                  ? `${group.says ?? 'Our bot can’t work there.'} Nobody is charged meanwhile.`
                  : group.chat === 'discord'
                    ? 'One step left: add our bot to your server. It makes a role and a room for your members.'
                    : 'One step left: add our bot to your group, and allow it to invite and remove people.'}
            </p>
            {group.door !== null ? (
              <button
                type="button"
                className="press"
                onClick={() => (practice ? enter(group.door) : window.open(group.door!, '_blank', 'noopener'))}
              >
                Add the bot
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
      <Box title="Members you have already">
        <div className="gr-in">
          <p className="rk-note">
            Bring them along. Each gets a link of their own. Once they have signed they are in until the day they paid you for, and pay here
            from then on.
          </p>
          <button type="button" className="press quiet" onClick={() => open(true)}>
            Bring them
          </button>
        </div>
      </Box>
    );
  return (
    <Box title="Members you have already">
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
          aria-label="One a line: a name, and paid until when"
          onChange={(e) => type(e.target.value)}
        />
        <p className={bad === null ? 'rk-note' : 'rk-warn'}>
          {bad !== null
            ? `This line has no day in it: “${bad.slice(0, 40)}”`
            : 'One a line: the name, and the day until which they have paid you. Each gets a link of their own.'}
        </p>
        <div className="gr-does">
          <button type="button" className="press quiet" onClick={() => open(false)}>
            Cancel
          </button>
          <button type="submit" className="press" disabled={busy || bad !== null || people.length === 0}>
            {busy ? 'One moment' : people.length === 1 ? 'Bring 1 member' : `Bring ${people.length} members`}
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
    amount = /^\d{1,9}(\.\d{1,6})?$/.test(price) && !/^0+(\.0+)?$/.test(price) ? price : null,
    member = o.kind === 'member',
    leave = (words: string): JSX.Element => (
      <button type="button" className="press quiet" onClick={() => begin(null)}>
        {words}
      </button>
    );
  return (
    <Box title="Change it" more={`Made ${when(o.createdAt)}`}>
      <div className="gr-in">
        {does === null ? (
          <div className="gr-few">
            {o.kind === 'invoice' || o.kind === 'sale' ? null : (
              <button type="button" className="m-copy" onClick={() => (type(o.amount), begin('price'))}>
                Another price
              </button>
            )}
            {member ? (
              <button
                type="button"
                className="m-copy"
                disabled={busy}
                onClick={() => void run(() => engine.change(o.id, { state: o.state === 'open' ? 'closed' : 'open' }))}
              >
                {o.state === 'open' ? 'Take nobody new' : 'Take new members again'}
              </button>
            ) : null}
            <button type="button" className="m-copy" onClick={() => begin('end')}>
              End it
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
              <input value={price} inputMode="decimal" aria-label="The new price" onChange={(e) => type(e.target.value.trim())} />
            </label>
            <p className="rk-note">
              {member
                ? 'A lower price reaches everybody, and members are asked to sign it. A higher one holds only for whoever joins from now on.'
                : 'It holds for whoever pays from now on.'}
            </p>
            <div className="gr-does">
              {leave('Cancel')}
              <button type="submit" className="press" disabled={busy || amount === null}>
                {busy ? 'One moment' : 'Change the price'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className="rk-note">
              {member
                ? 'Nobody is charged any more, and each stays in until the day they have paid for. This can’t be undone.'
                : 'Its link takes nobody any more. This can’t be undone.'}
            </p>
            <div className="gr-does">
              {leave('Keep it')}
              <button
                type="button"
                className="press"
                disabled={busy}
                onClick={() => void run(() => engine.change(o.id, { state: 'ended' }))}
              >
                {busy ? 'One moment' : 'End it'}
              </button>
            </div>
          </>
        )}
        <No words={no} />
      </div>
    </Box>
  );
}
