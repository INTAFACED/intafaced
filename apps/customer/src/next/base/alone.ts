/** One change at a time, over every tab of this browser. */
export async function alone<T>(name: string, f: () => T): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (!locks) return f();
  return (await locks.request(name, () => f())) as T;
}
