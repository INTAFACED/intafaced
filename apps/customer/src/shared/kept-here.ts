/** What this browser won't keep, this page does. */
const inPage = new Map<string, string>();

/** Small notes that outlive a reload, each under a name of its own, so that two tabs that write at once can't lose each other's. */
export const keptHere = {
  names(): string[] {
    const names = new Set(inPage.keys());
    try {
      for (let i = 0; i < localStorage.length; i += 1) names.add(localStorage.key(i) ?? '');
    } catch {}
    return [...names];
  },
  get(name: string): string | null {
    try {
      return inPage.get(name) ?? localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  set(name: string, value: string) {
    try {
      localStorage.setItem(name, value);
      inPage.delete(name);
    } catch {
      inPage.set(name, value);
    }
  },
  drop(name: string) {
    inPage.delete(name);
    try {
      localStorage.removeItem(name);
    } catch {}
  },
};
