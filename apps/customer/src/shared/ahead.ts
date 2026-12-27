/**
 * What the desk shows first, asked for while its code is still on the way. Every one of these questions left only once that code ran, in four rounds, each
 * after the answers of the one before, and the desk was drawn anew after each. Now the head script (`app/boot.ts`) asks as soon as our server has said who
 * this is, with that sign-in and in the very words the app uses. The app takes each answer once, for the same words and the same sign-in, also while it is
 * still on its way. Whatever isn't there, failed or was asked for another sign-in changes nothing: the app asks by itself, as before.
 *
 * What somebody has is added up from many of these answers, so those are one set, from one moment. The app gets all of them or none: a balance from before
 * a transfer beside an account from after it would count the same money twice.
 */
import { parsedResponse } from './together';

const NAME = '__ifcAhead';
/** An answer older than this is asked for anew, as with `primed` in `api.ts`. */
const GOOD_MS = 10_000;
/** The app asks for an account again after this long (`VENUE_POLL_MS`). The set isn't begun any later than this before its end, so none of it stays behind alone. */
const AGAIN_MS = 2_000;
/** Longer than this the rest of an account doesn't wait for one slow answer of the set: the app asks for all of it. */
const WAIT_MS = 1_000;

interface Answer {
  readonly status: number;
  readonly body?: unknown;
}
interface Ahead {
  /** The sign-in they were asked with. */
  readonly who: Promise<string | null>;
  at: number;
  readonly of: Record<string, Promise<Answer | null> | undefined>;
  /** What the app asked by itself already: somebody who comes back is known here, with their wallet, before our server has said it. */
  readonly gone: Record<string, true>;
  /** What is added up to what somebody has, and whether all of it came. */
  readonly sum: Record<string, true>;
  whole: Promise<boolean>;
  begun?: true;
  statusTaken?: true;
}

const VENUE = '/api/v1/venue/';
const MARKETS = ['markets', 'tickers', 'market-states'];
/** About the wallet we made for them: what they have there, in the lanes of `together.ts`, and what belongs to no sum. */
const OWN = [
  ['account-summary', 'positions', 'balances', 'orders/open', 'account-mode', 'protections', 'vault-holdings', 'arrivals', 'spot-orders'],
  ['deposits', 'withdrawals'],
];
const BESIDE = ['fee-tier', 'builder-fee-approval', 'protection-agent'];
type Call = readonly [path: string, input?: object];
const door = (module: string, [path, input]: Call): string =>
  `/api/${module}/trpc/${path}${input ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`;
/** These go in one question, as in `trpc-batch.ts`. */
const PERSON: readonly Call[] = [
  ['me'],
  ['preferences.get', { namespace: 'money.safe' }],
  ['kyc.status', { limit: 1 }],
  ['preferences.get', { namespace: 'trade.watchlists' }],
];
const PERSON_TOGETHER = `/api/identity/trpc/${PERSON.map(([path]) => path).join(',')}?batch=1&input=${encodeURIComponent(
  JSON.stringify(Object.fromEntries(PERSON.flatMap(([, input], i) => (input ? [[i, input]] : [])))),
)}`;
/** What they have with the bank, each by itself: its service takes no two at once. */
const BANK = [
  door('bank', ['spaces.list', { limit: 200 }]),
  door('bank', ['payYourself.summary']),
  door('bank', ['ownMoves.list', { limit: 100 }]),
];
const POOLS = door('protocol', ['amm.pairs']);
const WALLET = door('protocol', ['embeddedWallet.status']);
/** The app asks for this twice at its start: once to show it, once before it reads the own account. */
const STATUS = `${VENUE}status`;

/**
 * A function for the head script, called with the answer it waits for: who is signed in. The own account is asked for only where our service reads it: a
 * browser that asks the exchange itself never tells us that address.
 */
