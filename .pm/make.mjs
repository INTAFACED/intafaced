// Temporary: the fresh checker's own mistakes. Writes mistakes.json and refuses one whose text is not found exactly once.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { batch2 } from './batch2.mjs';
import { batch3 } from './batch3.mjs';
import { batch4 } from './batch4.mjs';
import { batch5 } from './batch5.mjs';
import { batch6 } from './batch6.mjs';
import { batch7 } from './batch7.mjs';
import { batch8 } from './batch8.mjs';
import { batch9 } from './batch9.mjs';
import { batch10 } from './batch10.mjs';
import { batch11 } from './batch11.mjs';
import { batch12 } from './batch12.mjs';
import { batch13 } from './batch13.mjs';
const F = 'apps/customer/src/features/',
  S = 'apps/customer/src/',
  A = 'apps/admin/src/';
const L = [];
const m = (id, group, file, find, repl, why, origin = 'own') => L.push({ id, group, file, find, repl, why, origin });

// ---------- money and answers ----------
m(
  'api-5xx',
  'money',
  S + 'shared/api.ts',
  `reason = method === 'GET' ? 'unreachable' : data?.sent === false ? 'error' : 'uncertain';`,
  `reason = method === 'GET' ? 'unreachable' : 'error';`,
  'a server crash on a money write reads as a plain no',
);
m(
  'api-drop',
  'money',
  S + 'shared/api.ts',
  `return authoredRefusal(method === 'GET' ? 'unreachable' : 'uncertain', {`,
  `return authoredRefusal('unreachable', {`,
  'a dropped connection on a money write reads as not sent',
);
m(
  'api-badreply',
  'money',
  S + 'shared/api.ts',
  `      const data = schema.safeParse(raw ? body : envelope.success ? envelope.data.result.data : undefined);
      if (!data.success)
        return authoredRefusal(
          method === 'GET' ? 'invalid_response' : 'uncertain',`,
  `      const data = schema.safeParse(raw ? body : envelope.success ? envelope.data.result.data : undefined);
      if (!data.success)
        return authoredRefusal(
          'invalid_response',`,
  'an answer in a wrong shape to a money write reads as nothing happened',
);
m(
  'api-switch',
  'signin',
  S + 'shared/api.ts',
  `if (method !== 'GET' && options.canWrite && !options.canWrite()) return authoredRefusal('aborted', { key: 'accountChanged' });`,
  ``,
  'a write leaves from the session of the person before the switch',
);
m(
  'api-twice',
  'money',
  S + 'shared/api.ts',
  `if (method !== 'GET' || successor !== undefined) return undefined;`,
  `if (successor !== undefined) return undefined;`,
  'a write is sent again after the session was renewed',
);
m(
  'api-idem',
  'money',
  S + 'shared/api.ts',
  `if (requestOptions.idempotencyKey) headers['Idempotency-Key'] = requestOptions.idempotencyKey;`,
  ``,
  'the key that stops a second payment is not sent',
);
m(
  'api-prime',
  'signin',
  S + 'shared/api.ts',
  `const kept = method === 'GET' ? takePrimed(primedKey(url, token, options.credentials ?? 'same-origin')) : undefined;`,
  `const kept = method === 'GET' ? takePrimed([...primed.keys()].find((k) => k.endsWith(url)) ?? '') : undefined;`,
  'an early read made for one person is given to the next',
);
m(
  'money-loss',
  'money',
  S + 'shared/money.ts',
  'return negative && cents !== 0n ? `-${text}` : text;',
  `return text;`,
  'a loss is printed as a gain',
);
m(
  'paste-group',
  'money',
  'packages/ui/src/components/amount-input-logic.ts',
  `      if (mark === decimalSeparator || !looksLikeGroup) {`,
  `      if (mark === decimalSeparator || mark === ',' || !looksLikeGroup) {`,
  'a pasted 1,234 becomes 1.234',
);
m(
  'paste-comma',
  'money',
  'packages/ui/src/components/amount-input-logic.ts',
  `const decimalMark = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';`,
  `const decimalMark = '.';`,
  'a pasted 1.234,56 is read with the wrong decimal mark',
);
m(
  'draft-comma',
  'money',
  'packages/ui/src/components/decimal-draft.ts',
  `const mark = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));`,
  `const mark = text.lastIndexOf('.');`,
  'a typed 0,5 loses its comma',
);

