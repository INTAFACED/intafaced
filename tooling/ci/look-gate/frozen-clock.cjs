const now = Number(process.env.LOOK_GATE_NOW);
if (Number.isFinite(now)) {
  const Real = Date;
  Real.now = () => now;
  globalThis.Date = new Proxy(Real, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length ? args : [now], newTarget === globalThis.Date ? target : newTarget),
    apply: () => new Real(now).toString(),
  });
}
