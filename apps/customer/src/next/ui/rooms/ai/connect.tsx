import { useState } from 'react';
import type { AssistantInbox } from '../../../plug/person.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import { day, hour } from '../../columns/kit.tsx';
import { Press } from '../../you/bits.tsx';
import { Copy } from '../../you/kept/copy.tsx';
import type * as Connector from '../../../live/rooms/ai/index.ts';

const sources = ['Claude', 'ChatGPT', 'Another program'] as const;
type Source = (typeof sources)[number];
export function Connect({ inbox, engine }: { inbox: AssistantInbox; engine: typeof Connector }) {
  const [source, choose] = useState<Source | null>(null);
  const [id, setId] = useState('');
  const [code, setCode] = useState('');
  const [hours, allow] = useState(1);
  const [error, say] = useState('');
  const [busy, wait] = useState(false);
  const now = useNow(1000);
  const current = useLive(inbox.now);
  const invite = current.is === 'known' && current.value.invite?.id === id ? current.value.invite : null;
  const pending = invite && Date.parse(invite.until) > now ? invite : null;
  const pairing = source ? pending?.pairing : code;
  const [until, review] = useState('');
  async function start(by: Source) {
    if (busy) return;
    wait(true);
    say('');
    choose(by);
    review('');
    setId('');
    const r = await inbox.decide({ action: 'invite' });
    wait(false);
    if (r.ok && r.invite) setId(r.invite.id);
    else say('Couldn’t open a connection. Choose the program again.');
  }
  async function pair() {
    if (busy || !pairing || !until) return;
    wait(true);
    const r = await inbox.decide({ action: 'pair', pairing, until, ...(source ? { invite: id } : {}) });
    wait(false);
    if (!r.ok) {
      say('The connection didn’t match or expired. Start again.');
      review('');
      return;
    }
    choose(null);
    setCode('');
    review('');
    setId('');
    say('Connected for this job.');
  }
  const file = '"$HOME/Downloads/intafaced-' + id + '.mjs"';
  const command =
    (source === 'Claude'
      ? 'claude mcp add --transport stdio intafaced-' + id.slice(0, 6) + ' -- '
      : source === 'ChatGPT'
        ? 'codex mcp add intafaced-' + id.slice(0, 6) + ' -- '
        : '') +
    'node ' +
    file;
  return (
    <div className="y-form ai-connect">
      <h2>Connect an assistant</h2>
      <div className="ai-choices">
        {sources.map((s) => (
          <button key={s} type="button" aria-pressed={s === source} disabled={busy} onClick={() => void start(s)}>
            {s === 'Another program' ? s : 'Connect ' + s}
          </button>
        ))}
      </div>
      {source && id && !pairing ? (
        <>
          {source === 'ChatGPT' ? (
            <p>Use Codex signed in with your ChatGPT account. The ChatGPT website needs a remote connection and can’t open this file.</p>
          ) : null}
          <p>
            On a Mac or Linux computer with Node 22 or later
            {source === 'Claude' ? ' and Claude Code' : source === 'ChatGPT' ? ' and Codex' : ''}, save the connector in Downloads. Run this
            line in Terminal.
          </p>
          <Press
            quiet
            press={() => {
              if (!engine.download(id)) say('Open this page over HTTPS first.');
            }}
          >
            Download connector
          </Press>
          <code>{command}</code>
          <Copy key={command} of={command}>
            Copy command
          </Copy>
          <p role="status">
            {pending
              ? 'Waiting for the assistant. Open ' +
                (source === 'Claude' ? 'Claude Code' : source === 'ChatGPT' ? 'Codex' : 'your MCP client') +
                ' and ask it to show your six connection words.'
              : 'Checking this five-minute invitation. If it has expired, choose the program again.'}
          </p>
        </>
      ) : null}
      {!source ? (
        <details>
          <summary>Already have a public code?</summary>
          <label className="y-field">
            Public code
            <input
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={code}
              onChange={(e) => {
                setCode(e.currentTarget.value.trim());
                review('');
              }}
              placeholder="From the access tool"
            />
          </label>
          <p>Use the 43 characters from your connector. Never enter a wallet or API key.</p>
        </details>
      ) : null}
      {pairing && /^[A-Za-z0-9_-]{43}$/.test(pairing) ? (
        <>
          <h2>Is this you?</h2>
          <p>Check that all six words match what your assistant shows.</p>
          <strong className="ai-match">{engine.matching(pairing)}</strong>
          <details>
            <summary>See public code</summary>
            <code>{pairing}</code>
          </details>
          <p>It can prepare one test, a run and a payment, and read this job only. It can’t sign or spend.</p>
          <div className="ai-choices">
            {[1, 4, 24].map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={hours === n}
                onClick={() => {
                  allow(n);
                  review('');
                }}
              >
                {n} hour{n === 1 ? '' : 's'}
              </button>
            ))}
          </div>
          {until ? (
            <Press off={busy || Date.parse(until) <= now} press={() => void pair()}>
              Pair until {day(Date.parse(until))} at {hour(Date.parse(until))}
            </Press>
          ) : (
            <Press off={busy} press={() => review(new Date(Date.now() + hours * 3600000).toISOString())}>
              The words match
            </Press>
          )}
        </>
      ) : null}
      {source ? (
        <Press
          quiet
          off={busy}
          press={() => {
            choose(null);
            setId('');
            review('');
            setCode('');
            say('');
          }}
        >
          Back
        </Press>
      ) : null}
      {error ? <p role="status">{error}</p> : null}
    </div>
  );
}