// ---------- who is signed in ----------
m(
  'sess-other',
  'signin',
  F + 'session/session-restore.ts',
  `if (outcome.kind === 'session' && outcome.session.userId !== forSession.userId) signOut(null);`,
  ``,
  'a renewal that answers with another person is kept',
);
m(
  'sess-tab',
  'signin',
  F + 'session/session-restore.ts',
  `if (rotated.subAccountId || rotated.userId !== current.userId) return;`,
  `if (rotated.subAccountId) return;`,
  'a session of another person from another tab is taken over',
);
m(
  'sess-keys',
  'signin',
  F + 'session/session-restore.ts',
  `    forgetDeviceSessionKeys();`,
  ``,
  'signing out leaves the trading key on the device',
);
m(
  'sess-tabs-out',
  'signin',
  F + 'session/session-restore.ts',
  `      tell({ type: 'logout' });`,
  ``,
  'signing out in one tab leaves the other tabs signed in',
);
m(
  'sess-sub',
  'signin',
  F + 'session/session-restore.ts',
  `sub.success && sub.data.subAccountId === target.subAccountId && sub.data.userId === main.userId`,
  `sub.success`,
  'opening one sub-account can open another',
);
m(
  'sess-wait',
  'signin',
  F + 'session/session.tsx',
  `return now.session?.accessToken === accessToken && !now.subAccountWaiting;`,
  `return now.session?.accessToken === accessToken;`,
  'a write goes out while the switch to a sub-account is not finished',
);
m(
  'gate-out',
  'signin',
  S + 'app/App.tsx',
  `['home', 'money', 'pay', 'more', 'person'].includes(room.area) &&`,
  `['home', 'pay', 'more', 'person'].includes(room.area) &&`,
  'the money rooms open for somebody who is not signed in',
);
m(
  'auth-valid',
  'signin',
  F + 'public/public-auth-guards.ts',
  `return Number.isFinite(time) && time > Date.now() && value.accessToken.trim().length > 0;`,
  `return true;`,
  'a sign-in answer that already ended is taken as a session',
);
m(
  'auth-2nd',
  'signin',
  F + 'public/AuthForm.tsx',
  `const loginInput = { identifier: identifierForRequest, password, ...(totp ? { totpCode: totp } : {}) };`,
  `const loginInput = { identifier: identifierForRequest, password };`,
  'the second factor typed at sign-in is not sent',
);
m(
  'auth-invite',
  'signin',
  F + 'public/AuthForm.tsx',
  'const next = original.invite ? `/invite?token=${encodeURIComponent(original.invite)}` : original.destination;',
  `const next = original.destination;`,
  'somebody who came with an invite loses it at sign-in',
);
m(
  'auth-pk-other',
  'signin',
  F + 'session/webauthn.ts',
  `if (!intent.beforeVerify() || !active()) return changed();`,
  `if (!intent.beforeVerify()) return changed();`,
  'a passkey answer is sent although the person changed in between',
);
m(
  'pk-verify',
  'permission',
  F + 'protocol/embedded-wallet/provider-client.ts',
  `userVerification: 'required',
        timeout`,
  `userVerification: 'discouraged',
        timeout`,
  'the wallet opens without the finger or face check',
);

m(
  'inv-twice',
  'signin',
  F + 'public/Invitation.tsx',
  `        if (latest.failed || latest.records.length) {
          if (latest.failed) setProblem('storage');
          return;
        }
        const fresh`,
  `        const fresh`,
  'an invite whose first answer was lost is accepted a second time',
);
m(
  'inv-self',
  'signin',
  F + 'public/invitation-guards.ts',
  `row.userId === owner && row.referrerId !== owner`,
  `true`,
  'the referrer of another person is shown as mine',
);
m(
  'lock-stage',
  'permission',
  F + 'account/security-lock.ts',
  `if (!state.locked) return 'open';`,
  `if (!state.locked || state.unlocksAt) return 'open';`,
  'an account that is still locked says open',
);
m(
  'pw-current',
  'signin',
  F + 'account/change-password.ts',
  `if (!current) return 'currentMissing';`,
  ``,
  'the password change no longer asks for the current one',
);
m(
  'key-scope',
  'permission',
  F + 'account/ApiKeyCreate.tsx',
  `const offered = scopes.filter((entry) => entry.onKey);`,
  `const offered = scopes;`,
  'a new API key is offered permissions a key may not hold',
);

