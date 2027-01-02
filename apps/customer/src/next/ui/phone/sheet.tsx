/**
 * A sheet of glass from below. It rises over the page, which steps back a little. It follows the finger from anywhere on its head, and from its
 * first line when it is scrolled to the top; let go it keeps the finger's speed; in the air it can be taken again. From the left edge it is
 * pushed aside: one step back. A coin rises out of the line that was pressed, and goes back into it.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import { ColIs, HouseIs, Sign, type Col, type House } from '../columns/kit.tsx';
import { Guard } from '../columns/guard.tsx';
import { PageOf } from '../columns/pages.tsx';
import { goBack } from '../columns/later.tsx';
import { Times } from '../columns/times.tsx';
import type { Page } from '../columns/trail.ts';
import { AddMoney } from './add.tsx';
import { CoinSlim, PhoneCoin } from './coin.tsx';
import { PhoneDeal } from './deal.tsx';
import { Feedback } from '../../base/feedback.tsx';
import { AlertForm, CloseForm, ExitForm, MarginForm, SellForm, SendForm, ShiftForm, TradeForm } from './forms.tsx';
import { Lens } from './lens.tsx';
import { BehindSheet } from './pool.tsx';
import { firstPicture } from '../../base/first-picture.ts';
import type { Asked } from './compared.ts';
import { Opens, useOpens, type Any, type Open } from './opens.ts';
import type { Keyboard } from './keyboard.ts';
import { useKeyboard } from './keyboard.ts';
import { MarketsList } from './room-markets.tsx';
import { Slide, depthOf, give, rest, type Part } from './slide.ts';
import { usePro } from './pro-way.ts';
import { PhoneLeave, PhoneSure, PhoneSureMoney, PhoneSureSell } from './sure.tsx';
import { InShop } from '../../speech/in-shop.tsx';
import { ShareTrade, TakenForm } from './taken.tsx';
import { PhoneSureWallet, PhoneSwap, PhoneWalletOrder, PhoneWalletPlace } from '../from-wallet/phone.tsx';
import { GoOnPaying, PhoneCollect, PhonePaid, PhonePay, PhoneSurePay } from '../pay/phone.tsx';
import { AccountSheet } from '../you/sheet.tsx';
import { EDGE, SWIPES, type From } from './touch.ts';
import { useOnLayout } from '../columns/kept.ts';

export interface Sheet {
  id: number;
  page: Any;
  out: boolean;
  /** The line it was opened from. */ line: From | null;
  /** What had the focus when it was opened. */ back?: HTMLElement | null;
  /** The comparison it was chosen from. */ asked?: Asked | undefined;
}
/** Pages that need the whole height. The others come up only as high as they need, so that everything on them is near the thumb and what they are about stays in sight. */
/** Forms and reviews: whoever says or confirms an amount has to read it, also while amounts are hidden. */
const FORMS: ReadonlySet<string> = new Set([
  'sure',
  'leave',
  'suremoney',
  'suresell',
  'sell',
  'trade',
  'swap',
  'exit',
  'close',
  'shift',
  'send',
  'pay',
  'surepay',
  'surewallet',
  'add',
]);
const TALL = new Set([
  'coin',
  'deal',
  'markets',
  'activity',
  'worth',
  'taxes',
  'checklist',
  'months',
  'place',
  'next',
  'away',
  'month',
  'trades',
  'money',
  'order',
]);
const tall = (p: Any): boolean => (p.k === 'account' ? !p.act || p.act.do === 'news' || p.act.do === 'keys' : TALL.has(p.k));

/** Somebody asked for less movement. */
const quiet = matchMedia('(prefers-reduced-motion: reduce)');
/** How far below its place a sheet is out of sight, how near the left edge a push aside begins, and how far ahead a throw is thought through, in ms. */
const GONE = 30,
  AHEAD = 420;
export interface SheetProps {
  sheet: Sheet;
  at: number;
  /** Its place among everything that is drawn. */ z: number;
  next: Page | null;
  from: Page['k'] | null;
  top: boolean;
  close(): void;
  /** It was taken out of the air and put back. False: something else took its place meanwhile. */ stay(): boolean;
  /** It is out of sight. */ gone(): void;
  /** What stepped back behind it, or null when that stays back for another sheet. */ under(): HTMLElement | null;
  /** What became of the last orders (`sent.tsx`), over its foot. */ said?: ReactNode;
}
/** It comes down after the keyboard: the way its style gives it, and no second one over that. */
const comesDown = (box: HTMLElement): boolean =>
  box.getAnimations().some((x) => 'transitionProperty' in x && x.transitionProperty === 'max-height');
