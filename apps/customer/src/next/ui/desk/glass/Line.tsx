/**
 * The first line of the desk: "Show my trades" grows once out of Search, when the desk has stood still for a moment. Enter or its button does what it says, and a
 * press into it only sets the cursor. A public address can be pasted in its place. Any other words go on in the search, which opens as the same glass.
 */
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { stoodAt } from '../../../base/first-picture';
import { away, onAway, onceSeen } from '../../../base/windows';
import type { OwnWallet } from '../../../plug';
import { Icon, useFeed, usePlug, useShell, val } from '../core';
import { pageSize } from '../../../base/size';
import { backAt, onAsked, standsAt } from './ask';
import { useHoldsEnter } from './keys';
import { Return } from './Return';
import { useHere } from '../parts/TakeOver';
import './glass.css';

/** So long the desk has stood still before the line comes, and so long Search takes to become it. */
const STILL_MS = 810,
  CLOSE_MS = 240;
/** What it says and what it does in one row of the bar. */
const LINE_WIDE = 560,
  LINE_HIGH = 30;
/** Once for each time the page is opened. */
let came = false;
const ADDRESS = /^0x[0-9a-f]{40}$/i;
/** The exchange answers a third look within a minute much later. */
const SLOW_MS = 5000,
  SLOW = 'Hyperliquid is slow to answer. Still reading…';
/** What may still become an address stays in the line. */
const BEGINS = /^0?x?[0-9a-f]*$/i;
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

