/**
 * What the desk shows first, asked for while its code is still on the way. Every one of these questions left only once that code ran, in four rounds, each
 * after the answers of the one before, and the desk was drawn anew after each. Now the head script (`app/boot.ts`) asks as soon as our server has said who
 * this is, with that sign-in and in the very words the app uses. The app takes each answer once, for the same words and the same sign-in, also while it is
 * still on its way. Whatever isn't there, failed or was asked for another sign-in changes nothing: the app asks by itself, as before.
 */
import { parsedResponse } from './together';

const NAME = '__ifcAhead';
/** An answer older than this is asked for anew, as with `primed` in `api.ts`. */
const GOOD_MS = 10_000;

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
  statusTaken?: true;
}

const VENUE = '/api/v1/venue/';
const MARKETS = ['markets', 'tickers', 'market-states'];
/** About the wallet we made for them. What takes the exchange longer goes by itself, so nothing waits for it: the lanes of `together.ts`. */
const OWN = [
  ['account-summary', 'positions', 'balances', 'orders/open', 'account-mode', 'protections', 'vault-holdings', 'arrivals', 'spot-orders'],
  ['deposits', 'withdrawals'],
  ['fee-tier', 'builder-fee-approval', 'protection-agent'],
];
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
/** And these each by itself: the bank's service takes no two at once. */
const ALONE = [
  door('bank', ['spaces.list', { limit: 200 }]),
  door('bank', ['payYourself.summary']),
  door('bank', ['ownMoves.list', { limit: 100 }]),
  door('protocol', ['amm.pairs']),
];
const WALLET = door('protocol', ['embeddedWallet.status']);
/** The app asks for this twice at its start: once to show it, once before it reads the own account. */
const STATUS = `${VENUE}status`;

/**
 * A function for the head script, called with the answer it waits for: who is signed in. The own account is asked for only where our service reads it: a
 * browser that asks the exchange itself never tells us that address.
 */
export const askAhead = `function (signIn) {
      var of = {}, gone = {}, who = signIn.then(function (answer) {
        return answer.ok ? answer.clone().json() : null;
      }).then(function (body) {
        window.${NAME}.at = performance.now();
        setTimeout(function () { delete window.${NAME}; }, ${GOOD_MS});
        return body && body.result.data.accessToken;
      }).catch(function () { return null; });
      window.${NAME} = { who: who, at: performance.now(), of: of, gone: gone };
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
      ${JSON.stringify(ALONE)}.forEach(function (url) { of[url] = read(url); });
      wallet.then(function (said) {
        var made = said.body.result.data.wallet, whose = '?owner=' + made.address.toLowerCase(), may = status.then(function (up) {
          return !!up && up.status === 200 && up.body.enabled && up.body.available && !up.body.walletReads;
        });
        ${JSON.stringify(OWN)}.forEach(function (lane) {
          var urls = lane.map(function (one) { return '${VENUE}' + one + whose; }).filter(function (url) { return !gone[url]; });
          if (urls.length) together(urls, may);
        });
        var session = '${VENUE}session' + whose;
        if (!gone[session]) of[session] = read(session, may);
      }).catch(function () {});
    }`;

const page = globalThis as { [NAME]?: Ahead };
/** The answer to exactly this question under exactly this sign-in. */
export function takeAhead(url: string, token: string | undefined): Promise<Response | null> | undefined {
  const ahead = page[NAME];
  if (!ahead || !token || performance.now() - ahead.at > GOOD_MS) return undefined;
  const answer = ahead.of[url];
  if (!answer) {
    ahead.gone[url] = true;
    return undefined;
  }
  // Whoever asks the same while it is on its way shares it, as in `together.ts`. The next one asks anew.
  if (url !== STATUS || ahead.statusTaken) void answer.then(() => void delete ahead.of[url]);
  else ahead.statusTaken = true;
  return Promise.all([ahead.who, answer]).then(([mine, said]) =>
    mine === token && said?.status === 200 && said.body !== undefined ? parsedResponse({ status: 200, body: said.body, id: null }) : null,
  );
}
/** Something is being changed: what was read before it is no longer how things stand. */
export const dropAhead = (): void => void delete page[NAME];
