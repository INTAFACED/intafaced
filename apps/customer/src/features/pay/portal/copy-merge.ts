import { useMemo } from 'react';
import type { ParamValue } from '@intafaced/i18n/t';
import type { CopyCatalog } from '../../../shared/i18n';

type Parameters<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Parameters<Rest> : never;
type Args<S extends string> = [Parameters<S>] extends [never] ? [] : [params: Record<Parameters<S>, ParamValue>];

export type MergedCopy<A extends Record<string, string>, B extends Record<string, string>> = {
  t<K extends keyof (A & B) & string>(key: K, ...args: Args<(A & B)[K]>): string;
  useCopy(): { t: MergedCopy<A, B>['t'] };
};

export function mergeCopy<A extends Record<string, string>, B extends Record<string, string>>(
  shared: CopyCatalog<A>,
  own: CopyCatalog<B>,
  ownMessages: B,
): MergedCopy<A, B> {
  const owns = (key: string) => Object.hasOwn(ownMessages, key);
  type Call = (key: string, ...args: unknown[]) => string;
  const pick =
    (sharedT: Call, ownT: Call): Call =>
    (key, ...args) =>
      owns(key) ? ownT(key, ...args) : sharedT(key, ...args);
  const t = pick(shared.t as unknown as Call, own.t as unknown as Call) as MergedCopy<A, B>['t'];
  function useCopy() {
    const a = shared.useCopy();
    const b = own.useCopy();
    const merged = useMemo(() => pick(a.t as unknown as Call, b.t as unknown as Call) as MergedCopy<A, B>['t'], [a.t, b.t]);
    return { t: merged };
  }
  return { t, useCopy };
}
