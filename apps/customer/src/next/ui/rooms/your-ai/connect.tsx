/** Letting an assistant in: which one, one file and one line, and whether the six words match. A connection lasts for one job and can't trade, sign or spend. */
import { useEffect, useState, type JSX } from 'react';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { AssistantInbox } from '../../../plug/person.ts';
import type { Connector, Invitation } from '../../../plug/rooms/ai.ts';
import { Copy } from '../../you/kept/copy.tsx';
import { hour } from '../../columns/kit.tsx';
import { Chips, useOne } from '../family.tsx';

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
interface Mine {
  readonly invitation: Invitation;
  readonly made: number;
}
/** The six words also stand on every other device of theirs, so they can be compared on a phone. Only a computer can begin: the file has to lie where the assistant runs. */
export function Connect({
  inbox,
  engine,
  phone = false,
  done,
}: {
  inbox: AssistantInbox;
  engine: Connector;
  phone?: boolean;
  done?(): void;
}): JSX.Element {
  const [mine, keep] = useState<Mine | null>(null),
    [turned, turn] = useState(''),
    [hours, allow] = useState<string>('1'),
    [told, tell] = useState(''),
    one = useOne(),
    now = useNow(1000),
    all = useLive(inbox.now),
    invite = all.is === 'known' ? all.value.invite : undefined,
    open = invite && invite.id !== turned && Date.parse(invite.until) > now ? invite : null,
    code = open?.pairing ?? null,
    waits = mine && (open ? open.id === mine.invitation.id : mine.invitation.id !== turned && now - mine.made < LISTS_MS) ? mine : null,
    ranOut = mine !== null && !waits && !told;
  useEffect(() => {
    if (code) document.querySelector('.ai-words')?.scrollIntoView?.({ block: 'nearest' });
  }, [code]);
  const start = (): void =>
    void one.run('start', async () => {
      tell('');
      const invitation = await engine.begin(inbox);
      if (!invitation) throw new Error('No connection was opened. Try again.');
      keep({ invitation, made: Date.now() });
      invitation.save();
    });
  const pair = (id: string, pairing: string): void =>
    void one.run('pair', async () => {
      const r = await inbox.decide({
        action: 'pair',
        pairing,
        invite: id,
        until: new Date(Date.now() + Math.min(Number(hours) * HOUR, MOST)).toISOString(),
      });
      if (!r.ok) throw new Error(r.reason === 'limit' ? LIMIT : 'That couldn’t be confirmed, or its five minutes were over. Start again.');
      keep(null);
      done?.();
    });
  /** Ends this one invitation where it stands, so that no other device offers it any more. Nothing is called over before the service said so. */
  const cancel = (id: string, after: string): void =>
    void one.run('cancel', async () => {
      tell('');
      const r = await inbox.decide({ action: 'cancel_invite', id });
      if (!r.ok)
        throw new Error(
          r.reason === 'changed'
            ? 'It was connected meanwhile, maybe on another device of yours. If that wasn’t you, disconnect it on this page.'
            : `We couldn’t confirm that this connection is off. Don’t connect it, and press again. ${open ? `It ends by itself at ${hour(Date.parse(open.until))}.` : 'It ends by itself within five minutes.'}`,
        );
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
      ) : phone ? (
        <p className="rk-note" role="status">
          {open
            ? 'Your computer has begun a connection. The six words appear here once your assistant starts.'
            : 'Open this page on the computer where your assistant runs. What it finds then stands here too.'}
        </p>
      ) : (
        <>
          {open || ranOut ? (
            <p className="rk-note" role="status">
              {open
                ? 'A connection is waiting for your assistant already. Its six words appear here once it starts, or begin a new one.'
                : 'The five minutes for that file are over. Make a new one.'}
            </p>
          ) : null}
          <div className="ai-presses">
            <button type="button" className="press" disabled={!!one.busy} onClick={start}>
              {one.busy === 'start' ? 'Making its file' : open || ranOut ? 'Make a new file' : 'Connect your assistant'}
            </button>
            <span className="rk-note">Any assistant that can use tools on this computer (MCP).</span>
          </div>
        </>
      )}
      {one.bad || told ? (
        <p className="rk-warn" role="alert">
          {one.bad ?? told}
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
const WRONG = 'Not connected. Something else answered with that file, so throw it away and begin with a new one.';
const LIMIT = 'That was the last new connection for today. Tomorrow there are more.';
