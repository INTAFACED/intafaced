// What can be wrong on a host, and nothing else: each with the one thing it means and the first step. Somebody gets out of bed for each
// of these, so a new one has to be worth that.
import { readFileSync, statfsSync } from 'node:fs';
import { connect } from 'node:net';

const MINUTE = 60_000;
const LOOK = 'node tooling/host/host.mjs look';
const STOP = 'node tooling/host/host.mjs stop-orders "<why>"';
const minutes = (ms) => `${Math.max(1, Math.round(ms / MINUTE))} min`;

const answers = async (url, ms = 4_000) => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } catch {
    return { ok: false, status: 0, text: '' };
  }
};
const reachable = (address) =>
  new Promise((done) => {
    const [host, port] = address.split(':');
    const line = connect({ host, port: Number(port), timeout: 4_000 });
    const end = (well) => (line.destroy(), done(well));
    line
      .once('connect', () => end(true))
      .once('timeout', () => end(false))
      .once('error', () => end(false));
  });

/**
 * Every service with a health check, asked what docker asks it (.env.d/probe-targets.json). `heard`: those that have answered on this
 * machine before. On one that comes back the others still start, and "is down" would send somebody after a service that nothing is wrong with.
 */
export async function appDown(targets, heard) {
  const asked = targets.map(async ({ targets: [address], labels: { service } }) => {
    const well = address.startsWith('http') ? (await answers(address)).ok : await reachable(address);
    if (well) heard.add(service);
    return well ? null : service;
  });
  const down = (await Promise.all(asked)).filter(Boolean);
  if (down.length === 0) return [];
  const many = down.length > 1;
  const yet = !down.some((service) => heard.has(service));
  const what = yet ? `${many ? 'do' : 'does'} not answer yet` : `${many ? 'are' : 'is'} down`;
  return [
    {
      id: 'app-down',
      title: down.length > 3 ? `The app ${yet ? 'does not answer yet' : 'is down'}` : `${down.join(', ')} ${what}`,
      cause: `No answer from ${down.join(', ')}${yet ? ' since this machine was set up: it may still be starting' : ''}. Stops that lie at the exchange go on working without us.`,
      step: `On the machine: ${LOOK}. Docker restarts what crashed; what comes back and falls again says why in docker compose logs.`,
      after: 20_000,
      parts: down,
    },
  ];
}

const NOT_AWAY = /(?:user_venue_off|not_offered|unknown_market)$/;
/** Asked of our own trading service, because its way to the exchange is the one that counts. */
export async function exchangeAway(tradeUrl, symbol) {
  const { status, text } = await answers(`${tradeUrl}/api/v1/venue/public-book?symbol=${encodeURIComponent(symbol)}`);
  const code = /"(?:code|intafacedCode)":"([a-z_.]{3,60})"/.exec(text)?.[1] ?? `status ${status}`;
  // No answer at all is svc-trade being down, which is another alarm. No exchange set, or this market not offered, is nobody's night.
  if ([200, 0, 400, 404].includes(status) || NOT_AWAY.test(code)) return [];
  return [
    {
      id: 'exchange-away',
      title: 'The exchange does not answer us',
      cause: `Nobody can trade or close through us (${code}). Stops that lie at the exchange go on working.`,
      step: "Look at the exchange's own status page. If only we are cut off: restart svc-trade, then look at this machine's network.",
      after: MINUTE,
    },
  ];
}

/** Two questions of svc-trade's own tables, by a role that can read these columns and nothing else (role.sql). */
export async function orders(sql, now) {
  const [open] = await sql`
    SELECT count(*)::int AS many, min(signed_at) AS oldest FROM trade.user_venue_actions
     WHERE signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'
       AND signed_at < now() - interval '2 minutes' AND signed_at > now() - interval '1 day'`;
  const [stops] = await sql`
    SELECT count(*)::int AS many, min(updated_at) AS oldest FROM trade.user_venue_entry_exits
     WHERE unprotected > 0 AND ((status = 'waiting' AND updated_at < now() - interval '1 minute')
        OR (status = 'failed' AND updated_at > now() - interval '15 minutes'))`;
  const found = [];
  if (open.many > 0)
    found.push({
      id: 'orders-unanswered',
      title: `${open.many} ${open.many > 1 ? 'orders' : 'order'} without an answer`,
      cause: `The exchange never said yes or no; the oldest has waited ${minutes(now - open.oldest)}. We don't send it again by ourselves.`,
      step: `${STOP}, then compare trade.user_venue_actions with the account at the exchange.`,
      after: 0,
    });
  if (stops.many > 0)
    found.push({
      id: 'stop-missing',
      title: `${stops.many} ${stops.many > 1 ? 'trades have' : 'trade has'} no stop, though one was asked for`,
      cause: `The entry filled and its stop does not lie at the exchange. The oldest: ${minutes(now - stops.oldest)}. Its person was told.`,
      step: 'trade.user_venue_entry_exits says why in "failure". If several people are hit: stop new orders, closing stays open.',
      after: 0,
    });
  return found;
}

