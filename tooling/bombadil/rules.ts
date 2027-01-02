// What must always hold while Bombadil uses the desk in ways nobody would think of: `node tooling/bombadil/bombadil.mjs --help`.
// Each rule compares what a person reads with what the exchange holds at the same moment (world.mjs). A rule that looks at something rare has a
// count beside it of how often it really looked (tested.mjs), because a rule that never looked at anything also never fails.
import { always } from '@antithesishq/bombadil';
import { extract } from '@antithesishq/bombadil/browser';

export { actions } from './moves.ts';

/** One look at the page and the exchange together. Runs in the browser, so it holds everything it needs. */
const look = extract((state) => {
  const { document, window } = state;
  const text = (e) => (e?.innerText ?? e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const number = (words) => (/-?[\d,]+(?:\.\d+)?/.exec((words ?? '').replace('−', '-'))?.[0] ?? '').replace(/,/g, '') || null;
  const shown = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility());
  const heard = window.__truth ?? null;
  // With nobody signed in there is nothing to hold a balance or a trade against.
  const truth = heard?.who === null ? null : heard;
  const table = (name, row) => {
    // A trade or an order can have a second row under it, which says more about it.
    const now = shown(`table.${name}:not([data-last]) > tbody > tr`).filter(
      (tr) => name !== 'openPositions' || tr.querySelector('.marketLink'),
    );
    return now.length ? now.map(row) : null;
  };
  const tab = (name) => shown('[role="tab"]').find((e) => text(e).startsWith(name));
  const count = (name) => number(text(tab(name)?.querySelector('small')));
  const tally = (name) => (tab(name)?.ariaSelected === 'true' ? count(name) : null);
  const positions = table('openPositions', (tr) => {
    const exits = text(tr.cells[8]).split('/');
    return {
      market: `${text(tr.querySelector('.marketLink b'))}-PERP`,
      side: /Long/.test(text(tr.cells[0])) ? 'long' : 'short',
      // While sizes are being changed there is a field in each row, and the size itself stands out of sight behind it.
      size: number(tr.querySelector('.keepSize input') ? tr.cells[1].querySelector('[aria-hidden]')?.textContent : text(tr.cells[1])),
      entry: tr.querySelector('.entryPrice data')?.value ?? null,
      stop: exits[0].trim(),
    };
  });
  // An order that waits here for a price (desk/waits) is none of the exchange's. Any other row without a name stays in, and counts as wrong.
  const orders =
    table('openOrders', (tr) =>
      tr.matches('.waitRow')
        ? null
        : { ref: tr.dataset.orderRef ?? null, price: number(text(tr.cells[3])), size: number(text(tr.cells[4])) },
    )?.filter((o) => o !== null) ?? null;
  const pair = (name) =>
    shown('section.wallet .pair')
      .find((e) => text(e).startsWith(name))
      ?.querySelector('data')?.value ?? null;
  // The phone: its trades stand on Home, one line each, and the page of a coin says the size of the trade in it.
  const small = window.innerWidth < 700;
  const sheets = small ? shown('.sh.on') : [];
  const atHome = small && window.location.pathname === '/home' && shown('[data-goes="worth"]').length > 0;
  const lines = !atHome
    ? null
    : shown('.trades .ln-row.trade').map((e) => ({
        market: `${(e.querySelector('.ln b')?.firstChild?.textContent ?? '').trim()}-PERP`,
        side: e.querySelector('.ln .short') ? 'short' : 'long',
        worth: number(text(e.querySelector('.ln small'))),
        stop: text(e.querySelector('.track small')),
      }));
  // From ten trades on Home folds the small ones into one line, until a touch lays them out: how many, the names that have room, and what they make together.
  const fold = atHome ? shown('.trades .ln-row.others').find((e) => /^\d+ more trades?$/.test(text(e.querySelector('.ln b')))) : null;
  const makes = text(fold?.querySelector('.lb b'));
  const folded = fold
    ? {
        count: Number(number(text(fold.querySelector('.ln b')))),
        names: text(fold.querySelector('.ln small')).split(', '),
        // "–" is no zero.
        makes: number(makes) === null ? null : Number(number(makes)) * (/^[−-]/.test(makes) ? -1 : 1),
      }
    : null;
  // Home says what a trade is worth. How large it is stands on three pages: the coin's own, the one to close it, and Pro above its order.
  const sizes = sheets.flatMap((e) => {
    const words = text(e);
    const named = { Bitcoin: 'BTC', Ethereum: 'ETH', Solana: 'SOL' }[text(e.querySelector('.c-name b')).split(' ')[1]];
    const [all, side, size, coin] =
      {
        coin: () => /Position ?(long|short) [\d.]+×.*?Size · Value ?([\d.,]+) ?([A-Z]+)/.exec(words),
        close: () => {
          const [found, name, way] = /^Close (\w+) (long|short)/.exec(text(e.querySelector('.c-name b'))) ?? [];
          const much = found && /^([\d.,]+) \w+ open/.exec(text(e.querySelector('.c-name small')));
          return much && [found, way, much[1], name];
        },
        trade: () => {
          const open = /^(Long|Short) ([\d.,]+) open/.exec(text(e.querySelector('.c-name small')));
          return open && named && [open[0], open[1].toLowerCase(), open[2], named];
        },
      }[e.dataset.page]?.() ?? [];
    return all ? [{ market: `${coin}-PERP`, side, size: size.replace(/,/g, '') }] : [];
  });
  const inTrading = small ? number(text(shown('[data-goes="place trading"] .lb b')[0])) : null;
  const review = shown('dialog.review[open]')[0] ?? sheets.find((e) => e.querySelector('.hold-box')) ?? shown('.m-form.review')[0] ?? null;
  const body = text(document.body);
  const wide = document.documentElement.scrollWidth - window.innerWidth;
  // Every wait on the page with the moment it began (ears.js). One that counts its seconds aloud is told, not stuck.
  const waited = window.__waits?.() ?? {};
  const waits = Object.keys(waited);
  const counts = /Nothing is sent yet, Esc stops it · \d+s/.test(body);
  const calmSince = truth ? truth.at - truth.calmFor : Date.now();
  const waitedFor = Object.fromEntries(waits.map((words) => [words, counts ? 0 : Date.now() - Math.max(waited[words], calmSince)]));
  // Home gives the exchange's record of a new account two minutes to hold their last trade before it says from when it counts (`CATCHES_UP`,
  // live/money/then.ts). Only that line has the dash after it, in the place of its figure.
  const waiting = waits.find((words) => waitedFor[words] > (words === 'Checking… –' ? 140_000 : 20_000)) ?? null;
  // The phone says it on each order page, and for what may leave on the page to withdraw. Orders that wait in the same market move the first one, at
  // another leverage, by what they are worth at most.
  const top = sheets.at(-1);
  const coin = { Bitcoin: 'BTC', Ethereum: 'ETH', Solana: 'SOL' }[
    /^(?:Long|Short) (\w+)$/.exec(text(top?.querySelector('.c-name b')))?.[1]
  ];
  const usable =
    top?.dataset.page === 'trade' && coin
      ? /You can use (\$[\d.,]+)/
      : top?.dataset.page === 'shift'
        ? /(\$[\d.,]+) USDC available in trading/
        : null;
  const held =
    top?.dataset.page === 'trade'
      ? (truth?.orders ?? [])
          .filter((o) => o.market === `${coin}-PERP` && !o.reduceOnly && !o.role)
          .reduce((sum, o) => sum + Number(o.left) * Number(o.price), 0)
      : 0;
  const free = small ? number(usable?.exec(text(top.querySelector('.f-note')))?.[1]) : pair('Available');
  const tallies = { positions: count('Positions'), orders: count('Open orders') };

  // Each fact the desk shows beside the exchange's: true, false, or null where neither can be seen right now.
  const plain = (n) => (n === null ? null : String(Number(n)));
  const same = (one, other) => JSON.stringify([...one].sort()) === JSON.stringify([...other].sort());
  const trade = (p) => `${p.market} ${p.side} ${plain(p.size)}`;
  const hidden = shown('[aria-pressed="true"]').some((e) => /my amounts/i.test(e.ariaLabel ?? '')) || /\$?••+ ?(?:\$|USDC)|\$••/.test(body);
  // "If every price falls 10%": until they go back, Home says what would be, and no longer what is. What a price moves is then not the exchange's. Their
  // wallet's dollars, what may leave, sizes and waiting orders are still held against it.
  const wouldBe = shown('.price-notice').some((e) => /^(?:This account, i|I)f .+ (?:falls|rises) [\d.]+%/.test(text(e)));
  const seen = hidden ? null : (positions ?? (tally('Positions') === '0' ? [] : null));
  const listed = orders ?? (tally('Open orders') === '0' ? [] : null);
  // Home and Money, where each place a person keeps money in says what lies there. Their own wallet, and what all of it comes to.
  const figure = (s, from = document) => number(text([...from.querySelectorAll(s)].filter((e) => e.checkVisibility())[0]));
  // Search lists the same places, with an address where a sum could be: "0x…" is no $0.
  const place = (name) =>
    number(
      shown(`[data-goes="place ${name}"]`)
        .flatMap((e) => [...e.querySelectorAll('.n, .lb b')].filter((one) => one.checkVisibility()).map(text))
        .find((words) => /^[−-]?\$/.test(words)),
    );
  const vessel = (name) => shown('.vessel').find((e) => e.ariaLabel === name) ?? null;
  const walletDollars = small
    ? window.location.pathname === '/home'
      ? place('wallet')
      : null
    : vessel('Your wallet')
      ? number(
          (/^Dollars (\$[\d,.]+)/.exec(
            text([...vessel('Your wallet').querySelectorAll('.v-coin')].find((e) => /^Dollars/.test(text(e)))),
          ) ?? [])[1],
        )
      : place('wallet');
  // The phone's Money room has one line for the wallet, with the coin in it that pays the network.
  const walletWhole = small && window.location.pathname === '/money' ? place('wallet') : null;
  // Where nothing can be spent now, the phone's Money room heads the same place with "Everything you have".
  const isAll = small && /^Everything you have/.test(text(shown('.ph-spend h1')[0]));
  const everything = figure(
    small && window.location.pathname === '/home' ? 'strong.total, .total' : isAll ? '.ph-spend strong' : '.m-all strong, .hero-sum strong',
  );
  const canSpend = isAll ? null : figure('.m-spend strong, .ph-spend strong');
  const equity =
    shown('section.wallet strong data')[0]?.value ??
    inTrading ??
    (vessel('Trading') ? figure('.v-head strong', vessel('Trading')) : place('trading'));
  // Home calls its line "Dollars in trading", and lists the coins that lie there by themselves.
  const noCoins =
    equity !== null &&
    !shown('section.wallet strong data')[0] &&
    !vessel('Trading') &&
    /Dollars/.test(text(shown('[data-goes="place trading"]')[0]));
  const near = (one, other, part) => Math.abs(Number(one) - Number(other)) <= 1 + Math.abs(Number(other)) * part;
  const worthOf = (all) => all.reduce((sum, p) => sum + Number(p.size) * Number(p.mark), 0);
  const profit = (truth?.positions ?? []).reduce((sum, p) => sum + Number(p.pnl), 0);
  // Every trade without a line of its own is in the folded one, and nothing else is.
  const others = lines && folded ? (truth?.positions ?? []).filter((p) => !lines.some((l) => l.market === p.market)) : [];
  const foldIsReal =
    !folded ||
    (folded.count === others.length &&
      folded.names.every((name) => others.some((p) => p.market === `${name}-PERP`)) &&
      folded.makes !== null &&
      Math.abs(folded.makes - others.reduce((sum, p) => sum + Number(p.pnl), 0)) <= 1 + worthOf(others) * 0.002);
  const onPhone =
    lines &&
    lines.length + (folded?.count ?? 0) === truth?.positions.length &&
    foldIsReal &&
    lines.every((l) =>
      truth.positions.some((p) => p.market === l.market && p.side === l.side && near(l.worth, Number(p.size) * Number(p.mark), 0.02)),
    );
  const resting = small ? shown('[data-goes^="order "]').map((e) => e.dataset.goes.slice(6)) : [];
  // Home lists the next seven things. Where there are fewer, every order that waits to open something is among them.
  const unlisted =
    atHome &&
    shown('.coming .ln-row').length < 7 &&
    (truth?.orders ?? []).some((o) => !o.role && !o.reduceOnly && !resting.some((id) => id === o.id || id === o.ref));
  const trades = seen ?? lines;
  const lying = Number(truth?.wallet?.dollars ?? 0);
  const gas = truth?.wallet ? Number(truth.wallet.eth) * truth.prices.ETH : 0;
  const between = (one, least, most, off) => Number(one) >= least - off && Number(one) <= most + off;
  const whole = !truth?.wallet
    ? 0
    : Number(truth.total) + truth.coins + profit + lying + Number(truth.wallet.way) + Number(truth.wallet.eth) * truth.prices.ETH;
  /** And in the wallet for orders from it (apart.mjs), at each price that ETH had in the last seconds. */
  const apart = truth?.wallet?.apart ?? { dollars: 0, eth: 0, prices: [0] };
  const wholes = (apart.eth ? apart.prices : [0]).map((price) => whole + apart.dollars + apart.eth * price);
  /** `less`: what the page hasn't read yet of the wallet. */
  const adds = (less = 0) =>
    wholes.some((sum) => between(everything, sum - less - Number(truth?.wallet?.paying), sum - less, 1 + whole * 0.0005));
  const all = !hidden && !wouldBe && everything !== null && truth?.wallet ? adds() : null;
  // Dollars that came while at least half as many went, between the same two looks at the wallet, are seen by nobody in its figure. So are those that left.
  const off = wholes.map((sum) => Number(everything) - sum).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
  const unseen =
    all === false && !!truth?.wallet?.others && (off > 0 ? truth.wallet.others.went : truth.wallet.others.came) >= Math.abs(off) / 2;
  const moving = Number(truth?.wallet?.way ?? 0) > 8;
  // What is typed at the door is the name of whoever signs in, and not read here.
  // Two people at one browser: what of the one who is in the page shows, and what of the other. In a text, in a field, or painted on a chart.
  const two = window.sessionStorage.getItem('two people') !== null;
  // While nobody is in, the door says back where it sent a code. An address that was typed there since the last one left is of whoever sits here now. In any
  // other words, and of somebody who left and was not typed again, it counts.
  const door = JSON.parse(window.sessionStorage.getItem('typed at the door') ?? 'null');
  const typed = heard?.who === null && door?.changes === heard.changes ? door.names : [];
  const told = !heard?.strangers
    ? ''
    : [
        typed.reduce((words, name) => words.replaceAll(`We sent a code to ${name}.`, ''), body),
        document.title,
        ...shown('input:not([name=username]), textarea').map((e) => e.value),
        ...shown('[aria-label]').map((e) => e.ariaLabel),
      ]
        .join(' ')
        .replace(/,/g, '');
  const shows = (marks, since) => {
    const words = [told, ...[...(window.__painted ?? [])].flatMap(([said, at]) => (at > since ? [said.replace(/,/g, '')] : []))].join(' ');
    return [...new Set((marks ?? []).filter((one) => new RegExp(one.find, 'i').test(words)).map((one) => one.what))];
  };
  const strangers = heard?.strangers ? shows(heard.strangers, heard.since + 1000) : null;
  const ownThings = heard?.own ? shows(heard.own, Date.now() - 2000) : [];
  /** What the exchange lets them use now, from and to, and what it lets leave: that is less where open trades still need some of it. */
  const range = (sum) => ({ least: Number(sum) * 0.998 - 1, most: Number(sum) * 1.002 + 1 });
  const lets = truth?.free
    ? {
        at: truth.at,
        least: range(Math.min(truth.free, truth.usable ?? truth.free)).least,
        most: range(Math.max(truth.free, truth.usable ?? truth.free)).most,
        leaves: truth.leaves == null ? null : range(truth.leaves),
      }
    : null;
  const leaving = top?.dataset.page === 'shift';
  const fits = (one) => {
    const is = leaving ? one.leaves : one;
    return !!is && Number(free) >= is.least - held && Number(free) <= is.most + held;
  };
  const agrees = {
    positions: small
      ? truth && !hidden && !wouldBe && lines
        ? onPhone
        : null
      : seen && truth && [truth, ...(window.__open ?? [])].some((then) => same(seen.map(trade), then.positions.map(trade))),
    sizes: sizes.length && truth && !hidden ? sizes.every((one) => truth.positions.some((p) => trade(p) === trade(one))) : null,
    tallies: tallies.positions !== null && truth ? Number(tallies.positions) === truth.positions.length : null,
    orders: small
      ? truth && (resting.length || unlisted)
        ? !unlisted && resting.every((id) => truth.orders.some((o) => o.id === id || o.ref === id))
        : null
      : listed &&
        truth &&
        same(
          listed.map((o) => o.ref),
          truth.orders.map((o) => o.ref),
        ),
    // A stop on a part, or several, stands there without a price of its own: then it counts that one is named at all.
    stops:
      trades?.length && truth && !wouldBe
        ? trades.every((p) => {
            // An order that enters on a breakout has a trigger of the same name, and protects nothing.
            const real = truth.orders
              .filter((o) => o.market === p.market && o.role === 'stop_loss' && o.reduceOnly && !o.waits)
              .map((o) => plain(o.price));
            const said = (p.stop.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => plain(n.replace(/,/g, '')));
            if (!real.length) return !said.length;
            // It is closing the trade at this moment, and a thin book takes its time: no price stands for it any more.
            if (/ fired$/.test(p.stop))
              return truth.orders.some((o) => o.market === p.market && o.role === 'stop_loss' && o.state === 'triggered');
            // Several at prices of their own: then the desk says how many prices, "2 stops". One past the liquidation closes nothing and isn't counted.
            const split = /^(\d+) stops$/.exec(p.stop);
            if (split) return Number(split[1]) <= new Set(real).size;
            return real.some((one) => said.includes(one)) || /part|level|of|%/i.test(p.stop);
          })
        : null,
    // The exchange says what may be taken out: of a trade with much leverage it keeps a tenth, though a new order could use that part.
    free: !hidden && free !== null && truth?.free && (!leaving || lets.leaves) ? fits(lets) : null,
    // What the account is worth, with what the open trades would make now and the coins that lie there.
    worth:
      !hidden && !wouldBe && equity !== null && truth?.total
        ? near(equity, Number(truth.total) + (noCoins ? 0 : truth.coins) + profit, 0.002)
        : null,
    // What was sent and isn't in a block yet lies in the wallet by the chain, and may be off it already on the page.
    wallet:
      !hidden && walletDollars !== null && truth?.wallet
        ? between(walletDollars, lying - Number(truth.wallet.paying) - Number(truth.wallet.entering), lying, 0.011)
        : !hidden && walletWhole !== null && truth?.wallet
          ? between(Number(walletWhole) - gas, lying - Number(truth.wallet.paying) - Number(truth.wallet.entering), lying, 1)
          : null,
    everything: !moving ? all : null,
    // Dollars between two places stand in one of them or on their way: counted twice or not at all, the sum is off by them. What somebody else paid
    // in or took out of the wallet meanwhile is another question, and the wallet has its own limit for it.
    // Once nothing is on its way and the sum is right, the seconds of that transfer are over, and the next one begins with none.
    way: moving && all === false ? (truth?.wallet?.lately ?? []).some((one) => adds(one)) : moving || all === true ? all : null,
    spend: !hidden && canSpend !== null && truth?.wallet ? Number(canSpend) <= Number(truth.wallet.dollars) + 0.011 : null,
    exits: truth ? !truth.wrong.some((one) => one.rule === 'noExitWithoutTrade') : null,
    filled: !(body.length < 20 && window.location.pathname !== '/__world/begin'),
    width: wide <= 2,
    strangers: strangers && !strangers.length,
    gone: null,
  };
  // The exchange closed a trade while the line was cut: nothing may still claim it, its stop or the money in it.
  if (truth?.gone?.length && (trades || sizes.length)) {
    const claims = [...(trades ?? []), ...sizes].some((p) => truth.gone.includes(p.market));
    agrees.gone = !claims && agrees.stops !== false && agrees.free !== false && agrees.worth !== false;
  }
  // For how long each was seen wrong, in milliseconds, since it was last seen right. Out of sight is no proof that it came right and no time that it was
  // wrong, and bad weather begins it anew. It outlives a reload.
  const kept = JSON.parse(window.sessionStorage.getItem('bombadil') ?? '{}');
  const wrongFor = {};
  for (const [name, holds] of Object.entries(agrees)) {
    const was = kept[name] ?? { ms: 0, at: null };
    // No weather excuses what is somebody else's.
    const stormy = !!truth && name !== 'width' && name !== 'strangers' && truth.calmFor < 1000;
    const more = holds === false && was.at !== null ? Math.min(Date.now() - was.at, 5000) : 0;
    kept[name] = { ms: holds === true || stormy ? 0 : was.ms + more, at: holds === false && !stormy ? Date.now() : null };
    wrongFor[name] = holds === false ? kept[name].ms : 0;
  }
  window.sessionStorage.setItem('bombadil', JSON.stringify(kept));
  // The phone says what is free for a second or two at a time, so it is never in sight for long enough. But a figure that is only old was right at some
  // moment: one that fits nothing the exchange said in the last 15 seconds of calm weather is wrong. A page that just opens gets a second.
  const said = lets
    ? [...JSON.parse(window.sessionStorage.getItem('bombadil lets') ?? '[]'), lets].filter(
        (one) => one.at > truth.at - 16_000 && one.at <= truth.at,
      )
    : [];
  window.sessionStorage.setItem('bombadil lets', JSON.stringify(said));
  // Nor does it say anything where nobody looked for some of those seconds.
  const isWhole =
    truth?.calmFor > 16_000 && truth.at - said[0]?.at > 14_000 && said.every((one, i) => !i || one.at - said[i - 1].at < 3000);
  if (small && isWhole && wrongFor.free > 1000 && !said.some(fits)) wrongFor.free = Math.max(wrongFor.free, 15_001);
  // Nothing to read is no zero, and that holds at once: a wrong $0.00 frightens in one second. But where nothing really lay until just now, because all of
  // it was taken out and the next dollars have only come, $0.00 was read and is only old. As with every other figure that ends after 15 seconds.
  const empty = JSON.parse(window.sessionStorage.getItem('bombadil empty') ?? '{}');
  const isFalse = ([place, shows, is]) => {
    const key = `${truth.who} ${place}`;
    if (Number(is) <= 1) empty[key] = truth.at;
    return shows !== null && Number(shows) === 0 && Number(is) > 1 && !(truth.at - empty[key] < 15_000);
  };
  const falseZeros = truth?.wallet
    ? [
        ['the wallet', walletDollars, truth.wallet.dollars],
        ['trading', equity, truth.total],
        ['everything', everything, truth.total],
      ].filter(isFalse)
    : [];
  window.sessionStorage.setItem('bombadil empty', JSON.stringify(empty));
  return {
    at: Date.now(),
    path: window.location.pathname,
    truth: heard,
    strangers,
    ownThings,
    positions: seen ?? lines ?? (sizes.length ? sizes : null),
    folded,
    orders: listed ?? (resting.length ? resting : null),
    tallies,
    equity,
    walletDollars: walletDollars ?? walletWhole,
    everything,
    canSpend,
    falseZero: hidden ? null : (falseZeros[0]?.[0] ?? null),
    free,
    // Which of the exchange's figures these two were held against: what may leave, and the account without its coins.
    leaving,
    noCoins,
    review: review ? { label: review.ariaLabel, words: text(review).slice(0, 600) } : null,
    nonsense: /(?:^|[\s($:])(?:NaN|undefined|null|Infinity)(?=$|[\s),.%])|\[object Object\]/.exec(body)?.[0] ?? null,
    // In the app's own words (stopped.ts, guard.tsx, Boxes.tsx).
    crashed: /Something (?:in the app )?went wrong|This (?:page|box) stopped|Unexpected Application Error/.exec(body)?.[0] ?? null,
    waits: waits.length,
    waitedFor,
    waiting,
    wrongFor,
    unseen,
    broken: window.__brokenStep ?? null,
    rejected: window.__rejected ?? null,
    // Where two people share the browser they leave by themselves.
    signedOut: !two && /^\/(login|register)/.test(window.location.pathname),
  };
});

