/**
 * The questions of `shared/ahead.ts`, as the head script asks them. Only the build reads this file: the app itself has no use for these words, and would
 * carry them to every page.
 */
import { GOOD_MS, NAME, STATUS } from '../shared/ahead';

/** These go in one question, as in `together.ts`. */
const MARKETS = ['markets', 'tickers', 'market-states'].map((one) => `/api/v1/venue/${one}`);
/** Each of these by itself. */
const ALONE = [STATUS, '/api/protocol/trpc/amm.pairs'];

/** A function for the head script, called with the answer it waits for: who is signed in. */
export const askAhead = `function (signIn) {
      var of = {}, ahead = (window.${NAME} = { at: performance.now(), of: of, who: signIn.then(function (answer) {
        return answer.ok ? answer.clone().json() : null;
      }).then(function (body) {
        ahead.at = performance.now();
        setTimeout(function () { delete window.${NAME}; }, ${GOOD_MS});
        return body && body.result.data.accessToken;
      }).catch(function () { return null; }) });
      function read(url) {
        return ahead.who.then(function (token) {
          return token && fetch(url, { headers: { authorization: 'Bearer ' + token }, credentials: 'same-origin' }).then(function (answer) {
            return answer.ok ? answer.json() : null;
          });
        }).catch(function () { return null; });
      }
      ${JSON.stringify(ALONE)}.forEach(function (url) { of[url] = read(url); });
      var markets = read('/api/v1/together?${MARKETS.map((one) => `ask=${one}`).join('&')}');
      ${JSON.stringify(MARKETS)}.forEach(function (url, i) {
        of[url] = markets.then(function (body) {
          var one = body && body.answers && body.answers[i];
          return one && one.status === 200 ? one.body : null;
        });
      });
    }`;