const OURS = {
  venue_apart: 'another sum lies at the exchange than our books say',
  wallet_apart: 'another sum lies in our wallet than our books say',
  wallet_unread: 'nobody can read what our wallet holds',
  withdrawal_unexplained: 'money left our account at the exchange and our books do not say where to',
  sweep_waits: 'the transfer from the exchange to our wallet stands still',
  claim_waits: 'our fees wait at the exchange and nobody collects them',
  fees_apart: 'the exchange counts other fees than our books',
};
/**
 * Our own money, which svc-trade holds against the exchange and our wallet (builder-fee/own-money.ts). It counts once two looks half an hour apart
 * have found it, because what is on its way is over by then. Nobody's trade hangs on it, so it waits for the morning.
 */
export async function ownMoney(sql) {
  const rows = await sql`
    SELECT DISTINCT kind FROM trade.own_money_troubles WHERE looks >= 2 AND since < now() - interval '30 minutes' ORDER BY kind`;
  const kinds = rows.map(({ kind }) => kind);
  if (kinds.length === 0) return [];
  const said = kinds.map((kind) => (Object.hasOwn(OURS, kind) ? OURS[kind] : kind)).join('; ');
  return [
    {
      id: 'own-money',
      title: "Our own money doesn't add up",
      cause: `${said[0].toUpperCase()}${said.slice(1)}. No customer's money is in it.`,
      step: 'trade.own_money_troubles says how much and since when. Compare it with the account and the wallet before anything is booked.',
      after: 0,
      parts: kinds,
      once: true,
      waits: true,
    },
  ];
}

/** People who may trade and whose record doesn't open, so that nobody can hold them against today's sanctions list. Identity looks every hour. */
export async function unscreened(sql) {
  const [{ many }] = await sql`
    SELECT count(*)::int AS many FROM identity.trading_checks WHERE unreadable_since < now() - interval '5 minutes'`;
  if (many === 0) return [];
  return [
    {
      id: 'unscreened',
      title: `${many} ${many > 1 ? 'people' : 'person'} not checked against the sanctions list`,
      cause: `Their name or birth date doesn't open, so the new list couldn't be held against them. They can still trade.`,
      step: 'identity.trading_checks names them where unreadable_since is set. First see whether the key for documents in the settings is the one of before.',
      after: 0,
      parts: ['unscreened'],
      once: true,
      waits: true,
    },
  ];
}

/** The founders live in Bali. `hours` is "22-7", by their clock, or "none". */
export function isNight(hours, now) {
  const [, from, to] = /^(\d{1,2})-(\d{1,2})$/.exec(hours ?? '') ?? (hours === 'none' ? [null, 0, 0] : [null, 22, 7]);
  const hour = (new Date(now).getUTCHours() + 8) % 24;
  return Number(from) <= Number(to) ? hour >= Number(from) && hour < Number(to) : hour >= Number(from) || hour < Number(to);
}

/** The page of one alarm in the console, or null for anything that isn't one: it may come from the other machine, and a phone is sent there. */
export const pageOf = (address) => (/^https:\/\/[a-z0-9.-]+(:\d{1,5})?\/bank-ops\?alarm=\d{1,18}$/.test(address ?? '') ? address : null);

/**
 * What svc-bank writes down about paying shops in rupiah. Somebody is woken only where shops can't be paid until a person acts, and for a kind that
 * nobody here knows yet. The rest costs the same in the morning: unless three of a kind come within an hour, because then each payment adds one.
 */
