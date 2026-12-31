import { useEffect, useState, type JSX } from 'react';
import type { AssistantInbox, AssistantInvite } from '../../plug/person.ts';
import type { Invitation, Pairing } from '../../plug/rooms/ai.ts';
import { hour } from '../columns/kit.tsx';
import { Press } from './bits.tsx';
import { Copy } from './kept/copy.tsx';

/** What any assistant with local tools can start. */
export const commandOf = (file: string): string => 'node "$HOME/Downloads/' + file + '"';
const HOUR = 3_600_000,
  /** So long the service keeps an invitation open. */
  LASTS = 300_000,
  /** A day is the most there is, by the service's clock. A minute less leaves room for a clock here that runs ahead. */
  MOST = 24 * HOUR - 60_000;

/** One file, one line, one look. The words appear on every device of theirs, so they can also be compared on the phone. */
export function Connect({ inbox, invite, now }: { inbox: AssistantInbox; invite: AssistantInvite | undefined; now: number }): JSX.Element {
  const [engine, setEngine] = useState<Pairing | null>(null);
  const [mine, setMine] = useState<Invitation | null>(null);
  const [made, setMade] = useState(0);
  const [turned, turn] = useState('');
  const [hours, allow] = useState(1);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const open = invite && invite.id !== turned && Date.parse(invite.until) > now ? invite : null;
  const pairing = open?.pairing ?? null;
  // The list is read again a moment after the file was saved.
  const waits = mine && (open ? open.id === mine.id : mine.id !== turned && now - made < 10_000) ? mine : null;
  // Their words may be asked for on a device that opened nothing itself.
  useEffect(() => {
    if (pairing && !engine)
      inbox.pairing().then(setEngine, () => setNote('Couldn’t read the connection words. Reload the page before you connect.'));
  }, [pairing, engine, inbox]);
  async function once(work: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setNote('');
    setNote(await work().catch(() => 'No answer. Check your connection and try again.'));
    setBusy(false);
  }
  const start = () =>
    once(async () => {
      const from = await inbox.pairing();
      setEngine(from);
      const next = await from.begin(inbox);
      if (!next) return 'Couldn’t start a connection. Try again.';
      setMine(next);
      setMade(Date.now());
      next.save();
      return '';
    });
  const connect = (code: string, id: string) =>
    once(async () => {
      const until = new Date(Date.now() + Math.min(hours * HOUR, MOST)).toISOString();
      const reply = await inbox.decide({ action: 'pair', pairing: code, invite: id, until });
      if (reply.ok) {
        setMine(null);
        return 'Connected for one job. Ask your assistant to prepare the idea.';
      }
      return reply.reason === 'limit'
        ? 'You’ve reached the daily pairing limit. Try again tomorrow.'
        : 'Couldn’t confirm the connection. If it isn’t listed above, start again.';
    });
  const again = (
    <Press quiet off={busy} press={() => void start()}>
      Start again
    </Press>
  );
  const said = note ? (
    <p role="status" className="y-say">
      {note}
    </p>
  ) : null;
  if (open && pairing)
    return (
      <>
        <p className="y-lead">
          <b>Does your assistant show these six words?</b>
        </p>
        {engine ? (
          <ol className="y-codes" aria-label="Connection words">
            {engine
              .matching(open.id, pairing)
              .split(' ')
              .map((word, i) => (
                <li key={i}>{word}</li>
              ))}
          </ol>
        ) : null}
        <label className="y-field">
          <span>Allow for</span>
          <select value={hours} onChange={(e) => allow(Number(e.currentTarget.value))}>
            <option value={1}>1 hour</option>
            <option value={4}>4 hours</option>
            <option value={24}>24 hours</option>
          </select>
        </label>
        <Press off={busy || !engine} press={() => void connect(pairing, open.id)}>
          They match. Connect
        </Press>
        <Press
          quiet
          off={busy}
          press={() => {
            turn(open.id);
            setMine(null);
            setNote('Not connected. Something else answered with that file. Start again to get a new one.');
          }}
        >
          They don’t match
        </Press>
        {said}
      </>
    );
  if (waits) {
    const command = commandOf(waits.file);
    return (
      <>
        <p className="y-lead">
          <b>Add this line to your assistant as a local MCP server,</b> then ask it for your connection words. It needs Node 22 or later, on
          the computer where you just saved {waits.file}.
        </p>
        <code style={{ overflowWrap: 'anywhere', userSelect: 'text' }}>{command}</code>
        <Copy key={command} of={command}>
          Copy the line
        </Copy>
        <p role="status" className="y-say">
          Waiting for your assistant{open ? ' until ' + hour(Date.parse(open.until)) : ''}.
        </p>
        <Press quiet press={() => waits.save()}>
          Save the file again
        </Press>
        {said}
      </>
    );
  }
  // An invitation that went before its time was used, here or on another device.
  const ranOut = mine !== null && now - made >= LASTS;
  return (
    <>
      {open ? (
        <p className="y-say">A connection is waiting for your assistant. The six words appear here once it starts.</p>
      ) : ranOut ? (
        <p className="y-say">That file has run out. Get a new one.</p>
      ) : null}
      {open || ranOut ? (
        again
      ) : (
        <Press quiet off={busy} press={() => void start()}>
          Connect an assistant
        </Press>
      )}
      {said}
    </>
  );
}