type Phase = 'closed' | 'line' | 'address' | 'going';
export function GlassLine() {
  const here = useHere(),
    p = usePlug(),
    { popup, market, go: goTo } = useShell(),
    ready = [val(useFeed(p.account)), val(useFeed(p.markets)), val(useFeed(p.positions))].every(Boolean),
    trades = (val(useFeed(p.positions))?.length ?? 0) > 0;
  const [phase, set] = useState<Phase>('closed'),
    [typed, type] = useState(''),
    [asks, ask] = useState<string | null>(null),
    [said, say] = useState<string | null>(null),
    [reads, read] = useState<string | null>(null),
    [seat, sit] = useState<CSSProperties>({}),
    form = useRef<HTMLFormElement>(null),
    field = useRef<HTMLInputElement>(null),
    /** Which question for an account is the one that counts. */ asked_ = useRef(0);
  /** Exactly where Search stands, whatever the size of the desk. */
  const measure = () => {
    const search = form.current?.parentElement?.querySelector<HTMLElement>(':scope > .search');
    if (!search) return;
    // The line is drawn at its own size where the desk is drawn smaller, so the place of Search is told in the line's own pixels.
    const by = Math.min(1, pageSize.read() ?? 1),
      px = (n: number) => n * by + 'px',
      before = search.previousElementSibling as HTMLElement | null,
      after = search.nextElementSibling as HTMLElement | null,
      middle = (search.offsetLeft + search.offsetWidth / 2) * by,
      // As wide on both sides, and never over what stands beside Search.
      free = Math.min(
        middle - (before ? before.offsetLeft + before.offsetWidth : 0) * by,
        (after && after.offsetLeft > search.offsetLeft ? after.offsetLeft * by : Infinity) - middle,
      ),
      wide = Math.max(search.offsetWidth * by, Math.min(LINE_WIDE, 2 * (free - 8)));
    sit({
      '--lx': middle - wide / 2 + 'px',
      '--ly': (search.offsetTop + search.offsetHeight / 2) * by - LINE_HIGH / 2 + 'px',
      '--lw': wide + 'px',
      '--sx': px(search.offsetLeft),
      '--sy': px(search.offsetTop),
      '--sw': px(search.offsetWidth),
      '--sh': px(search.offsetHeight),
    } as CSSProperties);
  };
  const open = useEffectEvent(() => {
    if (came || document.querySelector('.summit dialog[open]')) return;
    came = true;
    measure();
    set('line');
  });
  // Something of the desk that leads to their own trades was pressed.
  const asked = useEffectEvent(() => {
    came = true;
    measure();
    set('line');
  });
  useEffect(() => onAsked(asked), []);
  const stands = useEffectEvent(() => {
    const to = backAt();
    if (to && to !== market) goTo('desk', to);
    else standsAt(market);
  });
  useEffect(() => {
    if (here) stands();
  }, [here, market]);
  const wanted = here && ready && !trades && !came;
  useEffect(() => {
    if (!wanted) return;
    let timer: ReturnType<typeof setTimeout> | undefined,
      quiet = 0;
    const look = () => {
        clearTimeout(timer);
        const stood = stoodAt();
        if (away() || stood === null) return void (timer = setTimeout(look, 200));
        const left = Math.max(stood, quiet) + STILL_MS - performance.now();
        if (left > 0) timer = setTimeout(look, left);
        else open();
      },
      moves = (e: Event) => {
        quiet = performance.now();
        // Whoever has begun something here isn't asked anything any more.
        if (e.type !== 'wheel') {
          came = true;
          clearTimeout(timer);
        }
      };
    const unsee = onceSeen(() => {
      quiet = performance.now();
      look();
    });
    const back = onAway(() => {
      quiet = performance.now();
      look();
    });
    for (const one of ['wheel', 'pointerdown', 'keydown'] as const) window.addEventListener(one, moves, { capture: true, passive: true });
    return () => {
      unsee();
      back();
      clearTimeout(timer);
      for (const one of ['wheel', 'pointerdown', 'keydown'] as const) window.removeEventListener(one, moves, { capture: true });
    };
  }, [wanted]);
  const close = useEffectEvent(() => {
    set((was) => (was === 'closed' ? was : 'going'));
    type('');
    say(null);
    read(null);
    ask(null);
    // Their trades stand here already while the last of the reading is still on its way: then this is no "no" to it.
    if (here) asked_.current++;
    if (form.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  });
  useEffect(() => {
    if (phase !== 'going') return;
    const t = setTimeout(() => set('closed'), CLOSE_MS);
    return () => clearTimeout(t);
  }, [phase]);
  const open_ = phase === 'line' || phase === 'address';
  useHoldsEnter('line', open_ && here);
  useEffect(() => {
    if (!open_) return;
    const beside = (e: Event) => {
      if (!(e.target instanceof Node && form.current?.contains(e.target))) close();
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        close();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') close();
    };
    window.addEventListener('pointerdown', beside, true);
    window.addEventListener('wheel', beside, { capture: true, passive: true });
    window.addEventListener('keydown', keys, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('pointerdown', beside, true);
      window.removeEventListener('wheel', beside, { capture: true });
      window.removeEventListener('keydown', keys, true);
      window.removeEventListener('resize', measure);
    };
  }, [open_]);
  useLayoutEffect(() => {
    const at = document.activeElement;
    // Whoever writes somewhere else already keeps the cursor there.
    if (phase === 'address' || (phase === 'line' && (!at || !at.matches('input,textarea,select'))))
      field.current?.focus({ preventScroll: true });
  }, [phase]);
  if (!here || phase === 'closed') return <form ref={form} className="glassLine" hidden />;

  const text = typed.trim(),
    waits = !!reads || !!asks;
  /** Reads a public account and shows it on this desk. The play money stays as it is, and nothing can be sent while they look. */
  async function look(address: string) {
    if (!p.copy) return;
    read(address);
    const turn = ++asked_.current,
      late = setTimeout(() => turn === asked_.current && say(SLOW), SLOW_MS),
      next = await p.copy.read({ address }).catch(() => null);
    clearTimeout(late);
    // They went on with what they have here: an account that comes later must not take its place.
    if (turn !== asked_.current) return void (next?.at === 'read' && p.copy.clear());
    read(null);
    say(null);
    if (next?.at === 'read') return void close();
    say(next?.at === 'failed' ? next.words : 'That account can’t be read right now.');
  }
  async function fromWallet(wallet: OwnWallet) {
    ask(wallet.name);
    const turn = ++asked_.current,
      address = await wallet.address().catch(() => null);
    if (turn !== asked_.current) return;
    ask(null);
    if (address) await look(address);
    else {
      set('address');
      say('No address came. Paste yours instead.');
    }
  }
  function go() {
    if (waits) return;
    say(null);
    if (ADDRESS.test(text)) return void look(text);
    if (text) return say('A public address starts with 0x and has 42 characters.');
    if (phase === 'address') return void field.current?.focus();
    const wallet = p.ownWallets?.()[0];
    if (wallet) void fromWallet(wallet);
    else set('address');
  }
  const second = asks
    ? `Say yes in ${asks}. It only gives your address.`
    : reads
      ? (said ?? `Reading ${short(reads)} on Hyperliquid`)
      : (said ?? (phase === 'address' ? 'Only the public address. Nothing to sign.' : 'Public Hyperliquid account · Nothing to sign'));
  return (
    <form
      ref={form}
      className={'glassLine glassPane' + (phase === 'going' ? ' going' : ' grown')}
      style={seat}
      aria-label="Your trades"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <div className="glassSays">
        <Icon name={phase === 'address' ? 'money' : 'search'} size={15} />
        <input
          ref={field}
          value={typed}
          aria-label={phase === 'address' ? 'Your public Hyperliquid address' : 'Show my trades, or type what to do'}
          placeholder={phase === 'address' ? 'Paste your Hyperliquid address' : 'Show my trades'}
          autoComplete="off"
          spellCheck={false}
          readOnly={waits}
          onChange={(e) => {
            const next = e.target.value;
            say(null);
            type(next);
            // Other words are for the search, which goes on with them in the same place.
            if (next.trim() && !BEGINS.test(next.trim())) {
              set('closed');
              type('');
              popup('search', next);
            }
          }}
        />
      </div>
      <div className="glassDoes">
        <small role="status" className={said && !reads ? 'warn' : undefined}>
          {second}
        </small>
        <button type="submit" disabled={waits}>
          {phase === 'address' || text ? 'Open' : 'Enter'} <Return />
        </button>
      </div>
    </form>
  );
}
