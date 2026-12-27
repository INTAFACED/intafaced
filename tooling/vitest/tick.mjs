const R = Date;
const real = R.now;
let n = 0;
const next = () => real.call(R) + n++;
globalThis.Date = new Proxy(R, { construct: (t, a, nt) => (a.length ? Reflect.construct(t, a, nt === globalThis.Date ? t : nt) : new R(next())), get: (t, k) => (k === 'now' ? next : t[k]) });