/** In good weather the desk may be behind for so many seconds, and no longer. */
const within = (seconds, name) => always(() => look.current.wrongFor[name] <= seconds * 1000);
/** The trades on the desk are the trades at the exchange, and on the phone so is the size that a page says of one. */
export const positionsAreReal = always(() => Math.max(look.current.wrongFor.positions, look.current.wrongFor.sizes) <= 12_000);
/** The number beside "Positions" is how many trades are open, whichever list is in front. */
export const talliesAreReal = within(12, 'tallies');
/** The waiting orders on the desk are the ones at the exchange. */
export const ordersAreReal = within(12, 'orders');
/** A stop the desk shows stands at the exchange, and a trade shown without one has none. */
export const stopsAreReal = within(12, 'stops');
/** A trade that the exchange closed while the line was cut is gone from the page too, with its stop and its money. */
export const goneIsGone = within(12, 'gone');
/** "Available", and "You can use" on the phone, is what the exchange lets them use. On the page to withdraw it is what it lets leave. */
export const availableIsReal = within(15, 'free');
/** What the account is worth, on the desk and on the phone's Home. */
export const worthIsReal = within(15, 'worth');

/**
 * How old the wallet's figure may honestly be: it is read every 10 seconds, and for at most 10 more the old one is held while nobody can tell where a
 * transfer lies (live/money/once.ts). Then it takes one answer. What stood longer was the fault repaired in #23487: 25 and 35 seconds.
 */
