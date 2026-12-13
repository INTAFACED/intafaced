import { useEffect, useRef } from 'react';

type FollowedEvent = 'pointermove' | 'pointerup' | 'pointercancel';
const FOLLOWED: readonly FollowedEvent[] = ['pointermove', 'pointerup', 'pointercancel'];

export interface FollowContext<O, S> {
  element: HTMLElement;
  owner: O;
  session: S;
  follow(): void;
  unfollow(events?: readonly FollowedEvent[]): void;
}

export interface PointerFollow<O, S> {
  session: () => S;
  onDown(event: PointerEvent, ctx: FollowContext<O, S>): void;
  onMove(event: PointerEvent, ctx: FollowContext<O, S>): void;
  onUp(event: PointerEvent, ctx: FollowContext<O, S>): void;
  onCancel(event: PointerEvent, ctx: FollowContext<O, S>): void;
  onAnyUp(event: PointerEvent, ctx: FollowContext<O, S>): void;
  onAnyCancel(event: PointerEvent, ctx: FollowContext<O, S>): void;
  onStop(ctx: FollowContext<O, S>): void;
}

export function usePointerFollow<O, S>(
  element: HTMLElement | null | undefined,
  owner: O | null | undefined,
  spec: PointerFollow<O, S>,
): void {
  const latest = useRef(spec);
  latest.current = spec;
  useEffect(() => {
    if (!element || !owner) return;
    const followed: Record<FollowedEvent, (event: PointerEvent) => void> = {
      pointermove: (event) => latest.current.onMove(event, ctx),
      pointerup: (event) => latest.current.onUp(event, ctx),
      pointercancel: (event) => latest.current.onCancel(event, ctx),
    };
    const ctx: FollowContext<O, S> = {
      element,
      owner,
      session: latest.current.session(),
      follow: () => {
        for (const type of FOLLOWED) window.addEventListener(type, followed[type]);
      },
      unfollow: (events = FOLLOWED) => {
        for (const type of events) window.removeEventListener(type, followed[type]);
      },
    };
    const onDown = (event: PointerEvent) => latest.current.onDown(event, ctx);
    const onAnyUp = (event: PointerEvent) => latest.current.onAnyUp(event, ctx);
    const onAnyCancel = (event: PointerEvent) => latest.current.onAnyCancel(event, ctx);
    element.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onAnyUp);
    window.addEventListener('pointercancel', onAnyCancel);
    return () => {
      element.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onAnyUp);
      window.removeEventListener('pointercancel', onAnyCancel);
      ctx.unfollow();
      latest.current.onStop(ctx);
    };
  }, [element, owner]);
}

export function useTouchAction(element: HTMLElement | null | undefined, value: string | null): void {
  useEffect(() => {
    if (!element) return;
    const before = element.style.touchAction;
    if (value !== null) element.style.touchAction = value;
    return () => {
      element.style.touchAction = before;
    };
  }, [element, value]);
}

export function useAttributeChanges(
  element: HTMLElement | null | undefined,
  attributes: readonly string[],
  onChange: () => void,
  onStop?: () => void,
): void {
  const latest = useRef({ onChange, onStop });
  latest.current = { onChange, onStop };
  useEffect(() => {
    if (!element || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => latest.current.onChange());
    observer.observe(element, { attributes: true, attributeFilter: [...attributes] });
    return () => {
      observer.disconnect();
      latest.current.onStop?.();
    };
  }, [element, attributes]);
}

export interface AttachableSeries {
  attachPrimitive(primitive: unknown): void;
  detachPrimitive(primitive: unknown): void;
}

export interface SeriesPrimitive<S> {
  bind(series: S): void;
}

export interface PrimitiveBinding<S> {
  onAttach?: (element: HTMLElement, series: S) => void;
  onDetach?: (element: HTMLElement) => void;
  paint: () => void;
  scene: unknown;
}

export function useSeriesPrimitive<S extends AttachableSeries>(
  series: S | null | undefined,
  element: HTMLElement | null | undefined,
  primitive: SeriesPrimitive<S>,
  binding: PrimitiveBinding<S>,
): void {
  const latest = useRef(binding);
  latest.current = binding;
  useEffect(() => {
    if (!series) return;
    primitive.bind(series);
    series.attachPrimitive(primitive);
    if (element) latest.current.onAttach?.(element, series);
    return () => {
      series.detachPrimitive(primitive);
      if (element) latest.current.onDetach?.(element);
    };
  }, [series, element, primitive]);
  const { scene } = binding;
  useEffect(() => {
    latest.current.paint();
  }, [scene]);
}