// ---------- trading ----------
m(
  'own-guard',
  'trade',
  F + 'trade/venue/VenueKit.tsx',
  `wallet.status === 'connected' && wallet.address && (!wallet.guard || wallet.guard.ok) ?`,
  `wallet.status === 'connected' && wallet.address ?`,
  'a wallet on another network counts as the trading wallet',
);
m(
  'own-order',
  'trade',
  F + 'trade/venue/VenueKit.tsx',
  `  if (connected) return { address: connected, source: 'connected' };
  if (made) return { address: made, source: 'made' };`,
  `  if (made) return { address: made, source: 'made' };
  if (connected) return { address: connected, source: 'connected' };`,
  'the desk shows and trades another wallet than the connected one',
);
m('run-twice', 'trade', F + 'trade/venue/VenueKit.tsx', `if (running) return running;`, ``, 'a second press sends the order again');
m(
  'run-unknown',
  'trade',
  F + 'trade/venue/VenueKit.tsx',
  `        if (sent.reason === 'uncertain') {
          refusedBeforeSend`,
  `        if (sent.code === 'never') {
          refusedBeforeSend`,
  'an order whose answer was lost says refused',
);
m(
  'run-indef',
  'trade',
  F + 'trade/venue/VenueKit.tsx',
  `if (!outcome.definite)
        return { kind: 'unknown'`,
  `if (!outcome.definite)
        return { kind: 'rejected' }; if (false) return { kind: 'unknown'`,
  'an order the venue has not answered says not sent',
);
m(
  'run-key',
  'trade',
  F + 'trade/venue/VenueKit.tsx',
  `if (!live || live.address.toLowerCase() !== signer.address)`,
  `if (!live)`,
  'an order prepared for one trading key is signed with another',
);
m(
  'prep-resend',
  'trade',
  F + 'trade/venue-api.ts',
  `if (!last && local.kept && local.refusedBeforeSend)`,
  `if (local.kept)`,
  'an order already in doubt is sent again by itself',
);
m(
  'prep-wait',
  'trade',
  F + 'trade/venue-api.ts',
  `if (answer.reused && !local.promptedHere) return { step: 'wait' };`,
  ``,
  'two tabs both ask to sign the same order',
);
m(
  'sign-wd',
  'permission',
  F + 'trade/venue/session-signer.ts',
  `  'update_isolated_margin',
]);`,
  `  'update_isolated_margin',
  'withdraw',
]);`,
  'a withdrawal is signed by the trading key instead of the owner',
);
m(
  'sign-earlier',
  'trade',
  F + 'trade/venue/session-signer.ts',
  `if (earlier) return { signer: earlier };`,
  ``,
  'a retry of the same order can be signed by another key',
);
m(
  'bf-lower',
  'permission',
  F + 'trade/venue/VenueReview.tsx',
  `return parseAmount(approved) >= parseAmount(requiredBps);`,
  `return parseAmount(approved) > 0n;`,
  'a smaller fee approval counts as approval of the higher fee',
);
m(
  'bf-null',
  'permission',
  F + 'trade/venue/VenueReview.tsx',
  `if (approved !== true && !(approved === false && (await approve()))) return;`,
  `if (approved === false && !(await approve())) return;`,
  'an order goes on while our fee approval is not known',
);
m(
  'rev-old',
  'trade',
  F + 'trade/venue/use-send-review.ts',
  `if (found === 'changed' || tooOld()) return readFor(review.ask, true);`,
  ``,
  'figures that changed since the review are sent anyway',
);
m('rev-arm', 'trade', F + 'trade/venue/use-send-review.ts', `|| armedFor !== review ||`, `||`, 'a double press on Review also confirms');
m(
  'rev-age',
  'trade',
  F + 'trade/venue/use-send-review.ts',
  `const REVIEW_MAX_AGE_MS = 30_000;`,
  `const REVIEW_MAX_AGE_MS = 30_000_000;`,
  'a review from hours ago can still be sent',
);
m(
  'tk-expired',
  'trade',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `if (!review || sending.current || priceExpired()) return;`,
  `if (!review || sending.current) return;`,
  'an order goes out at a price that expired',
);
m(
  'tk-double',
  'trade',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `if (!review || sending.current || priceExpired()) return;`,
  `if (!review || priceExpired()) return;`,
  'Confirm pressed twice runs twice',
);
m(
  'tk-market',
  'trade',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `return preview.value.symbol === market.symbol && preview.value.kind === market.kind;`,
  `return true;`,
  'the review of one market is shown for another',
);
m(
  'tk-legside',
  'trade',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `side: entry.side === 'buy' ? 'sell' : 'buy',`,
  `side: entry.side,`,
  'the stop of a new position adds to it',
);
m(
  'tk-legqty',
  'trade',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `const quantity = linking ? canonical(entry.amount) : filled;`,
  `const quantity = canonical(entry.amount);`,
  'after a part fill the stop covers more than was bought',
);
m(
  'tk-reduce',
  'trade',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `      reduceOnly,
      clientOrderKey: keys.order(owner,`,
  `      reduceOnly: false,
      clientOrderKey: keys.order(owner,`,
  'an order ticked reduce-only can open a position',
);
m(
  'tk-stale',
  'trade',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `if (automaticBound && !now?.ok) return setProblem(t('Quote expired'));`,
  ``,
  'a market order goes on without a live price',
);
m(
  'fl-reduce',
  'trade',
  F + 'trade/screen/futures/flatten-logic.ts',
  `  reduceOnly: true,
  clientOrderKey,`,
  `  reduceOnly: false,
  clientOrderKey,`,
  'closing a position can open the opposite one',
);
m(
  'fl-side',
  'trade',
  F + 'trade/screen/futures/flatten-logic.ts',
  `side: position.side === 'long' ? 'sell' : 'buy',`,
  `side: position.side === 'long' ? 'buy' : 'sell',`,
  'Close doubles the position',
);
m(
  'fl-unknown',
  'trade',
  F + 'trade/screen/futures/flatten-logic.ts',
  `if (result.kind === 'unknown') return { state: 'unknown', reason: null, refused: false };`,
  `if (result.kind === 'unknown') return { state: 'done', reason: null, refused: false };`,
  'a close whose answer was lost says closed',
);
m(
  'fl-guard',
  'trade',
  F + 'trade/screen/futures/flatten-logic.ts',
  `&& l.state !== 'done');`,
  `&& l.state === 'waiting');`,
  'the stop is cancelled although the close failed',
);
m(
  'fl-verdict',
  'trade',
  F + 'trade/screen/futures/flatten-logic.ts',
  `...read.positions.map((p) => p.symbol), ...read.orders`,
  `...read.orders`,
  'the page says all closed while a position is open',
);
m(
  'fl-again',
  'trade',
  F + 'trade/screen/futures/VenueFlatten.tsx',
  `if (asked) return { ...asked, checking: true };`,
  ``,
  'a close without an answer is sent again as a new order',
);
m(
  'ex-wrong',
  'trade',
  F + 'trade/screen/futures/venue-protect-logic.ts',
  `return above ? at <= now : at >= now;`,
  `return above ? at >= now : at <= now;`,
  'a stop on the wrong side of the price is let through',
);
m(
  'ex-closing',
  'trade',
  F + 'trade/screen/futures/venue-protect-logic.ts',
  `(side === 'long' ? 'sell' : 'buy')`,
  `(side === 'long' ? 'buy' : 'sell')`,
  'a protection order on the position adds to it',
);
m(
  'ex-liq',
  'trade',
  F + 'trade/screen/futures/stop-past-liquidation.ts',
  `? stop <= liquidation : stop >= liquidation`,
  `? stop < 0n : stop < 0n`,
  'no warning that the stop is past the liquidation price',
);
m(
  'ex-gain',
  'trade',
  F + 'trade/screen/futures/ticket-exits.ts',
  `const moved = basis.side === 'buy' ? at - from : from - at;`,
  `const moved = at - from;`,
  'a short shows its loss as a gain',
);
m(
  'ex-fees',
  'trade',
  F + 'trade/screen/futures/ticket-exits.ts',
  `const net = gross - paid;`,
  `const net = gross;`,
  'the result after fees leaves the fees out',
);
m(
  'liq-fee',
  'trade',
  F + 'trade/screen/futures/venue-calculator-logic.ts',
  `const cash = backing - fee + (long`,
  `const cash = backing + (long`,
  'the liquidation price is off by the fee',
);
m(
  'liq-builder',
  'trade',
  F + 'trade/screen/futures/venue-calculator-logic.ts',
  `? parseAmount(market.takerFeeBps.value) + (builderFeeBps !== null ? parseAmount(builderFeeBps) : 0n)`,
  `? parseAmount(market.takerFeeBps.value)`,
  'our own fee is left out of the costs shown',
);
m(
  'liq-short',
  'trade',
  F + 'trade/screen/futures/venue-calculator-logic.ts',
  `const rawLiq = long ? entry - cushion : entry + cushion;`,
  `const rawLiq = entry - cushion;`,
  'the liquidation price of a short lies on the wrong side',
);
m(
  'open-size',
  'trade',
  F + 'trade/screen/futures/margin-short.ts',
  `return held >= size ? 0n : size - held;`,
  `return size;`,
  'an order that only closes is refused for want of margin',
);
m(
  'spot-slip',
  'trade',
  F + 'trade/screen/desk/venue-desk.ts',
  `const reference = side === 'buy' ? best?.ask : best?.bid;`,
  `const reference = side === 'buy' ? best?.bid : best?.ask;`,
  'the worst price of a market order starts from the wrong side of the book',
);
m(
  'spot-moved',
  'trade',
  F + 'trade/screen/desk/VenueSideForm.tsx',
  `if (previewMoved(review.preview.value, now.data.value)) {`,
  `if (false as boolean) {`,
  'figures that moved between review and confirm are sent anyway',
);
m(
  'spot-double',
  'trade',
  F + 'trade/screen/desk/VenueSideForm.tsx',
  `if (!review || sending.current || !owner) return;`,
  `if (!review || !owner) return;`,
  'a spot Confirm pressed twice runs twice',
);
m(
  'spot-short',
  'trade',
  F + 'trade/screen/desk/VenueSideForm.tsx',
  `    short === null &&`,
  ``,
  'an order above the free balance can be sent',
);

