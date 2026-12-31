/** Letting an assistant in: which one, one file and one line, and whether the six words match. A connection lasts for one job and can't trade, sign or spend. */
import { useEffect, useState, type JSX } from 'react';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { Known } from '../../../plug.ts';
import type { AssistantInbox, AssistantInvite, AssistantJob } from '../../../plug/person.ts';
import type { Connector, Invitation } from '../../../plug/rooms/ai.ts';
import { Copy } from '../../you/kept/copy.tsx';
import { hour } from '../../columns/kit.tsx';
import { Chips, useOne } from '../family.tsx';
import { isOn } from './state.ts';

/** The line that starts the file that was saved. Any assistant with local tools can start it. */
export const commandOf = (file: string): string => 'node "$HOME/Downloads/' + file + '"';
/** What they paste to their assistant, which can set the file up for itself. Any that starts tools on this computer understands it. */
export const askFor = (file: string): string =>
  `Add a local MCP server called ${file.replace(/\.mjs$/, '')} that runs over stdio. It starts with: ${commandOf(file)}. Then ask it for its connection words and show me all six.`;
const HOURS = [
  ['1', '1 hour'],
  ['4', '4 hours'],
  ['24', '24 hours'],
] as const;
const HOUR = 3_600_000,
  /** So long the list may take until it shows an invitation that was just made. */ LISTS_MS = 10_000,
  /** The service allows a day by its own clock. A minute less leaves room for one here that runs ahead. */ MOST = 24 * HOUR - 60_000;
/** So long an invitation lasts. */ const LASTS_MS = 300_000,
  /** It left the list so close to its end that its time ran out, as far as anybody here can say. */ NEAR_MS = 5_000;
interface Mine {
  readonly invitation: Invitation;
}
/** The newest invitation this page knows of, made here or on another device, and how it left the service's list. */
interface Followed {
  readonly id: string;
  readonly ends: number;
  /** When this page made it, for as long as no list has shown it. */ readonly made: number | null;
  /** The connections that stood beside it. One more is what became of it. */ readonly beside: readonly string[];
  readonly over: 'time' | 'ended' | 'connected' | null;
}
type Said = Known<{ invite?: AssistantInvite | undefined; jobs: readonly AssistantJob[] }>;
/** Only a list that was read says that an invitation is gone. While none can be read, nothing but its own time can end it here. */
export function follow(was: Followed | null, said: Said, now: number): Followed | null {
  const list = said.is === 'known' ? said.value : null,
    invite = list?.invite,
    unlisted = was?.made != null && now - was.made < LISTS_MS;
  if (invite && (invite.id === was?.id || !unlisted) && Date.parse(invite.until) > now) {
    // This page counted from the moment it made it, so a clock here that is wrong doesn't matter.
    const ends = invite.id === was?.id ? Math.min(was.ends, Date.parse(invite.until)) : Date.parse(invite.until);
    if (was?.id === invite.id && was.made === null && !was.over && was.ends === ends && was.beside.length === list.jobs.length) return was;
    return { id: invite.id, ends, made: null, beside: list.jobs.map((one) => one.id), over: null };
  }
  if (!was || was.over) return was;
  if (said.is !== 'known' || (was.made !== null && (unlisted || said.at <= was.made)))
    return was.ends <= now ? { ...was, over: 'time' } : was;
  if (said.value.jobs.some((one) => !was.beside.includes(one.id))) return { ...was, over: 'connected' };
  return { ...was, over: said.at < was.ends - NEAR_MS && invite?.id !== was.id ? 'ended' : 'time' };
}
/** The invitation they last refused here. The room keeps it, because this page leaves the screen as soon as the connection stands in the list. */
export interface Refused {
  /** The key they said no to. Null: it hadn't come yet, and then it is the connection that didn't stand beside it. */
  readonly pairing: string | null;
  readonly beside: readonly string[];
}
/** They said no to it, and it was connected all the same. Only the list says so: an answer to the press can be late, or never come. */
export const isUnwanted = (job: AssistantJob, refused: Refused | null, now: number): boolean =>
  !!refused && isOn(job, now) && (refused.pairing ? job.pairing === refused.pairing : !refused.beside.includes(job.id));
export const Unwanted = ({ job, refused, now }: { job: AssistantJob; refused: Refused | null; now: number }): JSX.Element | null =>
  isUnwanted(job, refused, now) ? (
    <p className="rk-warn" role="alert">
      It was connected meanwhile, maybe on another device of yours. If you don’t want it, press “Disconnect” under “What it may do”.
    </p>
  ) : null;
