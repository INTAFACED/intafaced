/**
 * What this page keeps of a made wallet is there for whoever is signed in, and goes with them: when they sign out, when somebody else signs in, and when a
 * tab wakes up with another person than before. An answer that is still missing isn't lost by that: our service noted what it handed in.
 */
const forgets = new Set<() => void>();
export const onWalletLeaving = (forget: () => void): void => void forgets.add(forget);

let visits = 0;
/** Another number means that whoever was here has left since, also when it is the same person who signed in again. Nothing of theirs goes on then. */
export const visitNow = (): number => visits;

const MARK = 'if.embedded-wallet.';
/** Whose the rest is. It stays with the tab, so one that is opened again knows. */
const WHOSE = `${MARK}whose`;
let here: string | null | undefined;

const drop = (from: Storage): void => {
  for (const key of Object.keys(from)) if (key.startsWith(MARK)) from.removeItem(key);
};
/** `who`: the person who is signed in now. Null: nobody. */
export function walletOf(who: string | null): void {
  let was = here ?? null;
  try {
    was ??= sessionStorage.getItem(WHOSE);
  } catch {
    // Nothing is kept here at all.
  }
  here = who;
  if (who !== null && who === was) return;
  visits += 1;
  for (const forget of forgets) forget();
  try {
    drop(sessionStorage);
    drop(localStorage);
    if (who !== null) sessionStorage.setItem(WHOSE, who);
  } catch {
    // Nothing is kept here at all.
  }
}