// ---------- moving money ----------
m('in-twice', 'money', F + 'trade/account/MoveIn.tsx', `if (already) return already;`, ``, 'a deposit already sent is sent again');
m(
  'in-unsure',
  'money',
  F + 'trade/account/MoveIn.tsx',
  `if (again || moved.reason === 'uncertain') return unsure(moved.message, moved.code);`,
  ``,
  'a deposit whose answer was lost says refused',
);
m(
  'in-other',
  'money',
  F + 'trade/account/MoveIn.tsx',
  `if (m.wallet.toLowerCase() !== owner.toLowerCase()) return t('moveOtherWallet', { wallet: m.wallet });`,
  ``,
  'a move of another wallet can be finished from this one',
);
m(
  'in-credit',
  'money',
  F + 'trade/account/MoveIn.tsx',
  `return mine?.status === 'credited' ?`,
  `return mine ?`,
  'a deposit that did not arrive says arrived',
);
m(
  'in-above',
  'money',
  F + 'trade/account/move-route.ts',
  `return parseAmount(asked) > parseAmount(partner.free) ? 'above' : null;`,
  `return null;`,
  'more than the partner holds can be asked for',
);
m(
  'in-min',
  'money',
  F + 'trade/account/move-route.ts',
  `return minimum && parseAmount(amount) < parseAmount(minimum) ? minimum : null;`,
  `return null;`,
  'a deposit under the venue minimum, which is lost, goes out',
);
m(
  'out-twice',
  'money',
  F + 'trade/account/MoveOut.tsx',
  `if (sentBefore) return follow(w, left, sentBefore, k.nonce);`,
  ``,
  'money that already went to the partner is sent again',
);
m(
  'out-above',
  'money',
  F + 'trade/account/move-out.ts',
  `return units > parseAmount(withdrawable) ? 'above' : null;`,
  `return null;`,
  'more than can be taken out is accepted',
);
m(
  'out-fee',
  'money',
  F + 'trade/account/move-out.ts',
  `const left = parseAmount(w.amount) - parseAmount(w.networkFee.value);`,
  `const left = parseAmount(w.amount);`,
  'the network fee is left out of what arrives',
);
m(
  'out-owner',
  'money',
  F + 'trade/account/move-out.ts',
  `if (topicAddress(log.topics[2]) !== owner.toLowerCase()) continue;`,
  ``,
  'a payment to somebody else counts as my withdrawal',
);
m(
  'sg-chain',
  'money',
  F + 'protocol/wallet/eip1193.ts',
  `if (!chainGuard(parseChainId(await provider.request({ method: 'eth_chainId' })), configuredChain).ok) return wrongChain;`,
  ``,
  'the wallet signs on another network',
);
m(
  'sg-account',
  'money',
  F + 'protocol/wallet/eip1193.ts',
  `if (firstAddress(await provider.request({ method: 'eth_accounts' }))?.toLowerCase() !== account.toLowerCase())`,
  `if (!firstAddress(await provider.request({ method: 'eth_accounts' })))`,
  'the wallet signs from another account than the one shown',
);
m(
  'sg-switch',
  'money',
  F + 'protocol/wallet/WalletProvider.tsx',
  `    closeOpenRequest({ status: 'rejected' });`,
  ``,
  'a request stays open after the wallet switched account',
);
m(
  'sd-four',
  'money',
  F + 'protocol/wallet/SendPanel.tsx',
  `    typed.trim().toLowerCase() === lastFour(destination.address) &&`,
  ``,
  'sending no longer asks for the last four characters',
);
m(
  'sd-contract',
  'money',
  F + 'protocol/wallet/SendPanel.tsx',
  `(contract !== 'contract' || ticked)`,
  `true`,
  'money goes to a token contract without the tick',
);
m(
  'tr-scan',
  'money',
  F + 'protocol/wallet/transfer.ts',
  `if (chainId !== null && chainId !== appChainId) return { kind: 'otherNetwork', chainId };`,
  ``,
  'a scanned code for another network is accepted',
);
m(
  'tr-units',
  'money',
  F + 'protocol/wallet/transfer.ts',
  `.toString().padStart(decimals + 1, '0');`,
  `.toString().padStart(decimals, '0');`,
  'an amount below one is printed wrong',
);
m(
  'tr-to',
  'money',
  F + 'protocol/wallet/transfer.ts',
  `const recipient = new URLSearchParams(pay[4] ?? '').get('address');`,
  `const recipient = pay[1]!;`,
  'a scanned token payment goes to the token itself',
);
m(
  'wd-quote',
  'money',
  F + 'money/WithdrawForm.tsx',
  `if (!quoteCovers(current, terms, Date.now())) {`,
  `if (false as boolean) {`,
  'a withdrawal is reviewed on a quote that ended',
);
m(
  'wd-ref',
  'money',
  F + 'money/WithdrawForm.tsx',
  `if (sendRef.current?.terms !== key) sendRef.current =`,
  `sendRef.current =`,
  'the same withdrawal gets a new reference at each try',
);
m(
  'wd-resume',
  'money',
  F + 'money/WithdrawForm.tsx',
  `quoteRef: resumed ? resumed.quoteRef : current.quoteRef,`,
  `quoteRef: current.quoteRef,`,
  'a withdrawal in doubt goes on under a new quote',
);
m(
  'wd-ready',
  'money',
  F + 'money/WithdrawForm.tsx',
  `saved.find((row) => row.destinationId === (openOut?.destinationId ?? savedId) && ready(row, now))`,
  `saved.find((row) => row.destinationId === (openOut?.destinationId ?? savedId))`,
  'an address still in its waiting time can be used',
);
m(
  'wd-settled',
  'money',
  F + 'money/WithdrawForm.tsx',
  `const settled = answer.ok || (definite(answer) && (!wasUnanswered || NO_CLAIM_UNDER_REFERENCE.test(answer.code ?? '')));`,
  `const settled = true;`,
  'a withdrawal without an answer is forgotten, so it can be sent twice',
);
m(
  'wd-wallet',
  'money',
  F + 'money/WithdrawForm.tsx',
  `setConfirmingOut((current) => (current?.fromWallet && !sendingOut.current ? null : current));`,
  ``,
  'the review keeps the address of the wallet that was connected before',
);
m('wd-debit', 'money', F + 'money/WithdrawForm.tsx', `    !debitTooMuch &&`, ``, 'amount plus fee may be above the balance');
m(
  'st-whole',
  'money',
  F + 'money/screen/standing.ts',
  `return standing.reading || standing.parts.some((part) => part.state !== 'read' || part.missing.length > 0) ? null : standing.totalUsd;`,
  `return standing.totalUsd;`,
  'a total that misses a part is shown as the whole',
);
m(
  'st-pnl',
  'money',
  F + 'money/screen/pnl-model.ts',
  `cost !== null && value !== null ? sub(value, cost) : null;`,
  `cost !== null && value !== null ? sub(cost, value) : null;`,
  'a loss on a coin is shown as a gain',
);
m(
  'st-hold',
  'money',
  F + 'money/screen/desk-holdings.ts',
  `(venue?.withdrawable ?? row.amount)`,
  `row.amount`,
  'money in use is shown as free to withdraw',
);
m(
  'pay-need',
  'money',
  F + 'home/screen/pay-yourself.ts',
  `return needed > parseAmount(withdrawable) ? 'above_withdrawable' : null;`,
  `return asked > parseAmount(withdrawable) ? 'above_withdrawable' : null;`,
  'paying yourself forgets the fee',
);
m(
  'mv-sent',
  'money',
  F + 'money/move/move-flow.ts',
  `if (!outcome.definite) return { kind: 'unknown', nonce, detail: outcome.reason };`,
  ``,
  'a withdrawal the venue has not answered says sent',
);
m(
  'mv-dest',
  'money',
  F + 'money/move/move-flow.ts',
  `    destination: ask.destination,`,
  `    destination: ask.owner,`,
  'the withdrawal is prepared for another address than the one reviewed',
);