/** The six words also stand on every other device of theirs, so they can be compared on a phone. Only a computer can begin: the file has to lie where the assistant runs. */
export function Connect({
  inbox,
  engine,
  phone = false,
  refuse,
  done,
}: {
  inbox: AssistantInbox;
  engine: Connector;
  phone?: boolean;
  /** What they refuse, from the press on. Null: it is off for certain, or they connect one themselves. */
  refuse(what: Refused | null): void;
  done?(): void;
}): JSX.Element {
  const [mine, keep] = useState<Mine | null>(null),
    [knew, know] = useState<Followed | null>(null),
    [turned, turn] = useState(''),
    /** The invitation this page itself connected. */ [paired, connected] = useState(''),
    /** The one its last warning is about. */ [about, warn] = useState(''),
    [hours, allow] = useState<string>('1'),
    [told, tell] = useState(''),
    /** Whether an assistant gets through to this address at all. Null: not heard yet. */
    [way, hear] = useState<Awaited<ReturnType<Connector['way']>> | null>(null),
    one = useOne(),
    now = useNow(1000),
    all = useLive(inbox.now),
    invite = all.is === 'known' ? all.value.invite : undefined,
    open = invite && invite.id !== turned && Date.parse(invite.until) > now ? invite : null,
    code = open?.pairing ?? null,
    // Worked out while drawing, so that no picture in between says something else.
    followed = follow(knew, all, now),
    // Its own press says itself how it went.
    over = one.busy || open || !followed || followed.id === turned || followed.id === paired ? null : followed.over,
    waits = mine && followed?.id === mine.invitation.id && !followed.over && (!open || open.id === mine.invitation.id) ? mine : null,
    bad = over && about === followed?.id ? null : one.bad,
    // What was said of an invitation goes once there is a newer one.
    says = followed?.id === turned ? told : '';
  useEffect(() => {
    let isHere = true;
    void engine.way().then((is) => isHere && hear(is));
    return () => void (isHere = false);
  }, [engine]);
  useEffect(() => know((was) => follow(was, all, now)), [all, now]);
  useEffect(() => {
    if (code) document.querySelector('.ai-words')?.scrollIntoView?.({ block: 'nearest' });
  }, [code]);
  const beside = (): string[] => ('value' in all ? all.value.jobs.map((job) => job.id) : []);
  const start = (): void =>
    void one.run('start', async () => {
      tell('');
      warn('');
      refuse(null);
      // No file is made that could never answer.
      const is = way === 'open' ? way : await engine.way();
      hear(is);
      if (is === 'shut') return;
      const invitation = await engine.begin(inbox);
      if (!invitation) throw new Error('No connection was opened. Try again.');
      const made = Date.now();
      keep({ invitation });
      know({
        id: invitation.id,
        ends: made + LASTS_MS,
        made,
        beside: beside(),
        over: null,
      });
      invitation.save();
    });
  const pair = (id: string, pairing: string): void =>
    void one.run('pair', async () => {
      warn(id);
      refuse(null);
      const r = await inbox.decide({
        action: 'pair',
        pairing,
        invite: id,
        until: new Date(Date.now() + Math.min(Number(hours) * HOUR, MOST)).toISOString(),
      });
      if (!r.ok) {
        // This one holds until tomorrow, whatever becomes of the invitation.
        if (r.reason === 'limit') warn('');
        throw new Error(r.reason === 'limit' ? LIMIT : 'That couldn’t be confirmed, or its five minutes were over. Start again.');
      }
      connected(id);
      keep(null);
      done?.();
    });
  /** Ends this one invitation where it stands, so that no other device offers it any more. Nothing is called over before the service said so. */
  const cancel = (id: string, after: string): void =>
    void one.run('cancel', async () => {
      tell('');
      warn(id);
      refuse({ pairing: code, beside: beside() });
      const r = await inbox.decide({ action: 'cancel_invite', id });
      if (!r.ok)
        throw new Error(
          r.reason === 'changed'
            ? MEANWHILE
            : `We couldn’t confirm that this connection is off. Don’t connect it, and press again. ${open ? `It ends by itself at ${hour(Date.parse(open.until))}.` : 'It ends by itself within five minutes.'}`,
        );
      refuse(null);
      turn(id);
      keep(null);
      tell(after);
    });
  return (
    <div className="ai-connect">
      {open && code ? (
        <>
          <h2>Does your assistant show these six words?</h2>
          <p className="rk-note">All of them have to be the same, in the same order.</p>
          <ol className="ai-words">
            {engine
              .matching(open.id, code)
              .split(' ')
              .map((word, i) => (
                <li key={i}>{word}</li>
              ))}
          </ol>
          <Chips of={HOURS} on={hours} set={allow} label="How long it stays connected" />
          <div className="ai-presses">
            <button type="button" className="press" disabled={!!one.busy} onClick={() => pair(open.id, code)}>
              {one.busy === 'pair' ? 'Connecting' : `They match. Connect for ${HOURS.find(([key]) => key === hours)![1]}`}
            </button>
            <button type="button" className="press quiet" disabled={!!one.busy} onClick={() => cancel(open.id, WRONG)}>
              {one.busy === 'cancel' ? 'Ending it' : 'They don’t'}
            </button>
          </div>
        </>
      ) : waits ? (
        <Steps {...waits} until={open ? Date.parse(open.until) : null} busy={!!one.busy} back={() => cancel(waits.invitation.id, '')} />
      ) : way === 'shut' ? (
        <p className="rk-note" role="status">
          {SHUT}
        </p>
      ) : phone ? (
        <p className="rk-note" role="status">
          {open
            ? 'Your computer has begun a connection. The six words appear here once your assistant starts.'
            : over === 'ended'
              ? `${ENDED} You can begin a new one on your computer.`
              : over === 'time'
                ? 'The five minutes for that connection are over. You can begin a new one on your computer.'
                : 'Open this page on the computer where your assistant runs. What it finds then stands here too.'}
        </p>
      ) : (
        <>
          {open || over === 'ended' || over === 'time' ? (
            <p className="rk-note" role="status">
              {open
                ? 'A connection is waiting for your assistant already. Its six words appear here once it starts, or begin a new one.'
                : over === 'ended'
                  ? `${ENDED} Throw its file away and make a new one.`
                  : 'The five minutes for that file are over. Make a new one.'}
            </p>
          ) : null}
          <div className="ai-presses">
            <button type="button" className="press" disabled={!!one.busy} onClick={start}>
              {one.busy === 'start'
                ? 'Making its file'
                : open || over === 'ended' || over === 'time'
                  ? 'Make a new file'
                  : 'Connect your assistant'}
            </button>
            <span className="rk-note">Any assistant that can use tools on this computer (MCP).</span>
          </div>
        </>
      )}
      {bad || says || over === 'connected' ? (
        <p className="rk-warn" role="alert">
          {bad ?? (says || MEANWHILE)}
        </p>
      ) : null}
    </div>
  );
}
function Steps({ invitation, until, busy, back }: Mine & { until: number | null; busy: boolean; back(): void }): JSX.Element {
  const words = askFor(invitation.file),
    line = commandOf(invitation.file);
  return (
    <>
      <h2>Two steps on this computer</h2>
      <ol className="ai-how">
        <li>
          <b>Paste this to your assistant</b>
          <q>{words}</q>
          <span className="ai-presses">
            <Copy key={words} of={words}>
              Copy it
            </Copy>
            <Copy key={line} of={line}>
              Only the line that starts it
            </Copy>
          </span>
          <span className="rk-note">
            Its file, {invitation.file}, lies in Downloads and needs Node 22 or later.{' '}
            <button type="button" className="m-copy" onClick={() => invitation.save()}>
              Save it again
            </button>
          </span>
        </li>
        <li>
          <b>Compare the six words it shows you</b>
          <span className="rk-note" role="status">
            They appear here as well, by themselves{until === null ? '' : `, until ${hour(until)}`}. Some assistants have to be opened anew
            first.
          </span>
        </li>
      </ol>
      <button type="button" className="m-copy" disabled={busy} onClick={back}>
        Begin again
      </button>
    </>
  );
}
const SHUT =
  'An assistant can’t connect here. This address lets in only a browser that has signed in, and your assistant is a program of its own. Nothing is wrong on your computer.';
const ENDED = 'Not connected. This connection was ended, maybe on another device of yours.';
const MEANWHILE = 'It was connected meanwhile, maybe on another device of yours. If that wasn’t you, disconnect it on this page.';
const WRONG = 'Not connected. Something else answered with that file, so throw it away and begin with a new one.';
const LIMIT = 'That was the last new connection for today. Tomorrow there are more.';
