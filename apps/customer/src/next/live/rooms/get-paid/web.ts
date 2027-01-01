/** A web shop of theirs, as the Get paid room sees it: its orders, its key, and the book of everything that came in. */
import { BOOK_READ, SHOP_END, SHOP_ORDERS_READ, SHOPS_CREATE, SHOPS_READ } from '@intafaced/get-paid-contract';
import type { HttpTransport, ProcedureRecord } from '@intafaced/contracts/procedure';
import type { ZodType } from 'zod';
import type { Live, Refused } from '../../../plug';
import type { Done, GetPaidPart, WebPart } from '../../../plug/rooms/get-paid';
import { monthOf, named } from '../shop/file';

type Call<T> = ProcedureRecord & HttpTransport & { readonly output: ZodType<T> };
interface Ways {
  theirs<T>(what: string, call: Call<T>): Live<T>;
  sure<T>(call: Call<T>, params: Record<string, string>, body?: unknown): Promise<Done<T>>;
  act<T>(words: string, work: (user: string) => Promise<Done<T>>): Promise<Done<T>>;
  idOf(...of: readonly unknown[]): Promise<string>;
  look(...what: string[]): void;
  no(refused: string, words: string): Refused;
  origin(): string;
  morning: GetPaidPart['morning'];
}
/** Where the plugin listens, under the address of the shop's first page. */
const LISTENS = '/wp-json/intafaced/v1/message';
const MOST_AGAIN = 5;

/** "shop.example" or what stands in their browser. Null: no address of a shop. */
export function shopAt(text: string): { site: string; hook: string } | null {
  const given = text.trim(),
    url = /^https?:\/\//i.test(given) ? given : `https://${given}`;
  if (given === '' || /\s/.test(given) || !URL.canParse(url)) return null;
  const at = new URL(url),
    isHere = at.hostname === 'localhost' || at.hostname === '127.0.0.1';
  if ((at.protocol !== 'https:' && !isHere) || (!at.hostname.includes('.') && !isHere) || at.username || at.password) return null;
  return { site: at.origin, hook: `${at.origin}${at.pathname.replace(/\/+$/, '')}${LISTENS}` };
}

export function webOf({ theirs, sure, act, idOf, look, no, origin, morning }: Ways): WebPart {
  return {
    orders: theirs('web-orders', SHOP_ORDERS_READ),
    shops: theirs('web-shops', SHOPS_READ),
    connect: ({ opened, name, site: text }) =>
      act('Connecting', async (user) => {
        const at = shopAt(text);
        if (at === null) return no('next.site', 'Write the address of your shop, like https://shop.example.');
        let hook: string | undefined = at.hook;
        for (let again = 0; again < MOST_AGAIN; again++) {
          const id = await idOf(user, 'web-shop', opened, name, at, hook ?? null, again),
            made = await sure(SHOPS_CREATE, {}, { id, name, site: at.site, ...(hook === undefined ? {} : { hook }) });
          if (!('done' in made)) {
            if (made.refused !== 'get_paid.hook_refused' || hook === undefined) return made;
            // Messages don't go to this address. The shop then asks for itself, which takes some minutes instead of seconds.
            hook = undefined;
            continue;
          }
          const { shop, key } = made.done;
          look('web-shops');
          if (key !== null) return { done: { shop, key, address: origin() } };
          // The answer with the key got lost, and it is said only once. Nobody has it, so that one ends and there is a new one.
          const gone = await sure(SHOP_END, { id: shop.id });
          if (!('done' in gone)) return gone;
        }
        return no('next.broke', 'The key got lost on the way. Try again.');
      }),
    end: (id) =>
      act('Disconnecting', async () => {
        const done = await sure(SHOP_END, { id });
        look('web-shops');
        return done;
      }),
    async plugin() {
      const [{ pluginFiles }, { zip }] = await Promise.all([import('./plugin-files'), import('./zip')]);
      if (pluginFiles.length === 0) throw new Error('this build has no plugin for a shop');
      return { name: 'intafaced-for-woocommerce.zip', type: 'application/zip', text: zip(pluginFiles) };
    },
    async file(which) {
      const { bookFile } = await import('./book-file'),
        { from, to, name } = monthOf(which),
        book = await sure(BOOK_READ, { from: `${Math.floor(from / 1000)}`, to: `${Math.floor(to / 1000)}` });
      if (!('done' in book)) return book;
      const now = morning.read(),
        { got, back, net, lines } = book.done;
      return {
        done: {
          name: named('get-paid', name),
          type: 'text/csv;charset=utf-8',
          text: bookFile(book.done, 'value' in now && now.value.practice),
          got,
          refunded: back,
          net,
          count: lines.length,
        },
      };
    },
  };
}