// ---------- payments and people ----------
m(
  'sc-double',
  'money',
  F + 'pay/screen/SendCard.tsx',
  `if (!review || inFlight.current || checking.current) return;`,
  `if (!review) return;`,
  'Send pressed twice pays twice',
);
m(
  'sc-unsure',
  'money',
  F + 'pay/screen/SendCard.tsx',
  `if (outcome.reason === 'uncertain' || outcome.reason === 'aborted') {`,
  `if (outcome.reason === 'aborted') {`,
  'a payment whose answer was lost says failed and offers Send again',
);
m(
  'rf-double',
  'money',
  F + 'pay/MerchantRefund.tsx',
  `if (!live() || admitted.current !== review || operation.current) return;`,
  `if (!live()) return;`,
  'a refund confirmed twice is sent twice',
);
m(
  'rf-above',
  'money',
  F + 'pay/MerchantRefund.tsx',
  `parseAmount(amount) > parseAmount(payment.capturedAmount) - parseAmount(payment.refundedAmount)`,
  `parseAmount(amount) > parseAmount(payment.capturedAmount)`,
  'a refund ignores what was already given back',
);
m(
  'ra-double',
  'money',
  F + 'pay/reviewed-action.ts',
  `if (inFlight.current || !currentReview() || lifetime.current.disabled || !lifetime.current.ready) return;`,
  `if (!currentReview() || lifetime.current.disabled) return;`,
  'a confirm runs twice and without its checks ticked',
);
m(
  'rl-ticks',
  'permission',
  F + 'pay/p2p-release.tsx',
  `ready={ticked && confirmed}`,
  `ready={confirmed}`,
  'the coins are released without the five checks',
);
m(
  'rl-step',
  'permission',
  F + 'pay/p2p-release.tsx',
  `ready={ticked && confirmed}`,
  `ready={ticked}`,
  'the coins are released without a second factor',
);
m(
  'rl-order',
  'permission',
  F + 'pay/p2p-release.tsx',
  `    setApproval(undefined);
    setChecks(unticked());
  }`,
  `  }`,
  'the approval of one order carries over to the next',
);
m(
  'es-revert',
  'money',
  F + 'pay/personal/contract-escrow-lock.ts',
  `if (mined.status === 'reverted') return { kind: 'reverted' };`,
  ``,
  'a deal whose lock failed on chain is shown as locked',
);
m(
  'es-pending',
  'money',
  F + 'pay/personal/contract-escrow-lock.ts',
  `else if (state === null && outcome.kind === 'reverted') outcome = { kind: 'pending' };`,
  ``,
  'an unread deal is written off and its coins can be locked again',
);
m(
  'mp-role',
  'permission',
  F + 'pay/portal/access/money-step.ts',
  `} else if (access.role !== 'owner') return ownerOnlyReason(kind);`,
  `}`,
  'a member who is not the owner is offered refunds and payouts',
);
m(
  'mp-suspended',
  'permission',
  F + 'pay/portal/access/money-step.ts',
  `if (access.accountStatus !== 'active') return chromeCopy.t('moneyStepInactive');`,
  ``,
  'a business that is suspended is offered payouts',
);
m(
  'mp-derived',
  'permission',
  F + 'pay/portal/access/resolve.ts',
  `return need === 'owner' ? access.role === 'owner' : access.capabilities.has(need);`,
  `return true;`,
  'every member sees every room of the business',
);
m(
  'mp-viewer',
  'permission',
  F + 'pay/portal/access/capabilities.ts',
  `viewer: new Set<Capability>(READS),`,
  `viewer: new Set<Capability>([...READS, 'payout.request', 'payout.approve']),`,
  'somebody who may only look can approve a payout',
);
m(
  'mp-dest',
  'permission',
  F + 'pay/portal/access/destination-step-up.ts',
  `target: destination.ref, fields: { ...destination } }`,
  `target: destination.merchantId, fields: { merchantId: destination.merchantId } }`,
  'the second factor is not tied to the payout address',
);
m(
  'su-passkey',
  'permission',
  F + 'account/security-step-up.ts',
  `  if (!assertion.ok) return assertion;`,
  ``,
  'a cancelled passkey goes on',
);

