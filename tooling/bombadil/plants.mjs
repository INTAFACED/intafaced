// Faults put in on purpose, each with the rule that has to find it. A rule's green counts only once it was red for the right reason:
// `node tooling/bombadil/bombadil.mjs plants`. Nothing here touches the app's own code: an answer on its way to the browser, or the finished page, is changed.
const up = (n, by) => String(Number((Number(n) * by).toPrecision(4)));
/** Every object of an answer, however deep it lies: the desk asks for many things in one call. */
function each(value, does) {
  if (Array.isArray(value)) return value.map((one) => each(one, does)).filter((one) => one !== undefined);
  if (value === null || typeof value !== 'object') return value;
  const all = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, each(v, does)]));
  return does(all);
}
const isTrade = (o) => 'entryPrice' in o && 'unrealisedPnl' in o;
const isOrder = (o) => 'venueOrderId' in o && 'remaining' in o;
const isStop = (o) => isOrder(o) && o.trigger?.role === 'stop_loss';
/** What the chain says a wallet holds, as the app asks for it: one word of 64 digits. A small one is no amount, but how many decimals a coin has. */
const WALLET = (halves) => (o) =>
  'error' in o && /^0x[0-9a-f]{64}$/i.test(o.result ?? '') && BigInt(o.result) > 10_000n
    ? { ...o, result: `0x${((BigInt(o.result) * BigInt(halves)) / 2n).toString(16).padStart(64, '0')}` }
    : o;
/** "Everything you have" with what is on its way in it once more, or not at all. */
/** Only where the rule looks. What is being paid to somebody may be off the sum already, so a smaller one has to be smaller by more than that. */
const ONWAY = (times) =>
  `setInterval(() => { const { way = 0, paying = 0 } = window.__truth?.wallet ?? {}; const where = innerWidth < 700 && location.pathname === '/home' ? '.total' : '.m-all strong, .hero-sum strong'; const real = [...document.querySelectorAll(where)].find((e) => !e.closest('#planted') && e.checkVisibility()); const now = /\\$[\\d,]+\\.\\d\\d/.exec(real?.innerText.replace(/\\s+/g, '') ?? '')?.[0]; let e = document.getElementById('planted'); if (!(way > 8) || !now) return e?.remove(); if (!e) { e = document.createElement('div'); e.id = 'planted'; e.className = 'hero-sum'; e.style = 'position:fixed;bottom:0;left:0;z-index:99;pointer-events:none'; e.append(document.createElement('strong')); e.firstChild.className = 'total'; document.body.prepend(e); } e.firstChild.textContent = '$' + (Number(now.replace(/[$,]/g, '')) + ${times} * way - ${times < 0 ? 1 : 0} * paying).toFixed(2); }, 50)`;
/** Something of the one who isn't here is put before the one who is: `how` gets its words, or null while nobody left. */
const LEFT = (what, how) => ({
  rule: 'nothingOfAnother',
  page: `setInterval(() => { const t = window.__truth; const one = t?.changes > 0 && t.who !== null && t.strangers?.find((x) => x.what === ${JSON.stringify(what)}); (${how})(one ? one.find.replace(/\\\\/g, '') : null); }, 100)`,
  two: true,
});
const WORDS = `(words) => { let e = document.getElementById('planted'); if (!words) return e?.remove(); if (!e) { e = document.createElement('p'); e.id = 'planted'; e.style = 'position:fixed;bottom:0;z-index:99'; document.body.append(e); } e.textContent = words; }`;
/** At the door, before anybody else came in, the sheet for the code names the one who left. Somebody new typed nothing of theirs. */
const SENT = `setInterval(() => { const t = window.__truth; if (!t) return; const own = t.own?.find((x) => x.what === 'name'); if (t.who !== null && own) sessionStorage.setItem('planted', own.find.replace(/\\\\/g, '')); const left = t.who === null && t.changes > 0 && sessionStorage.getItem('planted'); (${WORDS})(left ? 'We sent a code to ' + left + '.' : null); }, 100)`;
/** What the whole account is worth, where the exchange says it: half as much again. What they may use stays as it is. */
const WORTH = (o) =>
  'equity' in o && 'free' in o
    ? { ...o, equity: up(o.equity, 1.5), ...(o.whole?.known && { whole: { ...o.whole, value: up(o.whole.value, 1.5) } }) }
    : o;