const WAKES = { once: false, waits: false };
const MORNING = { once: true, waits: true };
const SHOPS = {
  silence: {
    ...WAKES,
    title: () => "Shops can't be paid: the partner doesn't answer",
    cause: () => 'New payments to shops have stopped. Those on their way wait until the partner says what became of them.',
    step: 'Call the partner. It opens again by itself once the partner answers and every open payment has its end.',
  },
  rupiah_short: {
    ...WAKES,
    title: () => 'Payments to shops are refused: too few rupiah',
    cause: () => 'The partner has too few rupiah for them. Nothing left the customers.',
    step: 'Send rupiah to the partner.',
  },
  rupiah_low: {
    ...MORNING,
    title: () => 'The rupiah for shops run low',
    cause: () => 'Shops can still be paid. When they run out, payments are refused.',
    step: 'Send rupiah to the partner.',
  },
  paid_twice: {
    ...MORNING,
    title: (many) => `${many} shop ${many > 1 ? 'payments were' : 'payment was'} made twice`,
    cause: () => 'The shop got our rupiah after its customer had paid another way. The customer has the dollars back, so the loss is ours.',
    step: 'Ask the shop to refund it at its till. If it is sorted out another way, press Settled in the console: Bank operations, Paying shops, Alarms.',
  },
  partner_unpaid: {
    ...MORNING,
    title: (many) => `The partner lacks the dollars for ${many} shop ${many > 1 ? 'payments' : 'payment'}`,
    cause: () => 'It paid the shop after the dollars had gone back to the customer.',
    step: 'Sort it out with the partner, then press Settled in the console: Bank operations, Paying shops, Alarms. It names the payment.',
  },
  refund_open: {
    ...MORNING,
    title: (many) => `${many} shop ${many > 1 ? 'refunds have' : 'refund has'} no answer from the partner`,
    cause: () => 'For more than an hour nobody knows whether the partner gave the rupiah back.',
    step: 'Look in the partner’s own statement, then say in the console whether it did: Bank operations, Paying shops, Alarms.',
  },
  dollars_late: {
    ...MORNING,
    title: (many) => `${many} ${many > 1 ? 'refunds are' : 'refund is'} more than an hour late`,
    cause: () =>
      'Customers were told that their dollars are on their way back. The partner signs nothing, or what we send does not get through.',
    step: 'Look whether the partner answers and whether svc-personal-pay can send. It goes on by itself: send nobody these dollars another way.',
  },
  guest_dollars: {
    ...MORNING,
    title: (many) => `${many} ${many > 1 ? "guests don't" : "guest doesn't"} know where their dollars are`,
    cause: () =>
      'They went straight to the partner. Either it says nothing that fits, or the day is over on which it would have sent them back.',
    step: 'Ask the partner about the payment that the console names: Bank operations, Paying shops, Alarms. It ends by itself once it is clear.',
  },
  difference: {
    ...MORNING,
    title: () => "Shop payments don't add up with the partner",
    cause: (many) => `${many} ${many > 1 ? 'differences' : 'difference'} between our book and the partner's statement.`,
    step: 'ops.shopAlarms names each one. Ask the partner about those that are still there tomorrow.',
  },
  our_part: {
    ...MORNING,
    title: () => "Our part of shop payments doesn't add up",
    cause: () => 'The ledger has another sum than the payments give.',
    step: 'ops.shopAlarms says both sums. Compare them before anything is paid out of it.',
  },
  rate_unknown: {
    ...WAKES,
    title: () => "Shops can't be paid: nobody can confirm the rupiah rate",
    cause: () => 'The source of the market rate gives no fresh one. Nothing left the customers.',
    step: 'Open the source named in BANK_SHOP_RATE_SOURCE. It opens again by itself once that answers.',
  },
  rate_apart: {
    ...WAKES,
    title: () => "Shops can't be paid: the partner's rate is too far from the market's",
    cause: () => 'The partner may hide a margin in it, or one of the two rates is old. Nothing left the customers.',
    step: 'Compare the two in ops.shopRail, then ask the partner.',
  },
  rate_dear: {
    ...WAKES,
    title: () => "Shop payments are refused: the partner's price is over our limit",
    cause: () => "Its rate agrees with the market's, and its fees take the whole price over what a customer may pay.",
    step: 'Ask the partner about its fee. ops.shopAlarms names the price.',
  },
  rate_jumped: {
    ...MORNING,
    title: () => 'The rupiah rate jumped, and shops were closed for a while',
    cause: () => 'They open by themselves once the rate has stood still for ten minutes.',
    step: 'Look at the rate before you change anything.',
  },
  other: {
    ...WAKES,
    title: () => 'Something is wrong with paying shops',
    cause: (many) => `svc-bank wrote down ${many} ${many > 1 ? 'things' : 'thing'} this alarm has no words for.`,
    step: 'ops.shopAlarms says what it is.',
  },
};
export async function shops(sql, now, console = '') {
  const rows =
    await sql`SELECT id::text AS id, kind, at_ms::float8 AS at FROM bank.shop_alarms WHERE ended_ms IS NULL ORDER BY bank.shop_alarms.id LIMIT 200`;
  return Object.entries(Object.groupBy(rows, ({ kind }) => (Object.hasOwn(SHOPS, kind) ? kind : 'other'))).map(([kind, open]) => {
    const { title, cause, step, once, waits } = SHOPS[kind];
    const page = pageOf(`${console}/bank-ops?alarm=${open.at(-1).id}`);
    const flood = open.filter(({ at }) => at > now - 60 * MINUTE).length >= 3;
    return {
      id: `shop-${kind.replace('_', '-')}`,
      title: title(open.length),
      cause: cause(open.length),
      step,
      // A partner that hiccups is back within one round of svc-bank.
      after: MINUTE,
      once: once && !flood,
      ...(once && !flood ? { parts: open.map(({ id }) => id) } : {}),
      waits: waits && !flood,
      // The newest one: that is what rang.
      ...(page ? { page } : {}),
    };
  });
}

