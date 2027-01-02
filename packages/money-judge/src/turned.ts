/** The same `Date`, but for what it is now. */
export function turned(now: () => number): DateConstructor {
  const real = Date;
  return new Proxy(real, {
    construct: (target, args, as) => Reflect.construct(target, args.length === 0 ? [now()] : args, as),
    apply: () => new real(now()).toString(),
    get: (target, name) => (name === 'now' ? now : Reflect.get(target, name)),
  });
}