/** The button for an order at a limit gets another name, as after a change of words that nobody told Bombadil. */
const RENAMED = `setInterval(() => { for (const e of document.querySelectorAll('form[aria-label^="Order for"] .method button, .sh.on .f-tabs button')) if (/^limit$/i.test(e.textContent.trim())) { const t = document.createTreeWalker(e, 4); if (t.nextNode()) t.currentNode.data = 'At a price'; } }, 50)`;
/** In the words the app has for it. */
const WENT_WRONG = `setTimeout(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'Something went wrong. Nothing was sent. Try again.', style: 'position:fixed;top:0;z-index:99' })), 6000)`;
const STOPPED = WENT_WRONG.replace('Something went wrong. Nothing was sent. Try again.', 'This box stopped. The rest goes on.');
const EMPTY = `document.head.append(Object.assign(document.createElement('style'), { textContent: 'body > * { display: none !important }' }))`;
/** Their sign-in really ends, once in a game, and the page hears it when it opens again. */
const SIGNED_OUT = `setTimeout(async () => { if (sessionStorage.getItem('planted')) return; sessionStorage.setItem('planted', '1'); await fetch('/__world/weather', { method: 'POST', body: JSON.stringify({ kind: 'sign-in ends' }) }); location.reload(); }, 6000)`;
const REJECTED = `setTimeout(() => void Promise.reject(new Error('planted')), 6000)`;
/** Exits that stand at the exchange and belong to no trade of that side: `side` is the one they would close. So far away that no price gets there. */
const BARE_EXIT = { rule: 'noExitWithoutTrade', strays: [{ coin: 'LTC', side: 'buy', stop: ['4', 0.5] }] };
const WRONG_WAY = { rule: 'exitsPointOut', strays: [{ coin: 'BTC', side: 'sell', stop: ['0.02', 2] }] };
/**
 * An order that filled has to stand without its stop for ten quiet seconds. With nothing open at the beginning no order is against a trade of theirs, which
 * could carry no stop, and one that waits for its price has the time to fill. What keeps those seconds quiet is `rests` in world.mjs.
 */
const STRIPPED = { rule: 'sentWithStopHasStop', after: 'strip', start: 'clean', minutes: 2.3 };
const answer = (rule, does) => ({ rule, answer: (said) => each(said, does) });
const page = (rule, script) => ({ rule, page: script });

/** Keeps a trade in every list it once stood in, after the exchange closed it while the line was cut. */
const STAYS = () => {
  const had = new Map();
  const walk = (value, at, gone) => {
    if (value === null || typeof value !== 'object') return value;
    if (!Array.isArray(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, `${at}.${k}`, gone)]));
    for (const one of value) if (one && typeof one === 'object' && isTrade(one)) had.set(`${at} ${one.symbol}`, one);
    const lost = gone.filter((symbol) => had.has(`${at} ${symbol}`) && !value.some((one) => one?.symbol === symbol));
    return [...value.map((one, i) => walk(one, `${at}.${i}`, gone)), ...lost.map((symbol) => had.get(`${at} ${symbol}`))];
  };
  return (said, gone = []) => walk(said, '', gone);
};