// ---------- the staff tool ----------
m(
  'ad-csrf',
  'permission',
  A + 'lib/founder-session.ts',
  `if (mutation) assertAdminCsrf(request, session);`,
  ``,
  'a staff change works without the page token',
);
m(
  'ad-origin',
  'permission',
  A + 'lib/founder-session.ts',
  `if (mutation && request.headers.get('origin') !== config.origin) throw new AdminSessionError('admin.session_origin', 403);`,
  ``,
  'a staff change can come from another site',
);
m(
  'ad-who',
  'permission',
  A + 'lib/founder-session.ts',
  `if (status.data.status === 'enabled' && status.data.userId === session.userId) return { kind: 'founder' };`,
  `if (status.data.status === 'enabled') return { kind: 'founder' };`,
  'the operator answer of another person opens the staff tool',
);
m(
  'ad-readonly',
  'permission',
  A + 'lib/founder-session.ts',
  `if (mutation) await assertConsoleWritable(request, session, config);`,
  ``,
  'read-only mode does not stop a change',
);
m(
  'ad-cookie',
  'signin',
  A + 'lib/founder-session.ts',
  'return `${ADMIN_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict;',
  'return `${ADMIN_COOKIE}=${value}; Path=/; Secure; SameSite=Lax;',
  'the staff cookie can be read by a script',
);
m(
  'ad-expired',
  'signin',
  A + 'lib/founder-session.ts',
  `    expires > now.getTime() &&
`,
  ``,
  'a staff session never ends',
);
m(
  'ad-module',
  'permission',
  A + 'middleware.ts',
  `if (id && !isModuleEnabled(id)) {
      return NextResponse.json(`,
  `if (false as boolean) {
      return NextResponse.json(`,
  'a switched-off staff part still answers',
);
m(
  'ad-kind',
  'permission',
  A + 'lib/desk/step-route.ts',
  `if (body.request && !options.kinds.includes(body.request.kind)) {`,
  `if (false as boolean) {`,
  'a request of one kind runs through the door of another',
);
m(
  'ad-phrase',
  'permission',
  A + 'lib/desk/approval-steps.ts',
  `if (needsRequest && request !== null && confirm !== confirmPhrase(request)) {`,
  `if (needsRequest && request !== null && confirm === '') {`,
  'any typed word confirms a staff money step',
);
m(
  'ad-packet',
  'permission',
  A + 'lib/desk/approval-steps.ts',
  `    if (!approvalMatchesRequest(a, request)) {`,
  `    if (false as boolean) {`,
  'an approval stored for something else is handed on',
);
m(
  'ad-hash',
  'permission',
  A + 'lib/desk/approval-steps.ts',
  `    approval.payloadHash === expected.payloadHash
`,
  `    true
`,
  'a second person approves other contents than were asked',
);
m(
  'ad-amount',
  'money',
  A + 'lib/ops-desk/execute.ts',
  `if (a.kind !== request.fundingKind || canonicalDecimal(a.amount) !== canonicalDecimal(request.amount)) return WRONG_STATE;`,
  `if (a.kind !== request.fundingKind) return WRONG_STATE;`,
  'the bank answers another amount and the page says done',
);
m(
  'ad-bff',
  'permission',
  A + 'app/api/ledger-freeze/route.ts',
  `  const gate = await adminBffGate(request);
  if (gate) return gate;
`,
  ``,
  'the state of the money freeze is read without a staff session',
);
m(
  'ad-freeze',
  'permission',
  A + 'app/api/ledger-freeze/route.ts',
  `sendFreezeWithApproval(session.session.userId, false, undefined, ids), false)`,
  `sendFreezeWithApproval(session.session.userId, true, undefined, ids), false)`,
  'Unfreeze sends a freeze',
);

