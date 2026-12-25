/**
 * External: Node 24 has the browser's locks, and shares them between the threads of one process. Test files run in such threads, so two that
 * use the same name would wait for each other. Each file is a browser of its own here, as it is for a person.
 */
const locks = globalThis.navigator?.locks;
if (locks) {
  const request = locks.request.bind(locks);
  const own = crypto.randomUUID();
  Object.defineProperty(locks, 'request', { configurable: true, value: (name, ...rest) => request(`${own}.${name}`, ...rest) });
}
