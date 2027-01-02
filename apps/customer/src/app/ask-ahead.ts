/**
 * The questions of `shared/ahead.ts`, as the head script asks them. Only the build reads this file: the app itself has no use for these words, and would
 * carry them to every page.
 */
import { GOOD_MS, NAME, PUBLIC_NAME, PUBLIC_URLS, STATUS } from '../shared/ahead';

/** These go in one question, as in `together.ts`. */
const MARKETS = ['markets', 'tickers', 'market-states'].map((one) => `/api/v1/venue/${one}`);
/** Each of these by itself. */
const ALONE = [STATUS, '/api/protocol/trpc/amm.pairs'];

/**
 * Fires only strictly public venue reads (`PUBLIC_URLS`, identical for every visitor and account) immediately in `<head>`,
 * before `auth.refresh` returns and without any `Authorization` header. Kept in its own isolated map (`PUBLIC_NAME`).
 */
export const askPublicAhead = `function () {
      if (typeof fetch !== 'function') return;
      var of = {}, done = {}, pub = (window.${PUBLIC_NAME} = { at: performance.now(), of: of, done: done });
      setTimeout(function () { if (window.${PUBLIC_NAME} === pub) delete window.${PUBLIC_NAME}; }, ${GOOD_MS});
      ${JSON.stringify(PUBLIC_URLS)}.forEach(function (url) {
        of[url] = fetch(url, { credentials: 'same-origin' }).then(function (answer) {
          return answer.ok ? answer.json() : null;
        }).then(function (body) {
          if (body) done[url] = body;
          return body;
        }).catch(function () { return null; });
      });
    }`;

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
      var list = window.${PUBLIC_NAME} ? ['/api/v1/venue/markets'] : ${JSON.stringify(MARKETS)};
      if (list.length === 1) {
        of[list[0]] = read(list[0]);
      } else {
        var markets = read('/api/v1/together?' + list.map(function (one) { return 'ask=' + one; }).join('&'));
        list.forEach(function (url, i) {
          of[url] = markets.then(function (body) {
            var one = body && body.answers && body.answers[i];
            return one && one.status === 200 ? one.body : null;
          });
        });
      }
    }`;
