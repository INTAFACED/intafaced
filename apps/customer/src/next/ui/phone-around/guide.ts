/**
 * How somebody new meets the app on a phone: a small welcome, three pictures of what it does, and their own Markets. They read and watch; nothing is asked
 * of them, and nothing here can order, sign or send. It comes as one small file that the head script asks for (`app/boot.ts`), so it stands and plays while
 * the app itself is still on its way, and the app is ready behind it by the time they are. Continue, Back, Skip and a finger to the side work at every
 * moment. What the app has to know of it is in `base/phone-around.ts`.
 */
import type { Tells, Today, Told } from '../../base/phone-around.ts';
import { arrives, shows, type Way } from './arrives.ts';
import sheet from './guide.css?inline';
import { MARK, face, line, sign, wentOf } from './parts.ts';
import { SCENES, fills } from './scenes.ts';

// Written once more, so that this file brings no other along (`guide.test.ts` holds them together).
const HOST = 'phone-around',
  SEEN = 'intafaced.next.around',
  HERE = 'intafaced.next.around.at';
/** A picture that comes later than this is no smooth movement any more. The phone was busy, and the film waits for it instead of leaping. */
const LATE_MS = 160;
/** So long the letters may take before the words stand in others, and the answer whether somebody is signed in. The head script asked for both long before. */
const LETTERS_MS = 700;
/** The app says itself what it waits for, and by then whoever leaves sees that. */
const PATIENCE_MS = 12_000;
const EASE = 'cubic-bezier(.22,.84,.24,1)';

const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
const tells = (detail: Tells): void => void dispatchEvent(new CustomEvent(HOST, { detail }));
const keep = (at: number | null): void => {
  try {
    localStorage.setItem(SEEN, 'seen');
    if (at === null) sessionStorage.removeItem(HERE);
    else sessionStorage.setItem(HERE, String(at));
  } catch {
    // It holds for this page.
  }
};
const kept = (): number => {
  try {
    return Math.min(SCENES.length, Math.max(0, Math.trunc(Number(sessionStorage.getItem(HERE)) || 0)));
  } catch {
    return 0;
  }
};

/** Somebody signed in has been here before, in another browser, and never gets a glimpse of it: unless their link asks for it, or they were in the middle. */
const known = async (): Promise<boolean> => {
  const { __ifcAsked: asked } = window as { __ifcAsked?: { answer?: Promise<Response> } };
  if (!asked?.answer || new URLSearchParams(location.search).has('around') || kept()) return false;
  return asked.answer.then(
    (one) => one.ok,
    () => false,
  );
};

/** Four of what is traded here. Their prices are the real ones of this moment, and until the app has them each says what it is. */
const FOUR = [
  ['BTC', 'Bitcoin', 'Coin'],
  ['TSLA', 'Tesla', 'US stock'],
  ['GOLD', 'Gold', 'Metal'],
  ['CL', 'US Oil', 'Energy'],
] as const;
const hello = `<section class="pa-hello">${MARK}<h1>Welcome to INTAFACED</h1><p>Trade futures on crypto, US stocks, gold and oil.</p><div class="four">${FOUR.map(
  ([id, name, kind]) =>
    `<div class="pa-row" data-id="${id}">${face(id)}<div><b>${name}</b><small>${id}</small></div><span></span><div class="end"><small>${kind}</small></div></div>`,
).join(
  '',
)}</div><footer><button type="button" class="quiet" data-do="skip">Skip</button><button type="button" class="main" data-do="on">${sign('play', 15)}Watch the tour<small>${SCENES.reduce((all, one) => all + one.long, 0)}s</small></button></footer></section>`;
const tour = `<section class="pa-tour"><div class="pa-slot"><div class="pa-track">${SCENES.map((one, i) => `<div class="pa-stage" data-at="${i + 1}" role="img" aria-label="${one.title}. ${one.words}">${one.drawn}</div>`).join('')}</div></div><div class="pa-foot"><nav aria-label="Three pictures">${SCENES.map((one, i) => `<button type="button" data-to="${i + 1}" aria-label="${one.title}"><i><u></u></i></button>`).join('')}</nav><div class="pa-words">${SCENES.map((one, i) => `<div data-at="${i + 1}"><h1>${one.title}</h1><p>${one.words}</p></div>`).join('')}</div><footer><button type="button" class="quiet" data-do="back">${sign('back', 19)}Back</button><button type="button" class="turn" data-do="turn"></button><button type="button" class="main" data-do="on">Continue</button></footer></div></section>`;

