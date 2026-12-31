/**
 * The answers to presses that show at once and are saved behind it. Of several presses on one thing only the last one's answer counts: the earlier ones
 * come out as null, however late they arrive, because the thing no longer stands as they left it.
 */
export function lastPress(): <T>(on: string, answer: Promise<T>) => Promise<T | null> {
  const last = new Map<string, Promise<unknown>>();
  return async (on, answer) => {
    last.set(on, answer);
    const is = await answer;
    if (last.get(on) !== answer) return null;
    last.delete(on);
    return is;
  };
}
