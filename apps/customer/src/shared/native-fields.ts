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