/** So far up, and the name at the top of a page is out of sight: from there on it stands in the narrow line. The keyboard likes to stop just past it. */
const NAME_UP = 22;
export function SheetIs({ sheet, at, z, next, from, close, top, stay, gone, under, said }: SheetProps): JSX.Element {
  const el = useRef<HTMLDivElement>(null),
    veil = useRef<HTMLDivElement>(null),
    keys = useKeyboard(),
    types = keys.types,
    move_ = useRef<{ fly(out: boolean, v?: number): void } | null>(null),
    speed = useRef(0),
    /** It stood in its place once. */ stood = useRef(false),
    /** The finger on it came down while it was still on its way up. */ hasty = useRef(false);
  const col = useMemo<Col>(() => ({ lane: 'sheet', at, pick: null, span: 1, rows: 34, next, from }), [at, next, from]);
  // Bind this sheet's stable id so async callbacks (e.g. a receipt arriving after the review was dismissed) never overwrite a newer sheet at its old index.
  const parentOpen = useOpens(),
    parentHouse = useContext(HouseIs),
    sheetOpen = useCallback<Open>(
      (page, to, fromId) => parentOpen(page, to, fromId ?? (to === at ? sheet.id : undefined)),
      [parentOpen, at, sheet.id],
    ),
    sheetHouse = useMemo<House>(() => ({ ...parentHouse, open: (_lane, to, _id, page) => sheetOpen(page, to) }), [parentHouse, sheetOpen]);
  // The keyboard makes the sheet shorter: the field that is typed in stays whole, also above a button that is held at the bottom, and also when the next one is touched.
  useEffect(() => {
    if (!types || !top) return;
    /** `most`: only what was covered by less than that. Whoever scrolled away from the field stays where they are. */
    const see = (most = Infinity): void => {
      const f = document.activeElement?.closest('label') ?? document.activeElement,
        body = el.current?.querySelector<HTMLElement>('.sh-body') ?? null;
      if (!body || !f || !body.contains(f)) return;
      const b = body.getBoundingClientRect(),
        r = f.getBoundingClientRect(),
        below = r.bottom - b.bottom + (body.querySelector<HTMLElement>('.hold-box')?.offsetHeight ?? 0) + 8,
        above = b.top + (body.scrollTop > NAME_UP ? 44 : 0) - r.top;
      if (below > 0) body.scrollTop += below <= most ? below : 0;
      else if (above > 0 && most === Infinity) body.scrollTop -= above;
    };
    see();
    const box = el.current!,
      on = (): void => {
        requestAnimationFrame(() => see());
      };
    // A sentence that comes to the button at the bottom while somebody types takes its room from here (#18811).
    const body = box.querySelector<HTMLElement>('.sh-body');
    let tall = body?.offsetHeight ?? 0;
    const less = new ResizeObserver(() => {
      const by = tall - (tall = body!.offsetHeight);
      if (by > 0) see(by + 8);
    });
    if (body) less.observe(body);
    box.addEventListener('focusin', on);
    return () => {
      less.disconnect();
      box.removeEventListener('focusin', on);
    };
  }, [types, keys, top]);
  // The page is drawn again with every price; the finger's hold on the sheet outlives that.
  const latest = useRef({ close, stay, gone, under, out: sheet.out });
  latest.current = { close, stay, gone, under, out: sheet.out };
  useOnLayout([], () => {
    const box = el.current!,
      cover = veil.current!,
      line = sheet.line;
    let aside = false,
      high = box.offsetHeight,
      behind: HTMLElement | null = null;
    // ---- out of its line: the face and the name stand where they stood on it, and everything else comes to them
    const head = line && box.querySelector<HTMLElement>('.c-face'),
      title = line && box.querySelector<HTMLElement>('.c-name b'),
      other = line ? [...box.querySelectorAll<HTMLElement>('.sh-body>:not(.c-head),.c-name small,.c-acts,.sh-head,.lensed')] : [];
    const spot = (x: Element): { x: number; y: number; h: number; left: number } => {
      const r = x.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height, left: r.left };
    };
    let morph: { p: number; dx: number; s: number; nx: number; ny: number; ns: number } | null = null;
    const own =
      head && title
        ? { f: spot(head.firstElementChild ?? head), t: spot(title), px: parseFloat(getComputedStyle(title).getPropertyValue('font-size')) }
        : null;
    /** Where the line stands now, as if the page behind stood in its place. Null when it is gone or out of sight. */
    const find = (): typeof morph => {
      if (!line || !own || !line.el.isConnected) return null;
      const page = line.el.closest<HTMLElement>('.sh,.scene'),
        b = page?.getBoundingClientRect();
      if (!page || !b || !b.width) return null;
      const z = b.width / page.offsetWidth,
        back = (r: ReturnType<typeof spot>): ReturnType<typeof spot> => ({
          x: page.offsetLeft + (r.x - b.left) / z,
          y: page.offsetTop + (r.y - b.top) / z,
          h: r.h / z,
          left: page.offsetLeft + (r.left - b.left) / z,
        }),
        f = back(spot(line.face)),
        t = back(spot(line.name));
      if (!f.h || f.y < 40 || f.y > innerHeight - 40) return null;
      return {
        p: Math.max(0, f.y - own.f.y),
        dx: f.x - own.f.x,
        s: f.h / own.f.h,
        nx: t.left - own.t.left,
        ny: t.y - f.y - (own.t.y - own.f.y),
        ns: parseFloat(getComputedStyle(line.name).getPropertyValue('font-size')) / own.px,
      };
    };
    const hide = (on: boolean): void => {
      for (const x of line ? [line.face, line.name] : []) x.style.visibility = on ? 'hidden' : '';
    };
    const size = (): number => (aside ? box.offsetWidth + 20 : high + GONE),
      draw = (p: number, k: number): Part[] => {
        const seen = 1 - Math.max(0, Math.min(1, Math.max(p / size(), k))),
          out: Part[] = [
            { el: box, css: { transform: aside ? `translate3d(${p.toFixed(2)}px,0,0)` : `translate3d(0,${p.toFixed(2)}px,0)` } },
            { el: cover, css: { opacity: seen.toFixed(3) } },
          ];
        if (!morph || !head || !title) return out;
        const m = morph,
          rest_ = (1 - k).toFixed(3),
          glass = Math.min(1, (1 - k) * 1.6).toFixed(3);
        out.push(
          { el: box, pseudo: true, css: { opacity: glass } },
          { el: head, css: { transform: `translate(${(m.dx * k).toFixed(2)}px,0) scale(${(1 + (m.s - 1) * k).toFixed(4)})` } },
          {
            el: title,
            css: {
              transform: `translate(${(m.nx * k).toFixed(2)}px,${(m.ny * k).toFixed(2)}px) scale(${(1 + (m.ns - 1) * k).toFixed(4)})`,
            },
          },
        );
        for (const x of other) out.push({ el: x, css: { opacity: rest_ } });
        return out;
      };
    const slide = new Slide(draw, true),
      deep = (): Slide | null => {
        const u = latest.current.under();
        if (u) behind = u;
        return u ? depthOf(u) : null;
      };
    const place = (p: number): void => {
      slide.set(p, slide.k * 0.7 < 0.02 ? 0 : slide.k * 0.7);
      deep()?.set(Math.max(0, Math.min(1, p / size())) * 1000);
    };
    /** The bent light in its edge (lens.tsx) goes along with whatever begins to move. */
    const stir = (): void => {
      box.dispatchEvent(new Event('transitionrun'));
    };
    const before = sheet.back ?? (document.activeElement as HTMLElement | null);
    /** They were led back to what opened it, while it still flies. */
    let led = false;
    const fly = (out: boolean, v = 0): void => {
      const d = deep(),
        h = size();
      const on = document.activeElement as HTMLElement | null;
      if (out && on && box.contains(on)) {
        on.blur();
        goBack(before);
        led = true;
      }
      if (!out) {
        // Taken out of the air and put back: they are on it again.
        if (led) box.focus({ preventScroll: true });
        led = false;
        hide(true);
        stir();
        slide.go(0, v, 0, () => {
          box.dataset['still'] = '';
          stood.current = true;
          stir();
        });
        d?.go(0, (v / h) * 1000, 0);
        return;
      }
      // Thrown past its line it goes on down; everywhere else it goes back into it.
      const home = aside ? null : find(),
        into = home && slide.p <= home.p + 40 ? home : null;
      hide(!!into);
      if (into) morph = into;
      delete box.dataset['still'];
      stir();
      const end = (): void => {
        hide(false);
        const u = behind;
        if (u && d && latest.current.under() === u) rest(u);
        latest.current.gone();
      };
      if (into) slide.go(into.p, v, 1, end);
      else slide.go(h, Math.max(v, 0), slide.k, end, h - GONE);
      d?.go(1000, (v / h) * 1000, 0);
    };
    move_.current = { fly };
    if (!latest.current.out) {
      box.setAttribute('aria-label', box.querySelector('h2,.c-name b,.s-head b')?.textContent ?? 'Page');
      if (top) box.focus({ preventScroll: true });
    }
    morph = find();
    if ((!top || firstPicture()) && !latest.current.out) {
      // Mounted behind the door, or the first thing somebody sees of the app: it rests in its place, and nothing moves.
      slide.set(0, 0);
      deep()?.set(0);
      box.dataset['still'] = '';
      stood.current = true;
    } else {
      if (morph) slide.set(morph.p, 1);
      else slide.set(size(), 0);
      fly(latest.current.out);
    }
    // It grew or shrank, because something was read or chosen. On its way its upper edge goes on from where it is; standing, that edge glides there, and the button at its foot stays under the thumb.
    let swell: Animation | null = null;
    const grow = new ResizeObserver(() => {
      if (swell) return;
      const h = box.offsetHeight,
        was = high,
        by = h - was;
      high = h;
      if (!by || aside || latest.current.out || box.classList.contains('typing') || comesDown(box)) return;
      if (slide.flying) {
        const v = slide.hold();
        slide.set(slide.p + by);
        fly(false, v);
      } else if (!taken && !caught && !quiet.matches) {
        grow.unobserve(box);
        swell = box.animate([{ height: `${was}px` }, { height: `${h}px` }], { duration: 190, easing: 'cubic-bezier(.2,.7,.2,1)' });
        swell.onfinish = swell.oncancel = () => {
          swell = null;
          high = box.offsetHeight;
          if (box.isConnected) grow.observe(box);
        };
      }
    });
    grow.observe(box);

    // ---- the finger
    let x0 = 0,
      y0 = 0,
      t0 = 0,
      p0 = 0,
      may = false,
      side = false,
      taken = false,
      caught = false,
      late = false,
      trace: { t: number; at: number }[] = [];
    const start = (e: TouchEvent): void => {
      const t = e.touches[0];
      if (!t || e.touches.length > 1 || e.defaultPrevented) {
        if (taken) let_(true);
        may = false;
        return;
      }
      const target = e.target as HTMLElement,
        body = box.querySelector<HTMLElement>('.sh-body'),
        slim = !!box.querySelector('.sh-slim.on') && t.clientY < box.getBoundingClientRect().top + 58,
        field = target.closest('input');
      x0 = t.clientX;
      y0 = t.clientY;
      t0 = e.timeStamp;
      taken = caught = late = false;
      trace = [];
      side = !SWIPES && x0 < EDGE && !target.closest('.hold-box');
      may =
        !target.closest('.hold-box,.found') &&
        !(field && field === document.activeElement) &&
        (slim || !!target.closest('.sh-head') || (body?.scrollTop ?? 0) <= 0);
      // In the air: the finger takes it where it is. Nearly there it goes on by itself.
      if (slide.flying && latest.current.out) {
        late = may = true;
        side = false;
        return;
      }
      if (slide.flying) {
        const v = slide.hold();
        if (slide.p < 14) {
          fly(false, v);
          return;
        }
        deep()?.hold();
        caught = may = true;
      }
    };
    const move = (e: TouchEvent): void => {
      const t = e.touches[0];
      if (!t || (!may && !side) || (e.defaultPrevented && !taken)) {
        may = side = false;
        return;
      }
      const dx = t.clientX - x0,
        dy = t.clientY - y0;
      if (!taken) {
        if (Math.abs(dx) + Math.abs(dy) < 2) return;
        const pushed = side && !caught && !late && dx > 0 && dx > Math.abs(dy);
        if (pushed) aside = true;
        else if (
          !may ||
          (Math.abs(dx) > Math.abs(dy) && !caught && !late) ||
          (dy < 0 && !caught && !late && !(e.target as HTMLElement).closest('.sh-head') && canScroll(e.target as HTMLElement, box))
        ) {
          may = side = false;
          return;
        }
        if (!e.cancelable) {
          may = side = false;
          return;
        }
        taken = true;
        hasty.current = false;
        if (!pushed && !caught && !late) aside = false;
        // Only a drag can catch a sheet on its way out.
        if (late) {
          late = false;
          caught = true;
          slide.hold();
          deep()?.hold();
        }
        // A busy phone may tell a whole throw as one move: only the first few px, which it needs to know what is meant, are taken off.
        if (!caught) {
          x0 += Math.sign(dx) * Math.min(8, Math.abs(dx));
          y0 += Math.sign(dy) * Math.min(8, Math.abs(dy));
        }
        p0 = slide.p;
        trace = [{ t: t0, at: p0 }];
        high = box.offsetHeight;
        delete box.dataset['still'];
        if (!aside) morph = morph && slide.k > 0 ? morph : null;
      }
      e.preventDefault();
      const by = p0 + (aside ? t.clientX - x0 : t.clientY - y0),
        p = by > 0 ? by : aside ? 0 : -give(-by, 26);
      trace.push({ t: e.timeStamp, at: p });
      while (trace.length > 2 && e.timeStamp - trace[1]!.t > 60) trace.shift();
      place(p);
    };
    const let_ = (back: boolean, at = 0): void => {
      const was = taken;
      may = side = taken = false;
      if (!was && !caught) return;
      caught = false;
      const a = trace[0],
        z_ = trace.at(-1),
        v = a && z_ && z_.t > a.t && at - z_.t < 70 ? (z_.at - a.at) / (z_.t - a.t) : 0,
        h = size(),
        p = slide.p,
        out = back ? false : !was ? latest.current.out : v > -0.15 && p + v * AHEAD > Math.min(h * 0.5, 340);
      if (out === latest.current.out) {
        fly(out, v);
        return;
      }
      speed.current = v;
      if (out) latest.current.close();
      else if (!latest.current.stay()) fly(true, 0);
    };
    const end = (e: TouchEvent): void => {
        if (e.touches.length) return;
        if (!late || taken) {
          // Neither its click nor the focus of a field: the finger never saw what lies there now.
          if (hasty.current) e.preventDefault();
          hasty.current = false;
          let_(false, e.timeStamp);
          return;
        }
        // A tap that began on the sheet belongs to it, even as a button appears underneath.
        late = may = false;
        e.preventDefault();
      },
      cancel = (): void => {
        hasty.current = false;
        let_(true);
      };
    const edge = (e: TouchEvent): void => {
      if (!SWIPES && (e.touches[0]?.clientX ?? 99) < EDGE) start(e);
    };
    for (const [x, f] of [
      [box, start],
      [cover, edge],
    ] as const) {
      x.addEventListener('touchstart', f, { passive: true });
      x.addEventListener('touchmove', move, { passive: false });
      x.addEventListener('touchend', end, { passive: false });
      x.addEventListener('touchcancel', cancel);
    }
    // Who doesn't see it stands on it when it comes, and where they were when it is gone.
    return () => {
      // A moment later: the page under it can't take the focus before it may be used again.
      queueMicrotask(() => goBack(before));
      grow.disconnect();
      slide.set(slide.p, slide.k);
      hide(false);
      for (const [x, f] of [
        [box, start],
        [cover, edge],
      ] as const) {
        x.removeEventListener('touchstart', f);
        x.removeEventListener('touchmove', move);
        x.removeEventListener('touchend', end);
        x.removeEventListener('touchcancel', cancel);
      }
    };
  });
  const was = useRef(sheet.out);
  useLayoutEffect(() => {
    if (was.current === sheet.out) return;
    was.current = sheet.out;
    const v = speed.current;
    speed.current = 0;
    move_.current?.fly(sheet.out, v);
  }, [sheet.out]);
  // What the page is about stays in sight when it is pushed up under its own button.
  const [slim, thin] = useState<string | null>(null);
  useEffect(() => {
    const box = el.current!,
      f = (): void => {
        const b = box.querySelector<HTMLElement>('.sh-body'),
          over = (b?.scrollTop ?? 0) > NAME_UP;
        thin(over ? (b!.querySelector('h2,.c-name b,.s-head b')?.textContent ?? '') : null);
      };
    box.addEventListener('scroll', f, { capture: true, passive: true });
    return () => box.removeEventListener('scroll', f, true);
  }, []);
  const p = sheet.page,
    pro = usePro(useContext(HouseIs)?.plug).on && p.k === 'trade',
    upright = pro || tall(p),
    on = !sheet.out;
  /** The second of two quick taps lands beside a sheet that is still on its way up, and isn't meant to shut it (#19764). It counts from where the finger came down. */
  const early = useRef(false),
    rises = (): boolean => el.current?.dataset['still'] === undefined,
    beside = (): void => {
      const soon = early.current || rises();
      early.current = false;
      if (!soon) close();
    };
  return (
    <>
      <div
        ref={veil}
        className={`sh-veil${on ? ' on' : ''}`}
        onPointerDown={() => {
          early.current = rises();
        }}
        onClick={top ? beside : undefined}
        style={{ zIndex: 20 + z * 2 }}
      />
      <div
        ref={el}
        className={`sh${on ? ' on' : ''}${top ? '' : ' beneath'}${upright ? ' tall' : ''}${types && top ? ' typing' : ''}`}
        style={{ zIndex: 21 + z * 2, ...(types && top ? between(keys, upright) : {}) }}
        role="dialog"
        aria-modal="true"
        data-page={p.k}
        data-id={sheet.id}
        tabIndex={-1}
        // The second of two quick taps lands on whatever the rising sheet carries past the finger, and nobody picked that (#19917).
        onPointerDownCapture={(e) => {
          hasty.current = on && !stood.current;
          if (hasty.current) e.stopPropagation();
        }}
        onClickCapture={(e) => {
          if (hasty.current) {
            e.preventDefault();
            e.stopPropagation();
          }
          hasty.current = false;
        }}
      >
        <Lens sheet edge={18} covered={!top} />
        <div className={`sh-slim${slim === null ? '' : ' on'}`} aria-hidden={slim === null} inert={!on}>
          {p.k === 'coin' ? <CoinSlim id={p.id} /> : <b>{slim ?? ''}</b>}
        </div>
        <div className="sh-head" inert={!on}>
          <i className="grab" />
          <Feedback />
          <button type="button" className="sh-x" aria-label="Close this page" onClick={close}>
            <Sign of="shut" />
          </button>
        </div>
        <HouseIs.Provider value={sheetHouse}>
          <Opens.Provider value={sheetOpen}>
            <ColIs.Provider value={col}>
              <div className={`sh-in${p.k === 'coin' ? ' coinpage' : ''}`} data-open={FORMS.has(p.k) || undefined} inert={!on}>
                <BehindSheet.Provider value={!top}>
                  <Guard close={close}>{body(p, at)}</Guard>
                </BehindSheet.Provider>
                {said}
              </div>
            </ColIs.Provider>
          </Opens.Provider>
        </HouseIs.Provider>
      </div>
    </>
  );
}

