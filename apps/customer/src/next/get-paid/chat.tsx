/** The chat of the group, where the money is made up: a doorman, whoever is in, and the few things one can do there. Everything in it goes to the service as a real chat would. */
import type { PracticeChat } from '@intafaced/get-paid-contract';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import './chat.css';

type Do = 'look' | 'open' | 'open_channel' | 'join' | 'leave' | 'remove_doorman' | 'let_doorman_back' | 'slow' | 'wait' | 'lost' | 'well';
/** `says`: what our own page tells whoever a chat has sent back to it. */
export type ChatCall = (what: Do) => Promise<(PracticeChat & { readonly says?: string }) | { readonly no: string }>;
const LINK = /https?:\/\/\S+/;
const LOOKS_MS = 1_200;

export function ChatWindow({
  first = 'open',
  call,
  moved,
  close,
}: {
  first?: 'open' | 'open_channel' | 'look';
  call: ChatCall;
  /** Something was done here. */ moved(): void;
  close(): void;
}): JSX.Element {
  const [chat, show] = useState<PracticeChat | null>(null),
    [no, refuse] = useState<string | null>(null),
    [came, tell] = useState<string | null>(null),
    [busy, wait] = useState(true),
    calls = useRef(call);
  calls.current = call;
  const act = useCallback(async (what: Do): Promise<void> => {
    const said = await calls.current(what);
    if ('no' in said) refuse(said.no);
    else {
      refuse(null);
      show(said);
      if (said.says !== undefined) tell(said.says);
    }
  }, []);
  useEffect(() => {
    let over = false;
    void (async () => {
      await act(first);
      wait(false);
      while (!over) {
        await new Promise((next) => setTimeout(next, LOOKS_MS));
        if (!over && !document.hidden) await act('look');
      }
    })();
    return () => {
      over = true;
    };
  }, [act, first]);
  const press = (what: Do) => async (): Promise<void> => {
    wait(true);
    await act(what);
    wait(false);
    moved();
  };
  const inDiscord = chat?.chat === 'discord',
    me = chat?.people.find((p) => p.me)?.is,
    runs = me === 'owner',
    away = chat?.faults.noRights ?? false,
    inside = chat?.people.filter((p) => p.is !== 'out' && p.is !== 'asking') ?? [],
    asking = chat?.people.filter((p) => p.is === 'asking') ?? [],
    lastLink = chat?.said.findLastIndex((s) => LINK.test(s.words)) ?? -1;
  return (
    <div className="gp-chat" role="dialog" aria-label={chat?.title ?? 'The chat'}>
      <header>
        <div>
          <b>{chat?.title ?? 'Opening the chat'}</b>
          <small>{chat ? (inside.length > 0 ? `${inside.length} in here` : 'Your chat with the group’s bot') : ' '}</small>
        </div>
        <button type="button" className="press quiet" onClick={close}>
          Back
        </button>
      </header>
      <div className="gp-said" data-rolls="">
        {chat?.said.map((s, i) => (
          <p key={`${i} ${s.words}`}>
            <small>{s.from}</small>
            {s.words
              .split('\n')
              .map((line) =>
                LINK.test(line) ? <span key={line}>{line.replace(LINK, 'the door below')}</span> : <span key={line}>{line}</span>,
              )}
          </p>
        ))}
        {came !== null ? (
          <p>
            <small>INTAFACED</small>
            <span>{came}</span>
          </p>
        ) : null}
        {chat && chat.said.length === 0 && !inDiscord ? <p className="dim">The bot is reading.</p> : null}
        {no ? (
          <p role="alert" className="warn">
            {no}
          </p>
        ) : null}
      </div>
      {inside.length > 0 && (me === 'member' || runs) ? (
        <ul>
          {[...inside, ...asking].map((p, i) => (
            <li key={`${p.name} ${i}`} data-me={p.me || undefined}>
              <b>{p.me ? 'You' : p.name}</b>
              <small>{p.is === 'asking' ? 'asks to come in' : p.is === 'doorman' ? 'bot' : p.is}</small>
            </li>
          ))}
        </ul>
      ) : null}
      <footer>
        {me === 'member' ? (
          <button type="button" className="press quiet" disabled={busy} onClick={press('leave')}>
            {inDiscord ? 'Leave the server' : 'Leave the group'}
          </button>
        ) : runs ? (
          <>
            <button
              type="button"
              className="press quiet"
              disabled={busy}
              onClick={press(!away ? 'remove_doorman' : inDiscord ? 'open' : 'let_doorman_back')}
            >
              {away ? 'Let the bot back in' : 'Take the bot out'}
            </button>
            <button
              type="button"
              className="press quiet"
              disabled={busy}
              aria-pressed={chat?.faults.lost}
              onClick={press(chat?.faults.lost ? 'well' : 'lost')}
            >
              {chat?.faults.lost ? 'Mend the line' : 'Cut the line'}
            </button>
          </>
        ) : inDiscord ? (
          <button type="button" className="press" disabled={busy} onClick={press('open')}>
            Say yes in Discord
          </button>
        ) : lastLink >= 0 ? (
          <button type="button" className="press" disabled={busy || me === 'asking'} onClick={press('join')}>
            {me === 'asking' ? 'You asked. The bot opens' : 'Ask to join'}
          </button>
        ) : null}
        <small>This chat is made up, so you can walk through the door right here.</small>
      </footer>
    </div>
  );
}
