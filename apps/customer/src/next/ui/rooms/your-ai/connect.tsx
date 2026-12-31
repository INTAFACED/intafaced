/** Letting an assistant in: which one, one file and one line, and whether the six words match. A connection lasts for one job and can't trade, sign or spend. */
import { useEffect, useState, type JSX } from 'react';
import { useLive, useNow } from '../../../base/use-live.ts';
import type { AssistantInbox } from '../../../plug/person.ts';
import type { Connector, Invitation } from '../../../plug/rooms/ai.ts';
import { commandOf } from '../../you/your-ai-connect.tsx';
import { Copy } from '../../you/kept/copy.tsx';
import { Sign, hour } from '../../columns/kit.tsx';
import { Chips, useOne } from '../family.tsx';

const PROGRAMS = [
  ['claude', 'Claude', 'In Claude Code'],
  ['chatgpt', 'ChatGPT', 'In Codex, with your account'],
  ['other', 'Another program', 'Anything that speaks MCP'],
] as const;
type Program = (typeof PROGRAMS)[number][0];
const OPENS: Record<Program, string> = { claude: 'Claude Code', chatgpt: 'Codex', other: 'your program' };
/** What starts the file they saved, as each program wants it. */
export function lineFor(by: Program, file: string): string {
  const name = file.replace(/\.mjs$/, ''),
    runs = commandOf(file);
  return by === 'claude'
    ? `claude mcp add --transport stdio ${name} -- ${runs}`
    : by === 'chatgpt'
      ? `codex mcp add ${name} -- ${runs}`
      : runs;
}
const HOURS = [
  ['1', '1 hour'],
  ['4', '4 hours'],
  ['24', '24 hours'],
] as const;
const HOUR = 3_600_000,
  /** So long the list may take until it shows an invitation that was just made. */ LISTS_MS = 10_000,
  /** The service allows a day by its own clock. A minute less leaves room for one here that runs ahead. */ MOST = 24 * HOUR - 60_000;
interface Mine {
  readonly by: Program;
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
  const start = (by: Program): void =>
    void one.run(by, async () => {
      tell('');
      const invitation = await engine.begin(inbox);
      if (!invitation) throw new Error('No connection was opened. Try again.');
      keep({ by, invitation, made: Date.now() });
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
  const never = (id: string): void => {
    turn(id);
    keep(null);
    tell('Not connected. Something else answered with that file, so throw it away and begin with a new one.');
  };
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
            <button type="button" className="press quiet" disabled={!!one.busy} onClick={() => never(open.id)}>
              They don’t
            </button>
          </div>
        </>
      ) : waits ? (
        <Steps
          {...waits}
          until={open ? Date.parse(open.until) : null}
          back={() => {
            turn(waits.invitation.id);
            keep(null);
          }}
        />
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
                : 'The five minutes for that file are over. Choose your program again for a new one.'}
            </p>
          ) : null}
          <div className="ai-programs">
            {PROGRAMS.map(([key, name, under]) => (
              <button key={key} type="button" className="py-hit" disabled={!!one.busy} onClick={() => start(key)}>
                <i className="rk-dot" aria-hidden>
                  <Sign of="link" />
                </i>
                <span>
                  <b>{name}</b>
                  <small>{one.busy === key ? 'Making its file' : under}</small>
                </span>
                <Sign of="go" />
              </button>
            ))}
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
function Steps({ by, invitation, until, back }: Mine & { until: number | null; back(): void }): JSX.Element {
  const line = lineFor(by, invitation.file);
  return (
    <>
      <h2>Now on the computer where {OPENS[by]} runs</h2>
      <ol className="ai-how">
        <li>
          <b>The file is saved</b>
          <span className="rk-note">{invitation.file} lies in Downloads. It needs Node 22 or later.</span>
          <button type="button" className="m-copy" onClick={() => invitation.save()}>
            Save it again
          </button>
        </li>
        <li>
          <b>{by === 'other' ? 'Let your program start it with this line' : 'Run this line in the terminal'}</b>
          <code>{line}</code>
          <Copy key={line} of={line}>
            Copy the line
          </Copy>
        </li>
        <li>
          <b>Open {OPENS[by]} and ask for its connection words</b>
          <span className="rk-note" role="status">
            They appear here as well, by themselves{until === null ? '' : `, until ${hour(until)}`}.
          </span>
        </li>
      </ol>
      <button type="button" className="m-copy" onClick={back}>
        Another program
      </button>
    </>
  );
}
const LIMIT = 'That was the last new connection for today. Tomorrow there are more.';