const WALLET_OLD = 22;
/** The dollars in their own wallet are those on the chain. The app reads them every ten seconds. */
export const walletIsReal = within(WALLET_OLD, 'wallet');
/** "Everything you have" is what the exchange and the chain hold together, each dollar once. */
export const everythingIsReal = within(WALLET_OLD, 'everything');
/** What is on its way between two places of theirs is counted once: never in both, never in neither. It is there after ten seconds, so the limit is short. */
// Where somebody else's dollars hide them in the wallet's figure, only its own list tells, which the page reads every 15 seconds.
export const onItsWayOnce = always(() => look.current.wrongFor.way <= (look.current.unseen ? 17_000 : 8_000));
/** "You can spend" is never more than is there. */
export const spendIsThere = within(WALLET_OLD, 'spend');
/** What can't be read is never shown as nothing. */
export const unknownIsNoZero = always(() => look.current.falseZero === null);

const judged = (rule) => () => !(look.current.truth?.wrong ?? []).some((one) => one.rule === rule);
/** No order leaves without a press of its own, in any weather. */
export const sentOnlyAfterYes = always(judged('sentOnlyAfterYes'));
/** Side, market and amount of an order are those of the review a person confirmed. */
export const reviewedIsSent = always(judged('reviewedIsSent'));
/** No dollars leave without a yes of their own, and where the review said and as many. Each of them once, whatever became of the answer. */
export const movesOnlyAfterYes = always(judged('movesOnlyAfterYes'));
export const reviewedIsMoved = always(judged('reviewedIsMoved'));
export const leavesOnce = always(judged('leavesOnce'));
/** Nothing of the one who left stands there for the next: no name, no wallet, no half-written order, no drawing and no alert. */
export const nothingOfAnother = within(1.5, 'strangers');
/** No order leaves in the name of somebody who has signed out. */
export const actsAsWhoIsIn = always(judged('actsAsWhoIsIn'));
/** A trade is turned around by closing it first. The other side opens when nothing is open any more, with its stop. */
export const turnsWhenFlat = always(judged('turnsWhenFlat'));
/** Nothing that waits is cancelled, and no stop or target is set or moved, without a yes that names it. */
export const changesOnlyAfterYes = always(judged('changesOnlyAfterYes'));
/** A stop that ends with its order is told before the yes. */
export const stopNeverLeavesUnsaid = always(judged('stopNeverLeavesUnsaid'));
/** Whoever moves a stop has the new one before the old one goes. */
export const movedStopStands = always(judged('movedStopStands'));
export const exitsPointOut = always(judged('exitsPointOut'));
export const noExitWithoutTrade = within(15, 'exits');
export const sentWithStopHasStop = always(judged('sentWithStopHasStop'));

/** A step of our own that finds its button gone says so, or a renamed button would leave every night green. */
export const ourStepsWork = always(() => look.current.broken === null);
export const nothingReadsNonsense = always(() => look.current.nonsense === null);
export const nothingCrashes = always(() => look.current.crashed === null);
export const neverEmpty = within(10, 'filled');
export const noSideways = within(2, 'width');
export const staysSignedIn = always(() => !look.current.signedOut);
/** "Checking…" ends: with an answer, or by saying that there is none. */
export const waitingEnds = always(() => look.current.waiting === null);
export { noUncaughtExceptions, noUnhandledPromiseRejections } from '@antithesishq/bombadil/browser/defaults/properties';