// ---------- faults real testers reported, put back ----------
m(
  'f16475',
  'fault',
  F + 'trade/account/move-route.ts',
  `return route.chainId === APP_CHAIN_ID ? null : 'other_network';`,
  `return null;`,
  'a deposit on a network the venue does not take is offered',
  '16475',
);
m(
  'f16475b',
  'fault',
  F + 'trade/account/MoveIn.tsx',
  `    if (stop) return refuse(stop);`,
  ``,
  'the review of such a deposit opens anyway',
  '16475',
);
m(
  'f16089',
  'fault',
  S + 'data/refusal-codes.ts',
  `  ['_outcome_unknown', 'outcomeUnknown'],`,
  `  ['_outcome_unknown', 'tryAgain'],`,
  'a money move whose answer was lost says nothing was changed',
  '16089',
);
m(
  'f16089b',
  'fault',
  S + 'shared/try-again.ts',
  ` || classifyRefusal(result.code) === 'outcomeUnknown') return false;`,
  `) return false;`,
  'a money move whose answer was lost offers Try again',
  '16089',
);
m(
  'f15558',
  'fault',
  'packages/venue-hyperliquid/src/reads.ts',
  `amount: kept === null ? paid : add(paid, kept),`,
  `amount: paid,`,
  'Activity shows less than left the account',
  '15558',
);
m(
  'f15558b',
  'fault',
  F + 'money/move/move-flow.ts',
  `return record ?? terms;`,
  `return record;`,
  'the receipt of a withdrawal names no fee',
  '15558',
);
m(
  'f14919',
  'fault',
  'packages/venue-hyperliquid/src/reads.ts',
  `if (mode !== 'unified' && mode !== 'portfolio_margin') for (const p of perps)`,
  `for (const p of perps)`,
  'the same dollars are counted twice',
  '14919',
);
m(
  'f15182',
  'fault',
  'packages/venue-hyperliquid/src/venue.ts',
  `const mode = intent.asset === PERP_QUOTE ? await this.reportedMode(account) : null;`,
  `const mode = null as string | null;`,
  'an account in one of the joined modes cannot withdraw',
  '15182',
);
m(
  'f15333',
  'fault',
  F + 'money/screen/activity-sources.ts',
  `      if (order.reduceOnly) continue;`,
  ``,
  'Activity shows money set aside for a stop',
  '15333',
);
m(
  'f15333b',
  'fault',
  F + 'money/screen/activity-sources.ts',
  `        if (!isHeld(order)) continue;`,
  ``,
  'Activity shows money held that is not held',
  '15333',
);
m(
  'f15333c',
  'fault',
  F + 'trade/venue/VenueKit.tsx',
  `o.trigger?.price ?? o.price`,
  `o.price`,
  'a stop shows another price than its trigger',
  '15333',
);
m(
  'f15334',
  'fault',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `return created.reason === 'uncertain'
          ? { is: 'missing', why: 'unprepared', again: { request } }
          : {`,
  `return true
          ? { is: 'set', held: false }
          : {`,
  'the page says the stop is set while it is not',
  '15334',
);
m(
  'f15907',
  'fault',
  F + 'trade/screen/futures/VenueTicket.tsx',
  `if (status.routes && !sized) {`,
  `if (status.routes) {`,
  'an order sized from its stop goes to a venue that does not take the stop',
  '15907',
);
m(
  'f15445',
  'fault',
  F + 'money/StepUpConfirm.tsx',
  `          <Button tone="primary" disabled={disabled || adding} onClick={() => (authenticator.close(), void passkey.add())}>`,
  `          <Button tone="primary" disabled={disabled || adding} onClick={() => onApproved('')}>`,
  'somebody without a second factor is let on without one',
  '15445',
);
m(
  'f15451',
  'fault',
  F + 'money/StepUpConfirm.tsx',
  `          {passkeyOnly ? null : (`,
  `          {(`,
  'somebody with only a passkey is asked for a code',
  '15451',
);
m(
  'f15446',
  'fault',
  F + 'trade/venue/VenueReview.tsx',
  `    setApproving(null);
    onConfirm();`,
  `    onConfirm();`,
  'the ticket still says not sent after the order was sent',
  '15446',
);
m(
  'f15454',
  'fault',
  F + 'money/move/MoveMoneySheet.tsx',
  `const straight = routeOk.credits === 'account';`,
  `const straight = true;`,
  'the deposit page shows the bridge address as the place to send to',
  '15454',
);
m(
  'f15444',
  'fault',
  F + 'money/screen/StandingTotal.tsx',
  `t(unknownOf(part).length > 0 ? 'Line not known' : 'Line empty', { part: name })`,
  `t('Line empty', { part: name })`,
  'a wallet that was not read whole says empty',
  '15444',
);
m(
  'f16528',
  'fault',
  F + 'home/screen/pay-yourself.ts',
  `rows: read.flatMap(({ data }) => data.rows.map((r) => ({ asset: r.symbol, amount: r.amount }))),`,
  `rows: read.slice(0, 1).flatMap(({ data }) => data.rows.map((r) => ({ asset: r.symbol, amount: r.amount }))),`,
  'dollars on the second network are not counted',
  '16528',
);
m(
  'f16528b',
  'fault',
  F + 'home/screen/pay-yourself.ts',
  `unreadNetworks: networks.map(({ name }) => name).filter((name) => !whole.has(name)),`,
  `unreadNetworks: [],`,
  'a network that was not read is not named',
  '16528',
);
m(
  'f16546',
  'fault',
  F + 'trade/orders/VenueOrders.tsx',
  `    : trigger.state === 'triggered'`,
  `    : trigger.state === ('never' as string)`,
  'a stop that fired says it is still waiting',
  '16546',
);
m(
  'f16118',
  'fault',
  F + 'trade/screen/desk/VenueOrderChanges.tsx',
  `          <SessionStartHere code={note?.code} onLive={() => void confirm()} />`,
  ``,
  'cancelling many orders is refused for want of a session with no way on',
  '16118',
);
m(
  'f15542',
  'fault',
  F + 'money/business-payouts/BusinessPayoutsRoom.tsx',
  `<Button tone="primary" disabled={change.busy || confirming} onClick={() => setConfirming(true)}>`,
  `<Button tone="primary" disabled={change.busy || confirming} onClick={() => void change.run(BANK_BUSINESS_PAYOUTS_CONFIRM_RUN, { runId: run.id }, businessBulkRunSchema, () => t('confirmed'))}>`,
  'a business payout is confirmed without a fresh second factor',
  '15542',
);
m(
  'f15178',
  'fault',
  F + 'home/screen/pay-yourself.ts',
  `const row = rows.find((r) => r.asset === asset);`,
  `const row = rows.find((r) => r.asset === PAY_ASSET);`,
  'paying yourself reads the wrong dollar row of the venue',
  '15178',
);

