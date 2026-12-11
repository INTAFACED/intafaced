/**
 * The native fields of a form kept in step with the form being on screen (garden/no-effect-in-product). When the form
 * leaves, every input and select inside `box` is blanked, so a control the browser still holds keeps no typed value; when
 * React shows the same form again (a development replay), each field takes its value back from `values()` by its name,
 * or stays as it is when `values()` is null. Knows no screen.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';

type Field = HTMLInputElement | HTMLSelectElement;
const fieldsIn = (box: RefObject<HTMLElement | null>) => box.current?.querySelectorAll<Field>('input, select') ?? [];

export function useNativeFields(
  box: RefObject<HTMLElement | null>,
  values: () => Readonly<Record<string, string | undefined>> | null,
): void {
  const latest = useRef(values);
  latest.current = values;
  useLayoutEffect(() => {
    const shown = latest.current();
    if (shown) for (const field of fieldsIn(box)) field.value = shown[field.name] ?? '';
    return () => {
      for (const field of fieldsIn(box)) field.value = '';
    };
  }, [box]);
}