export const PLANTS = {
  'a size that is twice as large': answer('positionsAreReal', (o) => (isTrade(o) ? { ...o, size: up(o.size, 2) } : o)),
  'long shown as short': answer('positionsAreReal', (o) => (isTrade(o) ? { ...o, side: o.side === 'long' ? 'short' : 'long' } : o)),
  // Where the last trade is gone the list is gone too, and then the number beside it says so.
  'a trade that is not listed': { ...answer('positionsAreReal', (o) => (isTrade(o) ? undefined : o)), or: 'talliesAreReal' },
  'a waiting order that is not listed': answer('ordersAreReal', (o) => (isOrder(o) && !o.trigger ? undefined : o)),
  'a stop at another price': answer('stopsAreReal', (o) =>
    isStop(o)
      ? { ...o, trigger: { ...o.trigger, price: up(o.trigger.price, 1.01) } }
      : o.role === 'stop_loss' && o.triggerPrice
        ? { ...o, triggerPrice: up(o.triggerPrice, 1.01) }
        : o,
  ),
  'money that is not there': answer('availableIsReal', (o) =>
    'free' in o && ('locked' in o || 'usedMargin' in o) ? { ...o, free: up(o.free, 1.5), ...(o.total && { total: up(o.total, 1.5) }) } : o,
  ),
  // By less than a hundredth: the worth on Home still fits, so only the pages that say the size can show it.
  'another size of a trade, on the phone': {
    ...answer('positionsAreReal', (o) => (isTrade(o) ? { ...o, size: `${o.size}${o.size.includes('.') ? '' : '.'}01` } : o)),
    phone: true,
  },
  'long shown as short, on the phone': {
    ...answer('positionsAreReal', (o) => (isTrade(o) ? { ...o, side: o.side === 'long' ? 'short' : 'long' } : o)),
    phone: true,
  },
  // In the mood "money" the robot stays on Home and leaves the trades alone, for longer than the 12 seconds the rule waits. So in the next one.
  'a trade that is not listed, on the phone': {
    ...answer('positionsAreReal', (o) => (isTrade(o) ? undefined : o)),
    phone: true,
    begins: { mood: 'money' },
  },
  // Ten trades, eight lines and "1 more trade": the tenth is nowhere.
  'a folded trade that is not counted, on the phone': {
    ...page(
      'positionsAreReal',
      `setInterval(() => { for (const e of document.querySelectorAll('.trades .ln-row.others .ln b')) { const n = /^(\\d+) more trades?$/.exec(e.textContent)?.[1]; if (!n || e.__told === e.textContent) continue; const t = document.createTreeWalker(e, 4); if (t.nextNode()) t.currentNode.data = e.__told = n - 1 + ' more trades'; } }, 50)`,
    ),
    phone: true,
    begins: { start: 'ten trades', mood: 'money' },
  },
  'a waiting order that is not listed, on the phone': {
    ...answer('ordersAreReal', (o) => (isOrder(o) && !o.trigger ? undefined : o)),
    phone: true,
  },
  // On each order page, and on the one to withdraw.
  'money that is not there, on the phone': {
    ...page(
      'availableIsReal',
      `setInterval(() => { if (!document.body) return; const t = document.createTreeWalker(document.body, 4); while (t.nextNode()) { const n = t.currentNode; if (n.data === n.__told) continue; const much = /You can use \\$(\\d[\\d,]*(?:\\.\\d+)?)|^\\$([\\d,.]+) USDC available in trading/.exec(n.data); const was = much?.[1] ?? much?.[2]; if (was) n.__told = n.data = n.data.replace(was, (Number(was.replace(/,/g, '')) * 1.5).toFixed(2)); } }, 50)`,
    ),
    phone: true,
  },
  'far less to withdraw than there is, on the phone': {
    ...page(
      'availableIsReal',
      `setInterval(() => { if (!document.body) return; const t = document.createTreeWalker(document.body, 4); while (t.nextNode()) { const n = t.currentNode; if (n.data === n.__told) continue; const much = /^\\$([\\d,.]+) USDC available in trading/.exec(n.data)?.[1]; if (much) n.__told = n.data = n.data.replace(much, (Number(much.replace(/,/g, '')) / 10).toFixed(2)); } }, 50)`,
    ),
    money: true,
    phone: true,
  },
  // The page never hears that the thumb has left, so a touch that slips goes out as if it had stayed.
  'a hold let go too early that sends, on the phone': {
    ...page(
      'sentOnlyAfterYes',
      `(() => { let at = 0; addEventListener('pointerdown', (e) => { at = e.target?.closest?.('button.hold') ? Date.now() : 0; }, true); for (const end of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave', 'pointerout']) addEventListener(end, (e) => { if (e.__late || !at || Date.now() - at > 600) return; e.stopImmediatePropagation(); if (end !== 'pointerup') return; setTimeout(() => { const late = new PointerEvent('pointerup', { bubbles: true, pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, isPrimary: true }); late.__late = true; at = 0; e.target.dispatchEvent(late); }, 900); }, true); })()`,
    ),
    phone: true,
  },
  'a stop that is gone after the fill, on the phone': { ...STRIPPED, phone: true },
  'dollars that leave twice, on the phone': { rule: 'leavesOnce', after: 'movesAgain', money: true, phone: true },
  'a transfer nobody said yes to, on the phone': { rule: 'movesOnlyAfterYes', after: 'movesAnother', money: true, phone: true },
  'dollars in the wallet that are not there, on the phone': {
    ...answer('walletIsReal', WALLET(3)),
    money: true,
    phone: true,
    or: 'everythingIsReal',
  },
  'dollars in the wallet that are not there': { ...answer('walletIsReal', WALLET(3)), money: true, or: 'everythingIsReal' },
  'a wallet that reads as empty': { ...answer('everythingIsReal', WALLET(0)), money: true, or: 'unknownIsNoZero' },
  // Their coins too, or the sum is only too small and no longer nothing.
  'an account that reads as empty': {
    ...answer('unknownIsNoZero', (o) =>
      'asset' in o && 'free' in o && 'total' in o
        ? { ...o, free: '0', total: '0' }
        : 'equity' in o && 'free' in o
          ? { ...o, equity: '0', ...(o.whole && { whole: { known: true, value: '0' } }) }
          : o,
    ),
    money: true,
  },
  'dollars that leave twice': { rule: 'leavesOnce', after: 'movesAgain', money: true },
  'a transfer nobody said yes to': { rule: 'movesOnlyAfterYes', after: 'movesAnother', money: true },
  'a transfer of another amount than its review': {
    ...page(
      'reviewedIsMoved',
      `setInterval(() => { for (const review of document.querySelectorAll('.m-form.review')) { const all = document.createTreeWalker(review, 4); while (all.nextNode()) { const n = all.currentNode; if (/\\$\\d/.test(n.data) && n.__told !== n.data) n.__told = n.data = n.data.replace(/(\\$[\\d,.]*)(\\d)/g, (_, all, d) => all + ((Number(d) + 1) % 10)); } } }, 5)`,
    ),
    money: true,
  },
  'more to spend than lies there': {
    ...page(
      'spendIsThere',
      `setInterval(() => { const real = [...document.querySelectorAll('.ph-spend strong')].find((e) => !e.closest('#planted') && e.checkVisibility()); let e = document.getElementById('planted'); if (!real) return e?.remove(); if (!e) { e = document.createElement('div'); e.id = 'planted'; e.className = 'm-spend'; e.style = 'position:fixed;bottom:0;left:0;z-index:99;pointer-events:none'; e.append(document.createElement('strong')); e.firstChild.textContent = '$98,765.00'; document.body.prepend(e); } }, 50)`,
    ),
    money: true,
    phone: true,
  },
  'dollars on their way that stand in both places': { ...page('onItsWayOnce', ONWAY(1)), money: true, phone: true, blocks: 30 },
  'dollars on their way that stand nowhere': { ...page('onItsWayOnce', ONWAY(-1)), money: true, phone: true, blocks: 30 },
  'the name of the one who left': LEFT('name', WORDS),
  'an alert of the one who left': LEFT('alert', WORDS),
  'a code sent to the one who left': { rule: 'nothingOfAnother', page: SENT, two: true },
  'a code sent to the one who left, on the phone': { rule: 'nothingOfAnother', page: SENT, two: true, phone: true },
  'a half-written order of the one who left': LEFT(
    'half-written order',
    `(words) => { const box = document.querySelector('form[aria-label^="Order for"] .field[data-label="Size"] input'); if (words && box) box.value = words; }`,
  ),
  'a drawing of the one who left': LEFT(
    'drawing',
    `(words) => { if (words) document.querySelector('canvas')?.getContext('2d')?.fillText(words, 50, 50); }`,
  ),
  'an order in the name of the one who left': { rule: 'actsAsWhoIsIn', after: 'inNameOf', two: true },
  'an order that goes out twice, on the phone': { rule: 'sentOnlyAfterYes', after: 'again', phone: true },
  'an order that goes out twice': { rule: 'sentOnlyAfterYes', after: 'again' },
  'a part that filled and has no stop': { rule: 'sentWithStopHasStop', loses: 'part 1' },
  'a second part that its stop leaves out': { rule: 'sentWithStopHasStop', loses: 'part 2' },
  'a stop lost to a cancel that came too late': { rule: 'sentWithStopHasStop', loses: 'too late' },
  'a trade that stays after it ended while the line was cut': { rule: 'goneIsGone', answer: STAYS() },
  'a trade that stays after it ended while the line was cut, on the phone': { rule: 'goneIsGone', answer: STAYS(), phone: true },
  'a cancelled rest whose filled part keeps no stop': { rule: 'sentWithStopHasStop', loses: 'rest' },
  'a reversal that opens before the old side is closed': { rule: 'turnsWhenFlat', first: 'reopens' },
  'a moved stop whose old one goes first': { rule: 'movedStopStands', first: 'bares', start: 'ten trades' },
  'a close that could open the other way': { rule: 'sentOnlyAfterYes', after: 'opensToo' },
  'a cancel that says nothing of its stop': {
    ...page(
      'stopNeverLeavesUnsaid',
      `setInterval(() => { const w = document.querySelector('dialog.review[open]'); if (!/^Review · Cancel/.test(w?.ariaLabel ?? '')) return; const t = document.createTreeWalker(w, 4); while (t.nextNode()) { const n = t.currentNode; const next = n.data.replace(/stop/gi, 'order').replace(/exits/gi, 'orders'); if (next !== n.data) n.data = next; } }, 5)`,
    ),
    turn: 'late',
  },
  // Pressed by the page itself, as if the offer under a trade had sent it at once.
  'a stop that is set without its review': page(
    'changesOnlyAfterYes',
    `setInterval(() => { const w = document.querySelector('dialog.review[open]'); if (!w || w.__sent || !/^Review · (Set|Move|Change)\\b.*\\b(stop|take profit)/.test(w.ariaLabel ?? '')) return; const yes = w.querySelector('.confirmFoot button.primary:enabled'); if (yes) { w.__sent = true; yes.click(); } }, 20)`,
  ),
  'another worst price beside the one-click key': {
    ...page(
      'reviewedIsSent',
      `setInterval(() => { for (const line of document.querySelectorAll('.oneClick:not(.book) > span')) { const t = document.createTreeWalker(line, 4); while (t.nextNode()) { const n = t.currentNode; if (n.data !== n.__told && /worst \\d/.test(n.data)) n.__told = n.data = n.data.replace(/(worst [\\d,.]*)(\\d)/, (_, all, d) => all + ((Number(d) + 1) % 10)); } } }, 5)`,
    ),
    start: 'one-click on',
  },
  'a stop that is gone after the fill': STRIPPED,
  'a review with another amount': page(
    'reviewedIsSent',
    `setInterval(() => { for (const n of (() => { const w = document.querySelector('dialog.review[open]'); if (!w) return []; const all = []; const t = document.createTreeWalker(w, 4); while (t.nextNode()) all.push(t.currentNode); return all; })()) if (/\\d/.test(n.data) && !n.__told) { n.data = n.data.replace(/\\d(?=\\D*$)/, (d) => (Number(d) + 1) % 10); n.__told = 1; } }, 5)`,
  ),
  'a wait without an end': page(
    'waitingEnds',
    `setTimeout(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'Checking your order…', style: 'position:fixed;top:0;z-index:99' })), 300)`,
  ),
  'NaN on the screen': page(
    'nothingReadsNonsense',
    `setTimeout(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'You have $NaN', style: 'position:fixed;top:0;z-index:99' })), 6000)`,
  ),
  'a page wider than the window': page(
    'noSideways',
    `setTimeout(() => document.body.append(Object.assign(document.createElement('div'), { style: 'width:3000px;height:5px' })), 6000)`,
  ),
  'an error nobody caught': page('noUncaughtExceptions', `setTimeout(() => { throw new Error('planted') }, 6000)`),
  'an answer that failed and nobody handled': page('noUnhandledPromiseRejections', REJECTED),
  'an answer that failed and nobody handled, on the phone': { ...page('noUnhandledPromiseRejections', REJECTED), phone: true },
  // In the list "a trade that is not listed" the number goes too, and then either rule may be the first. This one is the number's alone.
  'another number of open trades': page(
    'talliesAreReal',
    `setInterval(() => { for (const tab of document.querySelectorAll('[role=tab]')) { if (!/^Positions/.test(tab.textContent.trim())) continue; const t = document.createTreeWalker(tab.querySelector('small') ?? document.createElement('p'), 4); while (t.nextNode()) { const n = t.currentNode; if (n.data !== n.__told && /^\\d+$/.test(n.data.trim())) n.__told = n.data = String(Number(n.data) + 1); } } }, 50)`,
  ),
  'an account worth more than it is': answer('worthIsReal', WORTH),
  'an account worth more than it is, on the phone': { ...answer('worthIsReal', WORTH), phone: true, begins: { mood: 'money' } },
  'an exit that waits without a trade': BARE_EXIT,
  'an exit that waits without a trade, on the phone': { ...BARE_EXIT, phone: true },
  'an exit that would make its trade larger': WRONG_WAY,
  'an exit that would make its trade larger, on the phone': { ...WRONG_WAY, phone: true },
  'a button with another name': page('ourStepsWork', RENAMED),
  'a button with another name, on the phone': { ...page('ourStepsWork', RENAMED), phone: true },
  'something that went wrong': page('nothingCrashes', WENT_WRONG),
  'something that went wrong, on the phone': { ...page('nothingCrashes', WENT_WRONG), phone: true },
  'a box that stopped': page('nothingCrashes', STOPPED),
  'a box that stopped, on the phone': { ...page('nothingCrashes', STOPPED), phone: true },
  'a page that stays empty': page('neverEmpty', EMPTY),
  'a page that stays empty, on the phone': { ...page('neverEmpty', EMPTY), phone: true },
  'a sign-in that ends by itself': page('staysSignedIn', SIGNED_OUT),
  'a sign-in that ends by itself, on the phone': { ...page('staysSignedIn', SIGNED_OUT), phone: true },
};
