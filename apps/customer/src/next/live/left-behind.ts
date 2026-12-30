/**
 * What stays in this browser of somebody who isn't signed in any more. Everything kept under a person's name (`intafaced.next.<person>.<name>`) leaves with
 * them, unless it is named here with the reason why it stays. So a new thing goes without anybody remembering it, and `left-behind.test.ts` asks whoever
 * adds one to say which it is. When they come back, the service says what became of whatever left.
 */
import { walletOf } from '../../features/protocol/embedded-wallet/leaving';

/** A `*` at the end stands for anything after it. */
export const STAYS: readonly string[] = [
  // How they set up their screens. Nobody else keeps it, and no balance or amount of money is in it.
  'watchlist',
  'command',
  'desk:desk',
  'desk:boxes',
  'desk:my-layouts',
  'desk:stood',
  'desk:chart*',
  'desk:drawings:*',
  'desk:scans',
  'desk:keys',
  'desk:keys-enabled',
  'desk:order-preferences',
  'desk:order-unit',
  'phone:order-unit',
  'order-margins',
  'had-trades',
  'height-*',
  'first-look-tools',
  'first-look-dismissed',
  // What they were told or have read already, as marks and times: without them it is said a second time.
  'one-line-push-offered',
  'one-line-noticed',
  'answers-read',
  'desk:here',
  'desk:gap-read',
  'desk:trade-read',
  'desk:trade-told',
  // Public prices from the moment they left, for what moved since.
  'seen',
  // A trade of theirs is without its stop. They have to hear that when they come back.
  'desk:bare',
  // Which wallet opens here. None of it is a key.
  'wallet',
  'wallet-passkey',
  'made-wallet',
  // Yes or no: something in their own wallet acts by itself. Without it "Everything is off" would stand there while nobody can ask that wallet.
  'alone-wallet-acts',
];
const stays = (name: string): boolean => STAYS.some((one) => (one.endsWith('*') ? name.startsWith(one.slice(0, -1)) : name === one));

/** These stand where a person's name would, and belong to nobody: public lists, this screen's size, how far the opening came. */
const NOBODYS: ReadonlySet<string> = new Set(['visitor', 'around', 'film', 'size', 'candles', 'list', 'links-at', 'recorded', 'migrated']);
/**
 * A trading account's own begin with its person: `<person>:<wallet>:<exchange>:<account>`. A name without a second part (`home-files`, the version whose
 * files are here) is nobody's either.
 */
const KEY = /^intafaced\.next\.([^.:]+)(?::[^.]*)?\.(.+)$/;
/** Written the other way round, before there was one way: where their protected money lies, what their ideas trade in, and where their orders wait. */
const OTHER = /^if\.next\.(protected-at|ideas-at|orders-at)\.(.+)$/;

/** Takes away what everybody but `who` left. Null: nobody is signed in. */
export function sweep(who: string | null): void {
  walletOf(who);
  try {
    for (const key of Object.keys(localStorage)) {
      const [, first, second] = KEY.exec(key) ?? [],
        [, other, person] = OTHER.exec(key) ?? [],
        [whose, name] = [first ?? person, second ?? other];
      if (whose && name && whose !== who && !NOBODYS.has(whose) && !stays(name)) localStorage.removeItem(key);
    }
  } catch {
    // Nothing is kept here at all.
  }
}