export default function guide(): void {
  if (document.getElementById(HOST)) return;
  const host = document.createElement('div');
  host.id = HOST;
  host.className = 'pa';
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  host.setAttribute('aria-label', 'A short look around');
  host.innerHTML = `<style>${sheet}</style><div class="pa-behind"></div><header class="pa-top"><img src="/brand/lockup-horizontal.svg" alt="INTAFACED" draggable="false" fetchpriority="high"><button type="button" class="quiet" data-do="skip">Skip</button></header><main class="pa-glass" tabindex="-1">${hello}${tour}</main><p class="pa-opens" role="status"></p>`;
  const get = <T extends HTMLElement = HTMLElement>(what: string): T => host.querySelector<T>(what)!,
    all = (what: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(what)];
  const glass = get('.pa-glass'),
    top = get('.pa-top'),
    parts = [get('.pa-hello'), get('.pa-tour')] as const,
    track = get('.pa-track'),
    turnIs = get('.turn'),
    go = get('.pa-foot .main'),
    stages = all('.pa-stage'),
    lines = all('.pa-foot nav button'),
    words = all('.pa-words > div'),
    draws = stages.map((one, i) => SCENES[i]!.begins(one)),
    root = document.getElementById('root');

  // ---- the film: one clock for each picture, which only this page moves on
  let at = -1,
    t = 0,
    runs = false,
    /** It runs again once somebody looks. */ waits = false,
    last = 0,
    next = 0;
  const scene = () => SCENES[at - 1];
  /** The last picture shows the markets of this moment. As long as nobody has read them there is none, and the one before it leads to the app. */
  let today: Today | null = null,
    /** They didn't come in time, and it is left out. */ short = false,
    wait: ReturnType<typeof setTimeout> | undefined;
  const LAST = SCENES.length,
    most = (): number => (today && !short ? LAST : LAST - 1);
  const goes = (): void => {
    host.classList.toggle('short', short);
    if (scene()) go.textContent = short && at === most() ? SCENES[LAST - 1]!.go : scene()!.go;
  };
  /** Their figures go on changing while somebody looks at them, and not under a picture that plays. */
  const reads = (now: Today, anew = false): void => {
    const first = !today;
    today = now;
    if (!first && at !== LAST && at !== 0 && !anew) return;
    fills(stages[LAST - 1]!, now);
    get(`.pa-words [data-at="${LAST}"] p`).textContent = now.says;
    stages[LAST - 1]!.setAttribute('aria-label', `${SCENES[LAST - 1]!.title}. ${now.says}`);
    draws[LAST - 1]!(at === LAST ? t : 0);
  };
  /** The app stands behind it unpainted: it is covered, and painting its glass for nobody would take the film its smooth movement. */
  const paints = (yes: boolean): void => {
    if (root) root.style.visibility = yes ? '' : 'hidden';
  };
  const draw = (): void => {
    if (!scene()) return;
    draws[at - 1]!(t);
    lines[at - 1]!.style.setProperty('--gone', String(t / scene()!.long));
  };
  const turned = (): void => {
    const over = !runs && t >= (scene()?.long ?? 0),
      is = runs ? 'pause' : over ? 'again' : 'play';
    host.classList.toggle('rests', !!scene() && over);
    if (turnIs.dataset['is'] === is) return;
    turnIs.dataset['is'] = is;
    turnIs.innerHTML = sign(is, 20);
    turnIs.setAttribute('aria-label', { pause: 'Pause', again: 'Play it again', play: 'Play' }[is]);
  };
  const step = (now: number): void => {
    if (!runs) return;
    t = Math.min(scene()!.long, t + Math.min(LATE_MS, now - last) / 1000);
    last = now;
    draw();
    if (t < scene()!.long) return void (next = requestAnimationFrame(step));
    rests();
  };
  const rests = (): void => {
    runs = false;
    cancelAnimationFrame(next);
    turned();
    if (at === LAST) {
      // Its first picture is painted while nothing moves, so the way in is ready.
      paints(true);
      tells({ is: 'ready' });
    }
  };
  const plays = (from: number): void => {
    cancelAnimationFrame(next);
    t = from;
    waits = false;
    if (at < LAST) paints(false);
    // Whoever asked for less movement gets each picture as it ends.
    if (calm()) t = scene()!.long;
    draw();
    if (t >= scene()!.long) return rests();
    runs = true;
    last = performance.now();
    next = requestAnimationFrame(step);
    turned();
  };

  // ---- the pages
  const place = (moves: boolean, aside = 0): void => {
    track.classList.toggle('moves', moves);
    track.style.transform = `translateX(calc(${-(Math.max(1, at) - 1)} * (100% + 14px) + ${aside}px))`;
  };
  const shown = (to: number): void => {
    const was = at;
    at = to;
    host.dataset['page'] = String(at);
    parts.forEach((one, i) => (one.inert = i !== Math.min(1, at)));
    top.inert = !at;
    [stages, words].forEach((some) => some.forEach((one, i) => (one.inert = i !== at - 1)));
    words.forEach((one, i) => one.classList.toggle('on', i === at - 1));
    lines.forEach((one, i) => {
      one.classList.toggle('past', i < at - 1);
      one.toggleAttribute('aria-current', i === at - 1);
      if (i === at - 1) one.setAttribute('aria-current', 'step');
    });
    clearTimeout(wait);
    // It can still come while the one before it plays. After that nothing changes under the thumb.
    if (at === LAST - 1) {
      short &&= !today;
      if (!today) wait = setTimeout(() => ((short = !today), goes()), scene()!.long * 1000);
    }
    goes();
    // The button they pressed is gone with its page, and the keyboard goes on in this one.
    if (document.activeElement?.closest('[inert],[data-shut]')) glass.focus({ preventScroll: true });
    // The one they came from is seen until it is out of sight, and stands at its start when they come back to it.
    place(was > 0 && at > 0 && !calm());
    keep(at);
    tells({ is: 'page', page: at });
  };
  /** The welcome opens into the window of the pictures, and closes into it again. */
  const turnTo = (to: number): void => {
    if (host.dataset['leaves'] !== undefined || to === at) return;
    if (to > most()) return leaves();
    if (to === LAST && today) reads(today, true);
    const opens = (at === 0) !== (to === 0) && at >= 0 && !calm(),
      from = opens ? glass.getBoundingClientRect() : null;
    runs = false;
    cancelAnimationFrame(next);
    shown(to);
    if (from) {
      const b = glass.getBoundingClientRect(),
        frame = (r: DOMRect): Keyframe => ({
          top: `${r.top}px`,
          left: `${r.left}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
          right: 'auto',
          bottom: 'auto',
          margin: '0',
          translate: 'none',
        });
      glass.animate?.([frame(from), frame(b)], { duration: 480, easing: EASE });
      parts[Math.min(1, to)]!.animate?.([{ opacity: 0 }, { opacity: 1 }], {
        duration: 300,
        easing: 'ease-out',
      });
    }
    if (to) plays(0);
  };
  const on = (): void => turnTo(at + 1),
    back = (): void => turnTo(Math.max(0, at - 1));
  const turn = (): void => {
    if (!scene()) return;
    if (runs) rests();
    else plays(t >= scene()!.long ? 0 : t);
  };

  // ---- the way out, to the real Markets, from wherever they are
  let shut = false;
  const over = (): void => {
    if (shut) return;
    shut = true;
    cancelAnimationFrame(next);
    keep(null);
    paints(true);
    if (root) root.inert = false;
    off.abort();
    seen.disconnect();
    host.remove();
    tells({ is: 'over' });
  };
  const leaves = (): void => {
    if (host.dataset['leaves'] !== undefined) return;
    const unusual = at === LAST;
    clearTimeout(wait);
    runs = false;
    cancelAnimationFrame(next);
    // Seen, however the way out goes on from here.
    keep(null);
    host.dataset['leaves'] = '';
    paints(true);
    if (unusual) draws[at - 1]!(scene()!.long);
    tells({ is: 'leaves', unusual });
    const until = performance.now() + PATIENCE_MS,
      stage = unusual ? stages[at - 1]! : null;
    let way: Way | null = null;
    const look = (): void => {
      if (shut) return;
      way = arrives(root, unusual);
      if (way) return shows(way, { host, glass, stage, calm: calm() }, over);
      // Its own word that something is missing, or that it waits, is worth more than ours.
      if (performance.now() > until || document.querySelector('#stopped, #root .waiting')) return over();
      if (performance.now() > until - PATIENCE_MS + 350 && !host.classList.contains('opens')) {
        host.classList.add('opens');
        get('.pa-opens').textContent = 'Opening Markets…';
      }
      setTimeout(look, 50);
    };
    look();
  };

  // ---- what a hand does
  const off = new AbortController(),
    hears = { signal: off.signal } as const;
  const does: Record<string, () => void> = { on, back, turn, skip: leaves };
  let slid = false;
  host.addEventListener(
    'click',
    (e) => {
      const button = (e.target as Element).closest('button');
      if (slid || !button || button.closest('[inert],[data-shut]')) return;
      const to = button.dataset['to'];
      if (!to) return does[button.dataset['do']!]?.();
      if (Number(to) === at) plays(0);
      else if (Number(to) <= most()) turnTo(Number(to));
    },
    hears,
  );
  // A finger takes the picture along, and lets it go to the next one or back.
  let held: { id: number; x: number; y: number; was: number; since: number; on: boolean } | null = null;
  glass.addEventListener(
    'pointerdown',
    (e) => {
      slid = false;
      if (e.pointerType === 'mouse' || !e.isPrimary || !scene() || host.dataset['leaves'] !== undefined) return void (held = null);
      held = { id: e.pointerId, x: e.clientX, y: e.clientY, was: e.clientX, since: e.timeStamp, on: false };
    },
    hears,
  );
  glass.addEventListener(
    'pointermove',
    (e) => {
      if (held?.id !== e.pointerId) return;
      const x = e.clientX - held.x,
        y = e.clientY - held.y;
      if (!held.on) {
        if (Math.abs(y) > 12 && Math.abs(y) > Math.abs(x)) return void (held = null);
        if (Math.abs(x) < 8) return;
        held.on = slid = true;
        glass.setPointerCapture?.(e.pointerId);
      }
      held.was = e.clientX;
      // Before the first there is only the welcome, and after the last their Markets: there it gives way a little.
      const edge = (at === 1 && x > 0) || (at === most() && x < 0);
      if (!calm()) place(false, edge ? x * 0.28 : x);
    },
    hears,
  );
  const lets = (e: PointerEvent, gone = false): void => {
    if (held?.id !== e.pointerId) return;
    const { x: from, since, on: took } = held,
      x = e.clientX - from,
      quick = Math.abs(x) / Math.max(1, e.timeStamp - since) > 0.35;
    held = null;
    if (!took) return;
    // The press that ends a slide is none.
    setTimeout(() => (slid = false), 60);
    if (!gone && (Math.abs(x) > 72 || (quick && Math.abs(x) > 24))) return x < 0 ? on() : back();
    place(true);
  };
  glass.addEventListener('pointerup', (e) => lets(e), hears);
  glass.addEventListener('pointercancel', (e) => lets(e, true), hears);
  addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || host.dataset['leaves'] !== undefined) return;
      const button = document.activeElement instanceof HTMLButtonElement && host.contains(document.activeElement);
      if (e.key === 'Escape') leaves();
      else if (e.key === 'ArrowRight') on();
      else if (e.key === 'ArrowLeft' && at) back();
      else if (e.key === ' ' && !button && at) turn();
      else if (e.key === 'Enter' && !button) on();
      else return;
      e.preventDefault();
    },
    { signal: off.signal, capture: true },
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        waits ||= runs;
        if (runs) runs = false;
        cancelAnimationFrame(next);
      } else if (waits) plays(t);
    },
    hears,
  );
  // The phone's own way back (Android) goes one page back, and from the welcome it is Skip. A phone without that signal keeps its usual one.
  const Watcher = (globalThis as { CloseWatcher?: new (o: { signal: AbortSignal }) => { onclose: (() => void) | null } }).CloseWatcher;
  const minds = (): void => {
    if (!Watcher || shut) return;
    new Watcher({ signal: off.signal }).onclose = () => {
      if (host.dataset['leaves'] !== undefined) return;
      if (at > 0) back();
      else leaves();
      minds();
    };
  };
  // The prices of this moment, as soon as the app has read them.
  addEventListener(
    `${HOST}:prices`,
    (e) => {
      const told = (e as CustomEvent<Told>).detail;
      if (told.today) reads(told.today);
      for (const { id, price, move, up, ny, way } of at > 0 ? [] : told.four) {
        const row = parts[0].querySelector(`.pa-row[data-id="${id}"]`);
        if (!row) continue;
        const [mid, end] = [row.children[2]!, row.children[3]!];
        if (way && !mid.firstChild) mid.innerHTML = line(way, up);
        // It appears once, and from then on only the figures change.
        if (!row.classList.contains('live')) end.innerHTML = '<b></b><small></small>';
        row.classList.add('live');
        const [is, by] = [end.children[0]!, end.children[1]!];
        is.textContent = price;
        by.textContent = move;
        by.className = wentOf({ up, ny });
      }
    },
    hears,
  );
  // A market whose own picture doesn't come keeps its letters.
  host.addEventListener('error', (e) => (e.target as Element).matches('.own img') && (e.target as Element).remove(), {
    ...hears,
    capture: true,
  });
  // The app says that something is missing: nothing may lie over that.
  const seen = new MutationObserver(() => {
    if (document.querySelector('#stopped, #root .waiting')) over();
  });

  const stand = (): void => {
    if (shut) return;
    document.body.append(host);
    if (root) root.inert = true;
    paints(false);
    seen.observe(document.body, { childList: true, subtree: true });
    // It opens where they were, after a page that loaded again.
    turnTo(Math.min(kept(), most()));
    minds();
    glass.focus({ preventScroll: true });
    if (!calm()) host.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  };
  const late = <T>(after: T): Promise<T> => new Promise((go) => setTimeout(go, LETTERS_MS, after)),
    letters = document.fonts?.load?.('500 14px Glass').catch(() => undefined);
  void Promise.all([Promise.race([known(), late(false)]), letters && Promise.race([letters, late(undefined)])]).then(([is]) => {
    if (!is) stand();
  });
}