/** While somebody types, the sheet stands in the part of the page that can be seen: over the keyboard, and under where an iPhone moved the page up. */
const between = ({ lift, pan }: Keyboard, tall: boolean): CSSProperties =>
  !lift && !pan
    ? {}
    : tall
      ? { top: `calc(var(--top) + ${pan + 8}px)`, bottom: lift }
      : { bottom: lift + 6, maxHeight: `calc(100% - ${lift + pan + 14}px - var(--top))` };

/** Whether what the finger is on can still be pushed up. If not, a sheet that is pulled up gives a little instead. */
function canScroll(x: HTMLElement | null, box: HTMLElement): boolean {
  for (; x && x !== box; x = x.parentElement)
    if (
      x.scrollHeight > x.clientHeight + 1 &&
      x.scrollTop + x.clientHeight < x.scrollHeight - 1 &&
      /auto|scroll/.test(getComputedStyle(x).overflowY)
    )
      return true;
  return false;
}

/** What stands in a sheet: the phone's own pages where it has them, the shared ones where a list is all it takes. */
function body(p: Any, at: number): JSX.Element {
  switch (p.k) {
    case 'coin':
      return <PhoneCoin id={p.id} at={at} />;
    case 'deal':
      return <PhoneDeal {...p} at={at} />;
    case 'sure':
      return (
        <div className="sh-body">
          <PhoneSure draft={p.draft} said={p.said} beside={p.beside} at={at} />
        </div>
      );
    case 'leave':
      return (
        <div className="sh-body">
          <PhoneLeave at={at} />
        </div>
      );
    case 'suremoney':
      return (
        <div className="sh-body">
          <InShop is={!!p.shop}>
            <PhoneSureMoney draft={p.draft} at={at} shop={p.shop} />
          </InShop>
        </div>
      );
    case 'suresell':
      return (
        <div className="sh-body">
          <PhoneSureSell ask={p.ask} at={at} />
        </div>
      );
    case 'sell':
      return <PhoneSwap id={p.id} way="sell" at={at} alone={<SellForm id={p.id} at={at} />} />;
    case 'trade':
      return <TradeForm page={p} at={at} />;
    case 'taken':
      return <TakenForm at={at} />;
    case 'share':
      return <ShareTrade market={p.market} />;
    case 'swap':
      return (
        <PhoneSwap
          id={p.id}
          way={p.way}
          {...(p.amount ? { amount: p.amount } : {})}
          {...(p.at ? { first: p.at } : {})}
          {...(p.from ? { from: p.from } : {})}
          at={at}
        />
      );
    case 'surewallet':
      return (
        <div className="sh-body">
          <PhoneSureWallet ask={p.ask} at={at} />
        </div>
      );
    case 'fromwallet':
      return (
        <div className="sh-body">
          {p.id ? <PhoneWalletOrder id={p.id} at={at} /> : <PhoneWalletPlace />}
          <div className="sh-end" />
        </div>
      );
    case 'exit':
      return <ExitForm id={p.id} market={p.market} what={p.what} {...(p.at ? { first: p.at } : {})} at={at} />;
    case 'margin':
      return (
        <MarginForm id={p.id} market={p.market} {...(p.way ? { way: p.way } : {})} {...(p.amount ? { amount: p.amount } : {})} at={at} />
      );
    case 'close':
      return <CloseForm id={p.id} market={p.market} {...(p.share ? { share: p.share } : {})} at={at} />;
    case 'shift':
      return <ShiftForm from={p.from} to={p.to} {...(p.amount ? { amount: p.amount } : {})} at={at} />;
    case 'send':
      return (
        <SendForm
          to={p.to}
          name={p.name}
          {...(p.asset ? { asset: p.asset } : {})}
          {...(p.amount ? { amount: p.amount } : {})}
          {...(p.note ? { said: p.note } : {})}
          {...(p.from ? { leaves: p.from } : {})}
          at={at}
        />
      );
    case 'pay':
      return <PhonePay asked={p} at={at} />;
    case 'surepay':
      return (
        <div className="sh-body">
          <PhoneSurePay draft={p.draft} at={at} simulated={p.simulated} />
        </div>
      );
    case 'collect':
      return (
        <div className="sh-body">
          <PhoneCollect at={at} />
        </div>
      );
    case 'move':
      return (
        <div className="sh-body">
          <InShop is={!!p.shop}>
            <PageOf page={p} />
            <GoOnPaying id={p.id} at={at} />
          </InShop>
          <div className="sh-end" />
        </div>
      );
    case 'paid':
      return (
        <div className="sh-body">
          <PhonePaid id={p.id} at={at} />
        </div>
      );
    case 'markets':
      return (
        <div className="sh-body">
          <header>
            <Sign of="wallet" />
            <div className="title">
              <h2>Buy a coin</h2>
              <p>Pick one, then say how much</p>
            </div>
          </header>
          <MarketsList buy at={at} />
          <div className="sh-end" />
        </div>
      );
    case 'alert':
      return (
        <AlertForm
          id={p.id}
          market={p.market}
          {...(p.at ? { first: p.at } : {})}
          {...(p.since === undefined ? {} : { since: { t: p.since, step: p.step ?? '1h' } })}
          at={at}
        />
      );
    case 'add':
      return (
        <div className="sh-body">
          <AddMoney />
          <div className="sh-end" />
        </div>
      );
    case 'worth':
      return <Worth />;
    case 'account':
      return <AccountSheet act={p.act} at={at} />;
    default:
      return (
        <div className="sh-body">
          <PageOf page={p} />
          <div className="sh-end" />
        </div>
      );
  }
}
/** Everything he has. The desktop's page counts its past from a line of its own; the phone's line stands on Home, so here only the spans show. */
function Worth(): JSX.Element {
  const h = useContext(HouseIs),
    times = useMemo(() => new Times(h.plug), [h.plug]),
    mine = useMemo<House>(() => ({ ...h, times }), [h, times]);
  useEffect(() => () => times.close(), [times]);
  return (
    <HouseIs.Provider value={mine}>
      <div className="sh-body">
        <PageOf page={{ k: 'worth' }} />
        <div className="sh-end" />
      </div>
    </HouseIs.Provider>
  );
}
