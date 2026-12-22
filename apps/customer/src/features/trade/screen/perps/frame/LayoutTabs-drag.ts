const START_PX = 5;
const EDGE_PX = 28;
const EDGE_STEP_PX = 7;

interface Held {
  id: string;
  tab: HTMLElement;
  pointer: number;
  startX: number;
  startScroll: number;
  x: number;
  from: number;
  to: number;
  boxes: { tab: HTMLElement; middle: number; width: number }[];
  gap: number;
  moving: boolean;
}

const LIFTED = 'data-lifted';

export function dragTabs(strip: HTMLElement, idOf: (tab: HTMLElement) => string | undefined, drop: (id: string, to: number) => void) {
  let held: Held | null = null;
  let frame = 0;
  const tabs = () => [...strip.querySelectorAll<HTMLElement>(':scope > .tab-pill')];

  const settle = () => {
    cancelAnimationFrame(frame);
    for (const tab of tabs()) {
      tab.style.removeProperty('translate');
      tab.removeAttribute(LIFTED);
    }
    strip.removeAttribute('data-reordering');
    window.removeEventListener('keydown', escape, true);
    held = null;
  };

  const place = () => {
    if (!held?.moving) return;
    const { boxes, from, tab, gap } = held;
    const own = boxes[from]!;
    const by = held.x - held.startX + strip.scrollLeft - held.startScroll;
    const middle = own.middle + by;
    const rtl = getComputedStyle(strip).direction === 'rtl';
    held.to = boxes.filter((one, at) => at !== from && (rtl ? one.middle > middle : one.middle < middle)).length;
    tab.style.setProperty('translate', `${by}px 0`);
    const step = (own.width + gap) * (rtl ? -1 : 1);
    boxes.forEach((one, at) => {
      if (at === from) return;
      const away = at > from && at <= held!.to ? -step : at < from && at >= held!.to ? step : 0;
      one.tab.style.setProperty('translate', `${away}px 0`);
    });
  };

  const follow = () => {
    if (!held?.moving) return;
    const box = strip.getBoundingClientRect();
    const towards = held.x < box.left + EDGE_PX ? -1 : held.x > box.right - EDGE_PX ? 1 : 0;
    const before = strip.scrollLeft;
    if (towards) strip.scrollLeft += towards * EDGE_STEP_PX;
    if (strip.scrollLeft !== before) place();
    frame = requestAnimationFrame(follow);
  };

  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !held?.moving) return;
    e.preventDefault();
    e.stopPropagation();
    settle();
  };

  const down = (e: PointerEvent) => {
    const tab = e.target instanceof Element ? e.target.closest('.tab-main')?.closest<HTMLElement>('.tab-pill') : null;
    const id = tab ? idOf(tab) : undefined;
    if (!tab || !id || e.button !== 0 || e.pointerType === 'touch' || e.ctrlKey || e.metaKey) return;
    const all = tabs();
    if (all.length < 2) return;
    const boxes = all.map((one) => {
      const { left, width } = one.getBoundingClientRect();
      return { tab: one, middle: left + width / 2, width };
    });
    const from = all.indexOf(tab);
    held = {
      id,
      tab,
      pointer: e.pointerId,
      startX: e.clientX,
      startScroll: strip.scrollLeft,
      x: e.clientX,
      from,
      to: from,
      boxes,
      gap: parseFloat(getComputedStyle(strip).columnGap) || 0,
      moving: false,
    };
  };

  const move = (e: PointerEvent) => {
    if (!held || e.pointerId !== held.pointer) return;
    held.x = e.clientX;
    if (!held.moving) {
      if (Math.abs(e.clientX - held.startX) < START_PX) return;
      held.moving = true;
      strip.setPointerCapture?.(e.pointerId);
      strip.setAttribute('data-reordering', '');
      held.tab.setAttribute(LIFTED, '');
      window.addEventListener('keydown', escape, true);
      frame = requestAnimationFrame(follow);
    }
    place();
  };

  const swallowClick = () => {
    const swallow = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
  };

  const up = (e: PointerEvent) => {
    if (!held || e.pointerId !== held.pointer) return;
    const { id, from, to, moving } = held;
    settle();
    if (!moving) return;
    swallowClick();
    if (to !== from) drop(id, to);
  };
  const cancel = () => held && settle();

  strip.addEventListener('pointerdown', down);
  strip.addEventListener('pointermove', move);
  strip.addEventListener('pointerup', up);
  strip.addEventListener('pointercancel', cancel);
  return () => {
    cancel();
    strip.removeEventListener('pointerdown', down);
    strip.removeEventListener('pointermove', move);
    strip.removeEventListener('pointerup', up);
    strip.removeEventListener('pointercancel', cancel);
  };
}