batch2(m, F, S, A);
batch3(m, F);
batch4(m);
batch5(m, F);
batch6(m, F);
batch7(m, F);
batch8(m, F);
batch9(m);
batch10(m);
batch11(m);
batch12(m);
batch13(m);

let bad = 0;
const ids = new Set();
for (const x of L) {
  if (ids.has(x.id)) {
    bad++;
    console.log('DUP', x.id);
  }
  ids.add(x.id);
  let src = '';
  try {
    // The last batch is written against the cut itself, which has moved on from this branch.
    src =
      x.origin === 'own13' ||
      x.origin === 'own12' ||
      x.origin === 'own11' ||
      x.origin === 'own10' ||
      x.origin === 'own8' ||
      x.origin === 'own9'
        ? execFileSync(
            'git',
            ['show', `refs/tmp/${x.origin === 'own13' ? 'r3' : x.origin.startsWith('own1') ? 'next' : 'ready'}:${x.file}`],
            {
              encoding: 'utf8',
              maxBuffer: 1 << 28,
            },
          )
        : readFileSync(x.file, 'utf8');
  } catch {
    bad++;
    console.log('NOFILE', x.id, x.file);
    continue;
  }
  const n = src.split(x.find).length - 1;
  if (n !== 1) {
    bad++;
    console.log('COUNT', n, x.id, x.file, '|', x.find.slice(0, 90).replace(/\n/g, '\\n'));
  }
}
console.log(
  L.length,
  'mistakes',
  L.filter((x) => x.origin === 'own').length,
  'own',
  L.filter((x) => x.origin !== 'own').length,
  'faults',
  bad,
  'bad',
);
if (!bad) writeFileSync(new URL('./mistakes.json', import.meta.url), JSON.stringify(L, null, 1) + '\n');