export const askAhead = `function (signIn) {
      var of = {}, gone = {}, sum = {}, who = signIn.then(function (answer) {
        return answer.ok ? answer.clone().json() : null;
      }).then(function (body) {
        window.${NAME}.at = performance.now();
        setTimeout(function () { delete window.${NAME}; }, ${GOOD_MS});
        return body && body.result.data.accessToken;
      }).catch(function () { return null; });
      var ahead = (window.${NAME} = { who: who, at: performance.now(), of: of, gone: gone, sum: sum });
      function read(url, may) {
        return Promise.all([who, may]).then(function (is) {
          var token = is[1] !== false && is[0];
          return token && fetch(url, { headers: { authorization: 'Bearer ' + token }, credentials: 'same-origin' }).then(function (answer) {
            return answer.json().then(function (body) { return { status: answer.status, body: body }; });
          });
        }).catch(function () { return null; });
      }
      function part(all, pick) {
        return all.then(function (said) { return (said && said.status === 200 && pick(said.body)) || null; });
      }
      function together(urls, may) {
        var all = read('/api/v1/together?' + urls.map(function (url) { return 'ask=' + url; }).join('&'), may);
        urls.forEach(function (url, i) {
          of[url] = part(all, function (body) { return body.answers && body.answers[i]; });
        });
      }
      // what the next questions wait for goes first: a browser may keep all but six of them waiting
      var wallet = (of['${WALLET}'] = read('${WALLET}')), status = (of['${STATUS}'] = read('${STATUS}'));
      together(${JSON.stringify(MARKETS.map((one) => VENUE + one))});
      var person = read(${JSON.stringify(PERSON_TOGETHER)});
      ${JSON.stringify(PERSON.map((one) => door('identity', one)))}.forEach(function (url, i) {
        of[url] = part(person, function (body) { return body[i] && body[i].result && { status: 200, body: body[i] }; });
      });
      of['${POOLS}'] = read('${POOLS}');
      ahead.whole = wallet.then(function (said) {
        var made = said.body.result.data.wallet, whose = '?owner=' + made.address.toLowerCase(), may = status.then(function (up) {
          return !!up && up.status === 200 && up.body.enabled && up.body.available && !up.body.walletReads;
        });
        function own(one) { return '${VENUE}' + one + whose; }
        function left(url) { return !gone[url]; }
        var lanes = ${JSON.stringify(OWN)}.map(function (lane) { return lane.map(own); }), bank = ${JSON.stringify(BANK)};
        var set = lanes[0].concat(lanes[1], bank), all = set.every(left);
        if (all) {
          lanes.forEach(function (lane) { together(lane, may); });
          bank.forEach(function (url) { of[url] = read(url, may); });
          set.forEach(function (url) { sum[url] = true; });
        }
        var beside = ${JSON.stringify(BESIDE)}.map(own).filter(left), session = own('session');
        if (beside.length) together(beside, may);
        if (left(session)) of[session] = read(session, may);
        return all && Promise.all(set.map(function (url) { return of[url]; })).then(function (said) {
          return said.every(function (one) { return !!one && one.status === 200; });
        });
      }).catch(function () { return false; });
    }`;

const page = globalThis as { [NAME]?: Ahead };
/** The answer to exactly this question under exactly this sign-in. */
export function takeAhead(url: string, token: string | undefined): Promise<Response | null> | undefined {
  const ahead = page[NAME];
  if (!ahead || !token) return undefined;
  const summed = ahead.sum[url] === true;
  if (performance.now() - ahead.at > (summed && !ahead.begun ? GOOD_MS - AGAIN_MS : GOOD_MS)) return undefined;
  const answer = ahead.of[url];
  if (!answer) {
    ahead.gone[url] = true;
    // one of the set is asked for again: what is left of it is older than that answer will be
    if (summed) for (const one of Object.keys(ahead.sum)) delete ahead.of[one];
    return undefined;
  }
  if (summed && !ahead.begun) {
    ahead.begun = true;
    ahead.whole = Promise.race([ahead.whole, new Promise<false>((go) => setTimeout(go, WAIT_MS, false))]);
  }
  const here = Promise.all([ahead.who, summed ? ahead.whole.then((all) => (all ? answer : null)) : answer]);
  // Whoever asks the same while it is on its way shares it, as in `together.ts`. The next one asks anew.
  if (url !== STATUS || ahead.statusTaken) void here.then(() => void delete ahead.of[url]);
  else ahead.statusTaken = true;
  return here.then(([mine, said]) =>
    // dropped while it was on its way: something changed meanwhile
    page[NAME] === ahead && mine === token && said?.status === 200 && said.body !== undefined
      ? parsedResponse({ status: 200, body: said.body, id: null })
      : null,
  );
}
/** Something was changed, here or elsewhere: what was read before it is no longer how things stand. */
export const dropAhead = (): void => void delete page[NAME];
