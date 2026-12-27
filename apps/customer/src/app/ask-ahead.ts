/**
 * The questions of `shared/ahead.ts`, as the head script asks them. Only the build reads this file: the app itself has no use for these words, and would
 * carry them to every page.
 */
import { GOOD_MS, NAME, STATUS } from '../shared/ahead';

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
const NOT_OFFERED = 'trade.venue.not_offered';
const POOLS = door('protocol', ['amm.pairs']);
const WALLET = door('protocol', ['embeddedWallet.status']);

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
          // an exchange that has no such thing says so, and that is an answer: nothing of it is missing from the sum
          return said.every(function (one) { return !!one && (one.status === 200 || (!!one.body && one.body.intafacedCode === '${NOT_OFFERED}')); });
        });
      }).catch(function () { return false; });
    }`;
