import type { z } from 'zod';

type KeyTree<T> = T extends readonly (infer E)[]
  ? KeyTree<E>[]
  : T extends Date
    ? 'date'
    : T extends object
      ? { -readonly [K in keyof T]-?: KeyTree<T[K]> }
      : 'leaf';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export function answerKeys<Answer>() {
  return <S extends z.ZodType>(
    schema: S &
      (Same<KeyTree<z.input<S>>, KeyTree<Answer>> extends true
        ? unknown
        : { readonly 'the schema and the answer type name different keys': [KeyTree<z.input<S>>, KeyTree<Answer>] }),
  ): S => schema;
}
