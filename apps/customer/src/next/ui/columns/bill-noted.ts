/** What Search was told of a bill, put into the form in Money. The laptop and the phone each draw that form. */
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { billAsked, type BillAsked } from '../../base/bill-asked.ts';

/** Somebody comes with one. */
export const useBillComes = (): boolean => useSyncExternalStore(billAsked.watch, () => billAsked.read() !== null);

/** `stands`: the form can open now. `open` fills it in. The cursor then goes to the first field that is still empty. */
export function useBillNoted(stands: boolean, open: (bill: BillAsked) => void): RefObject<HTMLFormElement | null> {
  const form = useRef<HTMLFormElement>(null),
    comes = useBillComes(),
    [opened, count] = useState(0);
  const take = useEffectEvent((): void => {
    const bill = billAsked.take();
    if (!bill) return;
    open(bill);
    count((n) => n + 1);
  });
  useEffect(() => {
    if (comes && stands) take();
  }, [comes, stands]);
  useEffect(() => {
    if (!opened) return;
    const frame = requestAnimationFrame(() => {
      const fields = [...(form.current?.querySelectorAll('input') ?? [])];
      (fields.find((one) => !one.value) ?? fields[0])?.focus({ preventScroll: true });
      form.current?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [opened]);
  return form;
}
