/**
 * What people call the parts of the app elsewhere: "metamask", "referral link", "freeze card", "forgot password". It only counts for words nothing else
 * answers, so a name here never stands above a trade, a market or an answer. The first of its places that is there now leads.
 */
const NAMED: readonly (readonly [words: RegExp, ids: readonly string[]])[] = [
  // ---- the account
  [
    /\b(?:forg[eo]t(?:ten)? (?:my )?password|reset (?:my )?password|locked out|lost (?:my )?(?:phone|device|passkey|2fa|password|keys?|wallet)|can.?t (?:log|sign) in)\b/,
    ['do:recovery', 'do:password', 'do:letters', 'place:account'],
  ],
  [/\b(?:2fa|two[- ]?factor(?: auth\w*)?|authenticator(?: app)?)\b/, ['do:passkey', 'place:account']],
  [
    /\b(?:request (?:money|payment|a payment)|get paid|charge (?:someone|somebody|a customer))\b/,
    ['place:my-get-paid', 'place:people', 'place:money'],
  ],
  [/\b(?:savings? rates?|savings)\b/, ['place:my-savings', 'place:money']],
  [
    /\b(?:sign ?up|create (?:an? )?account|new account|register|log ?in|open (?:an? )?account|allow trading|first trade)\b/,
    ['do:in', 'place:account', 'place:trading'],
  ],
  [/\b(?:sub ?-?accounts?|separate account|second account|accounts)\b/, ['do:move', 'place:trading', 'place:account']],
  [
    /\b(?:metamask|rabby|ledger|trezor|wallet ?connect|seed(?: phrase)?|private key|mnemonic|hardware wallet|self custody)\b/,
    ['do:wallet', 'place:wallet', 'do:link', 'place:money'],
  ],
  [/\b(?:sessions?|signed in devices|log ?out everywhere|unknown (?:sign|log) ?in)\b/, ['do:others', 'place:account']],
  [
    /\b(?:kyc|identity|verify (?:me|my|identity|account)|selfie|id card|verification|limits? of my account)\b/,
    ['do:prove', 'place:account'],
  ],
  [
    /\b(?:referrals?|refer(?: a)?(?: friend)?|affiliate|invites?|invite (?:a )?friends?|partner link)\b/,
    ['place:next-door-desks', 'place:my'],
  ],
  [
    /\b(?:help ?(?:centre|center|desk)|live chat|customer (?:service|support)|contact|write to us|complain(?:t)?|bug report|report a bug|feedback)\b/,
    ['do:letters', 'do:write'],
  ],
  [/\b(?:outages?|server status|is it down|status page|maintenance|down\?)/, ['place:status']],
  [
    /\b(?:inbox|telegram|push(?: notice| notification)?s?|fill notices?|email (?:me|alerts?)|mobile alerts?)\b/,
    ['do:telling', 'do:read', 'place:account'],
  ],
  [/\b(?:api(?: ?keys?)?|developers?|webhooks?|connect (?:my |an )?ai|chat ?gpt|mcp)\b/, ['place:my-ai', 'place:account']],
  [/\b(?:currency|language|time ?zone|preferences)\b/, ['place:settings', 'place:account']],
  // ---- money
  [
    /\b(?:debit card|virtual card|(?:freeze|block|activate|order|replace|lost) (?:my |a |the )?card|apple pay|google pay|visa|mastercard|spending limit)\b/,
    ['place:my-card', 'place:money'],
  ],
  [/\b(?:gift ?cards?|(?:shop )?vouchers?|shop pass(?:es)?|store credit)\b/, ['place:my-passes', 'place:my-card', 'place:money']],
  [
    /\b(?:invoices?|subscriptions?|checkout|payment (?:link|request)|monthly payment|membership|paid group|sell access)\b/,
    ['place:my-get-paid', 'place:people', 'place:money'],
  ],
  // "Pay yourself" is a part of Money. Pay is for paying others.
  [/\b(?:salary|allowance|payday|pay (?:myself|yourself)|weekly payout)\b/, ['place:money', 'place:my-pay']],
  // Out of what they won, or from somebody who owes it to them.
  [/^(?:please )?pay me$/, ['place:pay-myself', 'place:money', 'place:my-pay-ask', 'place:my-get-paid']],
  [/\b(?:repeat payments?|standing order|schedules?)\b/, ['place:my-pay', 'place:people', 'place:money']],
  [
    /\b(?:payroll|mass pay(?:ment|out)|pay (?:my )?(?:team|staff|people))\b/,
    ['place:my-payouts', 'place:next-door-payouts', 'place:people'],
  ],
  [
    /\b(?:split (?:a |the )?(?:bill|check)|iban|sepa|wire|bank transfer)\b/,
    ['place:my-pay', 'place:people', 'place:withdraw', 'place:money'],
  ],
  [/\b(?:shop receipt|point of sale|pos|cash register|merchant)\b/, ['place:my-till', 'place:my-get-paid', 'place:money']],
  [
    /\b(?:interest(?: on)?(?: my)?(?: dollars| cash)?|yield|staking|stake|savings? (?:plan|account)|pots?|apy|apr)\b/,
    ['place:my-savings', 'place:money'],
  ],
  [
    /\b(?:inheritance|vault|protected (?:account|money)|social recovery|safe deposit|cold storage)\b/,
    ['place:kept', 'place:my-savings', 'place:money'],
  ],
  [/\b(?:fifo|lifo|hifo|lot method|cost basis|capital gains?|irs|8949|accountant|tax loss)\b/, ['place:taxes', 'do:file', 'place:money']],
  [
    /\b(?:(?:download|export|take|get) (?:all )?(?:of )?my data|my personal data|gdpr|export all data)\b/,
    ['do:data', 'do:file', 'place:account'],
  ],
  [/\b(?:statements?|export (?:all|my) trades)\b/, ['do:file', 'place:months', 'place:activity', 'place:taxes']],
  // ---- trading
  [
    /\b(?:copy (?:a )?trad(?:er|ers|ing)|social trading|mirror (?:a )?trad(?:er|ing)|leader ?board|top traders|whales?|smart money)\b/,
    ['place:follow', 'place:my-people', 'do:borrow a public account'],
  ],
  [
    /\b(?:(?:grid|dca|trading) bots?|algo(?: trading)?|strategy (?:lab|run|tester)|pine ?script|lab)\b/,
    ['place:lab', 'place:alone', 'place:my-ai'],
  ],
  [/\b(?:past orders|order history|trade history|fills?)\b/, ['place:activity']],
  [/\b(?:demo(?: account)?|paper(?: trading)?|testnet|practice)\b/, ['do:again', 'place:replay', 'place:desk', 'place:trading']],
  [
    /\b(?:proof of trades|track record|share (?:my )?(?:pnl|card|trade)|rank|verified (?:pnl|results))\b/,
    ['place:next-door-record', 'place:activity'],
  ],
  [/\b(?:walk away|away|brb|gone for)\b/, ['place:walk', 'place:next', 'do:done']],
  [/\b(?:kill switch|panic(?: button)?|flatten)\b/, ['place:risk', 'place:desk']],
  [/\b(?:margin call|dangers?|account health|health factor|maintenance margin)\b/, ['place:risk', 'place:trading']],
  [
    /\b(?:menu|features?|feature flags|mobile app|phone app|widgets?|tips|tutorial|welcome|get(?:ting)? started)\b/,
    ['place:my', 'do:first look', 'place:home'],
  ],
  [/\b(?:tickets?|order (?:form|entry)|trade size)\b/, ['place:desk', 'place:add-panel']],
];
/** "Lost my debit card": a thing that is gone, and no question about money that was lost. */
export const lostThing = (text: string): boolean =>
  /^(?:help[,!]? )?(?:i(?:['’]ve| have)? (?:just )?)?lost (?:my |the |a )?(?:\w+ )?(?:card|phone|device|passkey|2fa|password|keys?|wallet)[.!]*$/i.test(
    text.trim(),
  );

/** "Pay myself", "pay myself 200": out of what they won. It is a payment to nobody else. */
export const PAYS_SELF = /^(?:please )?pay (?:me|(?:myself|yourself)\b.*)$/i;

/** "Pay me" alone. Its letters also begin "payment", and by that alone it opened a shop's till for whoever has none (#23593). */
export const PAYS_ME = /^(?:please )?pay me$/;
/** The till of a shop that they really opened (`live/rooms/shop/own-till.ts`). Only then is "pay me" said to a customer. */
export const OWN_TILLS: readonly string[] = ['my-own-till', 'my-own-shop'];

/** The places such words lead to, the nearest first. None: nobody calls anything here that. */
export const placesNamed = (text: string): readonly string[] => {
  const t = text.trim().toLowerCase().replace(/[’]/g, "'");
  return NAMED.find(([re]) => re.test(t))?.[1] ?? [];
};