/** The database answers, and not this question: a table or a right is missing, and everything it would tell passes as "all well". */
export const refusedByDatabase = (err) => /^(?!57P|53|08)(?=.*\d)[0-9A-Z]{5}$/.test(err?.code ?? '');
export const cannotLook = (what) =>
  what.length === 0
    ? []
    : [
        {
          id: 'cannot-look',
          title: `The alarm can't look at ${what.join(', ')}`,
          cause: 'The database refuses the question. Whatever is wrong there rings nowhere.',
          step: 'On the machine: docker compose logs watch says why. host.mjs gives the alarm its rights at every new version: tooling/alarm/role.sql.',
          // A new version starts the watch first and gives it its rights when everything stands.
          after: 10 * MINUTE,
          parts: what,
        },
      ];

/** svc-ledger proves its whole book every minute; what matters is when that last came out right. */
export async function moneyOff(ledgerUrl, now) {
  const { ok, text } = await answers(`${ledgerUrl}/metrics`);
  if (!ok) return [];
  const proved = Number(/^ledger_reconcile_last_verified_timestamp_seconds(?:\{[^}]*\})? ([\d.e+]+)$/m.exec(text)?.[1]);
  const late = now - proved * 1000;
  if (Number.isFinite(late) && late < 5 * MINUTE) return [];
  return [
    {
      id: 'money-off',
      title: "The money doesn't add up",
      cause: Number.isFinite(late)
        ? `The ledger last came out right ${minutes(late)} ago. It is proved every minute, and a mismatch freezes posting.`
        : 'The ledger has never come out right on this machine.',
      step: `${STOP}. Then docker compose logs svc-ledger: it names the account or the post. Don't unfreeze before it is found.`,
      after: 2 * MINUTE,
    },
  ];
}

export function backupOld(file, now) {
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {}
  const read = (name) => Number(new RegExp(`^intafaced_backup_${name} ([\\d.]+)$`, 'm').exec(text)?.[1]);
  const [last, looked, waiting] = ['last_success_timestamp_seconds', 'looked_timestamp_seconds', 'changes_waiting_seconds'].map(read);
  const why = !(now / 1000 - looked < 600)
    ? 'The backup has not reported for ten minutes.'
    : !(now / 1000 - last < 26 * 3600)
      ? 'No backup came out whole for more than a day.'
      : !(waiting < 300)
        ? `Changes have waited ${minutes(waiting * 1000)} to reach the other place. If this machine were lost now, they would be lost.`
        : null;
  return why
    ? [
        {
          id: 'backup-old',
          title: 'The backup is behind',
          cause: why,
          step: 'docker compose logs backup postgres. Most often the key for the storage or its space has run out.',
          after: 2 * MINUTE,
        },
      ]
    : [];
}

export function diskFull(path) {
  const { bavail, blocks } = statfsSync(path);
  const free = Number(bavail) / Number(blocks);
  return free >= 0.1
    ? []
    : [
        {
          id: 'disk-full',
          title: `The disk is ${Math.floor((1 - free) * 100)}% full`,
          cause: 'The database stops when it is full, and with it everything.',
          step: 'docker system prune, then look at what grew: docker system df -v.',
          after: MINUTE,
        },
      ];
}
