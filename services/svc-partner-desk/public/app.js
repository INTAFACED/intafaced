import { lastOrder } from '/last-order.js';
import { DOMAIN, addressOf, newKey, orderDigest, signMessage, signTyped } from '/signing.js';

const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => JSON.parse(localStorage.getItem(`partner-desk.${k}`) ?? 'null'),
  set: (k, v) => localStorage.setItem(`partner-desk.${k}`, JSON.stringify(v)),
  remove: (k) => localStorage.removeItem(`partner-desk.${k}`),
  /** The names of everything that begins with this, the same in every tab. */
  names: (prefix) =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith(`partner-desk.${prefix}`))
      .map((k) => k.slice('partner-desk.'.length))
      .sort(),
};

let config;
let wallet = null;
let token = null;
let busy = false;
/** What the last drawing showed. It is drawn again only when something changed, so nobody's typing is wiped. */
let drawn = '';
/** Counts drawings. One that a newer drawing has overtaken shows nothing. */
let drawings = 0;
/** Forms outlive a drawing: whatever is typed stays, also when something fails. Only a form that did its job is cleared. */
const forms = new Map();
const kept = (key, make) => {
  if (!forms.has(key)) forms.set(key, make());
  return forms.get(key);
};

// ---------- small helpers ----------

/** Builds elements. Text always goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c !== null && c !== undefined));
  return node;
}
const card = (title, ...children) => el('section', {}, el('h2', { textContent: title }), ...children);
const figures = (pairs) =>
  el(
    'dl',
    { className: 'figures' },
    pairs.map(([name, value, className = '']) =>
      el('div', {}, el('dt', { textContent: name }), el('dd', { textContent: value, className })),
    ),
  );
const table = (head, rows) =>
  el(
    'div',
    { className: 'scroll' },
    el(
      'table',
      {},
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          head.map((h) => el('th', { scope: 'col', textContent: h })),
        ),
      ),
      el(
        'tbody',
        {},
        rows.map((r) =>
          el(
            'tr',
            {},
            r.map((c) => el('td', {}, c)),
          ),
        ),
      ),
    ),
  );
const button = (textContent, run, className = '') => el('button', { type: 'button', textContent, className, onclick: () => act(run) });
const field = (label, input) => el('label', {}, label, input);
const usd = (v) => `${v} USDC`;
const time = (iso) => `${iso.slice(0, 19).replace('T', ' ')} UTC`;

function notice(text, bad = false) {
  $('notice').textContent = text;
  $('notice').className = bad ? 'bad' : '';
}

/** One action at a time, with its outcome in words. */
async function act(run) {
  if (busy) return;
  busy = true;
  const off = [...document.querySelectorAll('button')];
  for (const b of off) b.disabled = true;
  try {
    notice('Working…');
    notice((await run()) ?? '');
  } catch (error) {
    notice(error.message, true);
  } finally {
    busy = false;
    // Forms are kept between drawings, and their buttons with them.
    for (const b of off) b.disabled = false;
    drawn = '';
    await draw().catch((error) => notice(error.message, true));
  }
}

async function api(method, path, body, headers = {}) {
  const as = token;
  const res = await fetch(path, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(as ? { authorization: `Bearer ${as}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  if (res.ok) return res.headers.get('content-type').includes('json') ? res.json() : res.blob();
  const { error } = await res.json();
  // A late answer to an earlier session says nothing about the one that is open now.
  if (error.code === 'session.required' && as === token) forgetSession();
  throw Object.assign(new Error(error.message), { code: error.code, details: error.details });
}

async function venue(path, body) {
  const res = await fetch(config.venueUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  return res.json();
}

// ---------- wallets ----------

const testWallet = (name) => {
  const key = store.get(`wallet.${name}`) ?? newKey();
  store.set(`wallet.${name}`, key);
  return {
    name: `TEST wallet ${name}`,
    address: addressOf(key),
    chainId: 421614,
    message: async (m) => signMessage(key, m),
    typed: async (t) => signTyped(key, t),
  };
};

async function browserWallet() {
  if (!window.ethereum) throw new Error('No browser wallet found. Install one, or use a TEST wallet below.');
  const ask = (method, params) => window.ethereum.request({ method, params });
  const [address] = await ask('eth_requestAccounts', []);
  const network = async () => Number(await ask('eth_chainId', []));
  // A wallet only signs for the network it is on, and this page only signs for test networks.
  if (!config.testNetworks.includes(await network())) {
    await ask('wallet_switchEthereumChain', [{ chainId: '0x66eee' }]).catch(() => undefined);
    if (!config.testNetworks.includes(await network()))
      throw new Error('Your wallet is not on a test network. Switch it to Arbitrum Sepolia (421614) and try again.');
  }
  return {
    name: 'your browser wallet',
    address: address.toLowerCase(),
    chainId: await network(),
    message: (m) => ask('personal_sign', [m, address]),
    typed: (t) => ask('eth_signTypedData_v4', [address, JSON.stringify({ ...t, types: { EIP712Domain: DOMAIN, ...t.types } })]),
  };
}

async function signIn(chosen) {
  const challenge = await api('POST', '/v1/session/challenge', { address: chosen.address });
  const session = await api('POST', '/v1/session', { nonce: challenge.nonce, signature: await chosen.message(challenge.message) });
  wallet = chosen;
  token = session.token;
  return `Signed in with ${chosen.name}.`;
}
function forgetSession() {
  wallet = null;
  token = null;
  forms.clear();
}
async function signOut() {
  // The session ends at the server. If that cannot be reached, it is still forgotten here, and the page says so.
  try {
    await api('POST', '/v1/session/end', {});
    return 'Signed out.';
  } catch {
    return 'Signed out in this browser. The server could not be told; the session there ends by itself within 12 hours.';
  } finally {
    forgetSession();
  }
}

// ---------- drawing ----------

function signInCard() {
  return card(
    'Sign in',
    el('p', { textContent: 'Signing in moves no money and approves no fee.' }),
    el(
      'div',
      { className: 'row' },
      button('Use my browser wallet', async () => signIn(await browserWallet()), 'main'),
      button('Use TEST wallet 1 (leader)', () => signIn(testWallet(1))),
      button('Use TEST wallet 2 (member)', () => signIn(testWallet(2))),
    ),
    el('p', { className: 'soft', textContent: 'TEST wallets are made in this browser and stay in it. Never send real money to them.' }),
  );
}

const termsList = (terms) =>
  el(
    'ul',
    {},
    terms.words.map((w) => el('li', { textContent: w })),
  );
/** Who is paid, by full address: a swapped address must be visible. */
const payees = (terms) =>
  el(
    'ul',
    { className: 'payees' },
    terms.recipients.map((r) => el('li', { textContent: `${r.address}: ${r.sharePercent} of the app fee` })),
  );
function termsFigures(terms) {
  const leader = terms.recipients.map((r) => `$${r.perThousandDollars}`).join(' + ');
  return figures([
    ['App fee (TEST value)', `${terms.feePercent} ($${terms.feePerThousandDollars} per $1,000)`],
    ['The most you approve', `${terms.maximumFeePercent} ($${terms.maximumPerThousandDollars} per $1,000)`],
    ['The leader gets', `${leader} per $1,000`],
    ['INTAFACED keeps', `$${terms.intafacedPerThousandDollars} per $1,000`],
  ]);
}

function inviteCard(invite, code) {
  return card(
    `Invitation to "${invite.name}"`,
    termsFigures(invite.terms),
    el('p', { textContent: 'Paid from the app fee:' }),
    payees(invite.terms),
    termsList(invite.terms),
    token
      ? button(
          'Join and sign the fee approval',
          async () => {
            const { approval } = await api('POST', `/v1/desks/${invite.deskId}/members`, {
              inviteCode: code,
              splitVersion: invite.splitVersion,
              walletChainId: wallet.chainId,
            });
            // Joined. What is left to sign now shows under the desk, so a refused signature is not a dead end.
            location.hash = '';
            return signApproval(approval);
          },
          'main',
        )
      : el('p', { textContent: 'Sign in below to join.' }),
  );
}

async function signApproval(approval) {
  store.set(`nonce.${wallet.address}`, Math.max(store.get(`nonce.${wallet.address}`) ?? 0, Number(approval.typedData.message.nonce)));
  const signature = await wallet.typed(approval.typedData);
  const result = await api('POST', `/v1/desks/${approval.deskId}/members/me/approval`, {
    approvalId: approval.approvalId,
    signature,
    attempt: approval.attempt ?? 0,
  });
  const held = `Hyperliquid now holds a maximum app fee of ${result.heldMaximumFeePercent} for you.`;
  // What it holds was not read just now: then the service says so, and nothing else is claimed.
  if (result.state === 'confirmed') return result.detail ? `Done. ${result.detail}` : `Done. ${held}`;
  throw new Error(`Not done (${result.state}). ${result.detail}`);
}

/** "12.5" percent is 12500 thousandths. Worked out on the text, so nothing is rounded. */
function shareOf(percent) {
  const m = /^(\d{1,3})(?:\.(\d{1,3}))?$/.exec(percent.trim());
  if (!m) throw new Error(`"${percent}" is not a percentage with at most 3 decimals.`);
  return Number(m[1]) * 1000 + Number(m[2] ?? 0) * 10 ** (3 - (m[2] ?? '').length);
}

/** `start` holds the lines to begin with: for a desk that exists, everybody it pays now. */
function splitForm(key, label, withName, start, part, send) {
  return kept(key, () => makeSplitForm(key, label, withName, start, part, send));
}
function makeSplitForm(key, label, withName, start, part, send) {
  const name = el('input', { placeholder: 'Night desk', maxLength: 60 });
  const rows = el('div', {});
  const add = (address = '', percent = '') =>
    rows.append(
      el(
        'div',
        { className: 'row' },
        field('Payout address', el('input', { className: 'wide address', value: address, spellcheck: false })),
        field('Part of the app fee, %', el('input', { className: 'percent', value: percent, inputMode: 'decimal', size: 8 })),
      ),
    );
  for (const line of start) add(...line);
  const more = el('button', { type: 'button', textContent: 'Add an address', onclick: () => rows.children.length < 5 && add() });
  return el(
    'div',
    {},
    withName ? field('Name of the desk', name) : null,
    rows,
    el('p', {
      textContent:
        'Best is a payout address that you use for nothing else. Then only INTAFACED pays it, and "Matched" proves every single trade. Send a small amount to it at Hyperliquid first: only an address that exists there can be paid.',
    }),
    el('p', {
      className: 'soft',
      textContent: `Up to 5 addresses. Together at most ${part?.sharePercent ?? '?'} of the app fee (TEST value).`,
    }),
    el(
      'div',
      { className: 'row' },
      more,
      el('button', {
        type: 'button',
        textContent: 'Use my wallet',
        onclick: () => {
          const boxes = [...rows.querySelectorAll('.address')];
          if (boxes.some((box) => box.value.trim().toLowerCase() === wallet.address.toLowerCase())) return;
          const empty = boxes.find((box) => box.value.trim() === '');
          if (empty) empty.value = wallet.address;
          else if (rows.children.length < 5) add(wallet.address);
        },
      }),
      button(
        label,
        async () => {
          const recipients = [...rows.children]
            .map((r) => [r.querySelector('.address').value.trim(), r.querySelector('.percent').value])
            .filter(([address]) => address !== '')
            .map(([address, percent]) => ({ address, share: shareOf(percent) }));
          const done = await send(name.value.trim(), recipients);
          forms.delete(key);
          return done;
        },
        'main',
      ),
    ),
  );
}

const RESULT = { matched: 'good', adds_up: '', mismatch: 'bad', not_checkable: 'bad', fee_missing: 'bad', pending: '' };
const RESULT_WORDS = {
  matched: 'Matched',
  adds_up: 'Adds up so far',
  mismatch: 'Does not add up',
  not_checkable: 'Not checkable',
  fee_missing: 'An order without the agreed fee',
  pending: 'Not certain yet',
};

/** The answer for one address in words, and what to do after a difference. */
const answerFor = ({ address, result, words, next }) =>
  el(
    'div',
    {},
    el(
      'p',
      {},
      el('strong', { className: RESULT[result], textContent: `${address.slice(0, 6)}…${address.slice(-4)}: ${RESULT_WORDS[result]}. ` }),
      words,
    ),
    next === null ? null : el('p', {}, el('strong', { textContent: 'What to do: ' }), next),
  );

/** How much this leader may give out, until when, and what comes next. */
function partOf(part) {
  if (!part) return [];
  const until = part.until ? ` until ${time(part.until)}, then ${part.afterwardsPercent}` : '';
  return [
    el('p', { textContent: `Your part: up to ${part.sharePercent} of the app fee${until} (TEST values).` }),
    part.notice ? el('p', {}, el('strong', { textContent: part.notice })) : null,
  ];
}

const openDetails = new Set();

/** Which statement each leader's desk shows: the last whole day, or one day or month they picked, and which version of it. */
const chosen = new Map();
const chosenFor = (deskId) => chosen.get(deskId) ?? { kind: 'last', version: null };
function queryOf(deskId) {
  const { kind, from, version } = chosenFor(deskId);
  if (kind === 'last') return '';
  const next = new Date(`${from}T00:00:00Z`);
  if (kind === 'day') next.setUTCDate(next.getUTCDate() + 1);
  else next.setUTCMonth(next.getUTCMonth() + 1);
  return `?from=${from}&to=${next.toISOString().slice(0, 10)}${version === null ? '' : `&version=${version}`}`;
}
function choose(deskId, what) {
  chosen.set(deskId, what);
  drawn = null;
}

function periodForm(desk) {
  const now = chosenFor(desk.id);
  const day = el('input', { type: 'date', value: now.kind === 'day' ? now.from : '' });
  const month = el('input', { type: 'month', value: now.kind === 'month' ? now.from.slice(0, 7) : '' });
  return el(
    'div',
    { className: 'row' },
    button('Yesterday', async () => void choose(desk.id, { kind: 'last', version: null }), now.kind === 'last' ? 'main' : ''),
    field('One day (UTC)', day),
    button('Show the day', async () => {
      if (!day.value) throw new Error('Pick a day first.');
      choose(desk.id, { kind: 'day', from: day.value, version: null });
    }),
    field('One month', month),
    button('Show the month', async () => {
      if (!/^\d{4}-\d\d$/.test(month.value)) throw new Error('Pick a month first, like 2026-12.');
      choose(desk.id, { kind: 'month', from: `${month.value}-01`, version: null });
    }),
  );
}

/** What is shown, whether it is closed, and its other versions. */
function periodLine(desk, statement) {
  const now = chosenFor(desk.id);
  const from = now.from ?? statement.from?.slice(0, 10);
  const what = now.kind === 'month' ? `The month ${from.slice(0, 7)} (UTC)` : from ? `The day ${from} (UTC)` : 'Yesterday (UTC)';
  if (statement.error) return el('p', { textContent: what });
  if (statement.state === 'open') return el('p', { textContent: `${what}. Not closed yet.` });
  const kind = now.kind === 'month' ? 'month' : 'day';
  return el(
    'div',
    { className: 'row' },
    el('span', { textContent: `${what}. Closed, version ${statement.version} of ${statement.versions.length}.` }),
    ...(statement.versions.length < 2
      ? []
      : statement.versions.map((v) =>
          button(
            `Version ${v.version}: ${RESULT_WORDS[v.result]}`,
            async () => void choose(desk.id, { kind, from, version: v.version }),
            v.version === statement.version ? 'main' : '',
          ),
        )),
  );
}

/** The statement itself, or why it cannot be shown. */
function statementParts(desk, statement) {
  if (statement.error) return [el('p', { className: 'bad', textContent: statement.error })];
  if (statement.state === 'open') return [el('p', { textContent: statement.words })];
  return [
    el('p', {}, el('strong', { className: RESULT[statement.result], textContent: `${RESULT_WORDS[statement.result]}. ` }), statement.words),
    table(
      ['Payout address', 'Trades add up to', 'Hyperliquid credited', 'Difference', 'Result'],
      statement.recipients.map(({ address, earned, credited, difference, result }) => [
        el('code', { textContent: address }),
        usd(earned),
        credited === null ? 'could not be read' : usd(credited),
        difference === null ? '' : usd(difference),
        el('span', { className: RESULT[result], textContent: RESULT_WORDS[result] }),
      ]),
    ),
    ...statement.recipients.map(answerFor),
    el(
      'div',
      { className: 'row' },
      button('Download the statement (CSV)', async () => {
        const query = queryOf(desk.id);
        const blob = await api('GET', `/v1/desks/${desk.id}/statement${query}${query === '' ? '?' : '&'}format=csv`);
        const name = statement.from.slice(0, chosenFor(desk.id).kind === 'month' ? 7 : 10);
        const a = el('a', { href: URL.createObjectURL(blob), download: `partner-desk-statement-${name}.csv` });
        a.click();
        URL.revokeObjectURL(a.href);
        return 'The statement is in your downloads.';
      }),
    ),
  ];
}

function deskCard(desk, statement) {
  const link = `${location.origin}/#invite=${desk.inviteCode}`;
  const { today, month, total } = desk.earned;
  return card(
    `Your desk: ${desk.name}`,
    figures([
      ['Earned today', today.about === null ? 'not yet' : `about ${usd(today.about)}`],
      ['Earned this month, closed days', usd(month)],
      ['Earned in total, closed days', usd(total)],
    ]),
    el('p', { className: 'soft', textContent: `Today: ${today.words}` }),
    ...partOf(desk.leaderPart),
    el('h3', { textContent: 'Checked against Hyperliquid' }),
    periodForm(desk),
    periodLine(desk, statement),
    ...statementParts(desk, statement),
    el('h3', { textContent: 'Invite link' }),
    el('p', {}, el('code', { textContent: link })),
    button('Copy the link', async () => {
      await navigator.clipboard.writeText(link);
      return 'Copied.';
    }),
    el('h3', { textContent: 'Members' }),
    desk.members.length === 0
      ? el('p', { textContent: 'Nobody has joined yet. This list is renewed every full hour.' })
      : table(
          ['Member', 'Joined', 'Fee signed', 'Trades', 'Brought you since joining'],
          desk.members.map((m) => [
            String(m.member),
            m.here ? 'yes' : 'has left',
            m.feeSigned ? 'yes' : m.here ? 'not yet' : '',
            m.trades ? 'yes' : 'not yet',
            m.broughtAbout === '0' ? 'nothing yet' : `about ${usd(m.broughtAbout)}`,
          ]),
        ),
    el('h3', { textContent: 'How to claim' }),
    el('p', { textContent: desk.howToClaim }),
    el(
      'details',
      { open: openDetails.has(desk.id), ontoggle: (e) => openDetails[e.target.open ? 'add' : 'delete'](desk.id) },
      el('summary', { textContent: `Who gets paid (split ${desk.split.version})` }),
      payees(desk.terms),
      el('p', {
        textContent: 'Every member has to accept a new split before their next order. Orders already made keep the old one.',
      }),
      splitForm(
        `split.${desk.id}.${desk.split.version}`,
        'Save a new split',
        false,
        desk.terms.recipients.map((r) => [r.address, String(r.share / 1000)]),
        desk.leaderPart,
        async (_name, recipients) => {
          await api('POST', `/v1/desks/${desk.id}/splits`, { recipients });
          return 'Saved. Your members see the new terms and have to accept them before their next order.';
        },
      ),
    ),
  );
}

// ---------- trading ----------

const agentKey = () => store.get(`agent.${wallet.address}`);

async function makeTradingKey() {
  const key = newKey();
  const { time: venueNow } = await venue('/info', { type: 'exchangeStatus' });
  // One past everything this account signed lately: the service numbers the fee approvals by the same clock.
  const nonce = Math.max(venueNow + 1, (store.get(`nonce.${wallet.address}`) ?? 0) + 1);
  store.set(`nonce.${wallet.address}`, nonce);
  const fields = { hyperliquidChain: 'Testnet', agentAddress: addressOf(key), agentName: 'partner desk' };
  const typed = {
    domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: wallet.chainId, verifyingContract: `0x${'0'.repeat(40)}` },
    types: {
      'HyperliquidTransaction:ApproveAgent': [
        { name: 'hyperliquidChain', type: 'string' },
        { name: 'agentAddress', type: 'address' },
        { name: 'agentName', type: 'string' },
        { name: 'nonce', type: 'uint64' },
      ],
    },
    primaryType: 'HyperliquidTransaction:ApproveAgent',
    message: { ...fields, nonce: String(nonce) },
  };
  const signature = await wallet.typed(typed);
  const answer = await venue('/exchange', {
    action: { type: 'approveAgent', signatureChainId: `0x${wallet.chainId.toString(16)}`, ...fields, nonce },
    nonce,
    // Some wallets end a signature with 0 or 1 where Hyperliquid wants 27 or 28.
    signature: { r: signature.slice(0, 66), s: `0x${signature.slice(66, 130)}`, v: (parseInt(signature.slice(130), 16) % 27) + 27 },
    vaultAddress: null,
    expiresAfter: null,
  });
  if (answer.status !== 'ok') throw new Error(`Hyperliquid did not take it: ${answer.response}`);
  store.set(`agent.${wallet.address}`, key);
  return 'The trading key is ready. It can trade for you and cannot withdraw.';
}

/** What is about to be signed must be what the member sees: the same version, the same fee, the same people, the same bytes. */
function checkWhatIsSigned(prepared, desk) {
  const { builder } = JSON.parse(prepared.actionJson);
  const shown = desk.terms.recipients.map((r) => `${r.address} ${r.share}`).join();
  const inOrder = builder.s.map((r) => `${r.b} ${r.s}`).join();
  if (prepared.order.splitVersion !== desk.splitVersion || inOrder !== shown || `${builder.f / 1000}%` !== desk.terms.feePercent)
    throw new Error('This order pays other people, or another fee, than this page shows. It was not signed. Reload the page.');
  if (orderDigest(prepared) !== prepared.typedData.message.connectionId)
    throw new Error('The order to sign is not the order that was shown. It was not signed.');
}

/** Every order has an entry of its own, so no tab can overwrite what another one still has to find out. */
const pendingSlot = (key = '') => `pending.${wallet.address}.${key}`;
/** An earlier version of this page kept one entry for all. */
const oldSlot = () => `pending.${wallet.address}`;
let deskShown = null;
/** So trying again can never make a second order: see last-order.js. */
const last = lastOrder({
  entries: {
    all: () => {
      const old = store.get(oldSlot());
      return [
        ...(old && old.unclear !== false ? [old] : []),
        ...store
          .names(pendingSlot())
          .map((name) => store.get(name))
          .filter((entry) => entry !== null),
      ];
    },
    set: (key, entry) => store.set(pendingSlot(key), entry),
    remove: (key) => {
      store.remove(pendingSlot(key));
      if (store.get(oldSlot())?.key === key) store.remove(oldSlot());
    },
  },
  // Two tabs are one member. Where the browser cannot do that, each tab still sees the entries of the other.
  alone: (run) =>
    navigator.locks
      ? navigator.locks.request(`partner-desk.order.${wallet.address}`, { ifAvailable: true }, (lock) => {
          if (lock === null)
            throw new Error('Another tab is placing an order just now. Wait until it is done, then look at your orders below.');
          return run();
        })
      : run(),
  api,
  newKey: () => crypto.randomUUID(),
  sign: (prepared) => {
    checkWhatIsSigned(prepared, deskShown);
    return signTyped(agentKey(), prepared.typedData);
  },
});
const sayHowItStands = (order) =>
  order === null
    ? 'It is clear now. Look at your orders below.'
    : `Order ${STATE_WORDS[order.state]}${order.venueSays ? `: ${order.venueSays}` : '.'} ${order.notice ?? ''}`;

/** Instead of the form for a new order. */
function unclearOrder(pending, orders) {
  const known = last.see(orders);
  const { side, size, coin } = pending.order;
  // Only the service says when a member may decide without knowing, and why. So nobody is locked out for good.
  const contradiction = known?.contradiction ?? null;
  return el(
    'div',
    {},
    el('p', {
      textContent:
        known && known.state !== 'prepared'
          ? `Your last order (${side} ${size} ${coin}): ${STATE_WORDS[known.state]}. ${contradiction === null ? (known.notice ?? '') : ''}`
          : `We have no answer yet about your last order (${side} ${size} ${coin}).`,
    }),
    el(
      'div',
      { className: 'row' },
      button('Ask about that order', async () => sayHowItStands(await last.ask()), 'main'),
      contradiction !== null
        ? button('Place a different order', async () => {
            last.letGo(pending.key);
            return 'If Hyperliquid has the first order, it shows in your orders below as soon as it is certain.';
          })
        : null,
    ),
    contradiction === null ? null : el('p', { className: 'bad', textContent: contradiction }),
    el('p', {
      className: 'soft',
      textContent: 'Asking is about the same order. It can never become a second one. A new order can be placed as soon as it is clear.',
    }),
  );
}

const STATE_WORDS = {
  prepared: 'made, but not signed',
  signed: 'signed, on its way',
  sent: 'sent; waiting to hear from Hyperliquid',
  unconfirmed: 'we do not know yet; please do not place it again',
  open: 'waiting in the order book',
  filled: 'filled',
  canceled: 'ended before it was filled completely',
  rejected: 'refused by Hyperliquid',
  not_placed: 'not placed',
};

function orderForm(mids) {
  const form = kept('order', () => makeOrderForm());
  form.show(mids);
  return form.node;
}
function makeOrderForm() {
  let mids = {};
  const input = (value, size = 10) => el('input', { value, size, inputMode: 'decimal', required: true });
  const coin = el(
    'select',
    {},
    ['BTC', 'ETH', 'SOL'].map((c) => el('option', { textContent: c })),
  );
  const side = el('select', {}, el('option', { value: 'buy', textContent: 'Buy' }), el('option', { value: 'sell', textContent: 'Sell' }));
  const size = input('0.02');
  const price = input('');
  const tif = el(
    'select',
    {},
    el('option', { value: 'Ioc', textContent: 'Now or not at all' }),
    el('option', { value: 'Gtc', textContent: 'Wait in the book' }),
  );
  const hint = el('p', { className: 'soft' });
  const suggest = () => {
    if (!mids[coin.value]) return;
    // Only a suggestion in the box. What is sent is the text the member leaves there.
    price.value = String(Number((Number(mids[coin.value]) * (side.value === 'buy' ? 1.01 : 0.99)).toPrecision(4)));
    hint.textContent = `${coin.value} is at about $${mids[coin.value]}. The suggested limit is 1% past that, so the order fills at once.`;
  };
  coin.onchange = side.onchange = suggest;
  const order = () => ({
    coin: coin.value,
    side: side.value,
    size: size.value.trim(),
    limitPrice: price.value.trim(),
    tif: tif.value,
    reduceOnly: false,
  });
  const node = el(
    'div',
    {},
    el(
      'div',
      { className: 'row' },
      field('Market', coin),
      field('Side', side),
      field('Size', size),
      field('Limit price, $', price),
      field('How long', tif),
      button('Place the order', async () => sayHowItStands(await last.place(order())), 'main'),
    ),
    hint,
  );
  const show = (newMids) => {
    mids = newMids;
    if (price.value === '') suggest();
  };
  return { node, show };
}

function ordersTable(orders) {
  if (orders.length === 0) return el('p', { textContent: 'No orders yet.' });
  const part = (p) => el('div', {}, `${p.role === 'intafaced' ? 'INTAFACED' : 'Leader'} ${p.address.slice(0, 8)}…: ${p.amount}`);
  return table(
    ['Order', 'State', 'Hyperliquid fee', 'App fee', 'Who got the app fee'],
    orders.map((o) => [
      `${o.side} ${o.size} ${o.coin} at $${o.limitPrice}`,
      STATE_WORDS[o.state] +
        (o.venueSays ? `: ${o.venueSays}` : '') +
        (o.fills.length > 0 ? ` (${o.filledSize})` : '') +
        (o.notice ? `. ${o.notice}` : ''),
      usd(o.venueFee),
      usd(o.appFee) + (o.feeAsAgreed === false ? ' (not the agreed fee)' : ''),
      o.paid.length === 0 ? 'nobody yet' : el('div', {}, o.paid.map(part)),
    ]),
  );
}

const acceptTerms = (deskId, splitVersion) =>
  api('POST', `/v1/desks/${deskId}/members/me/split`, { splitVersion, walletChainId: wallet.chainId });

function memberCard(me, mids) {
  const approval = me.approvalStillToSign;
  const desk = me.memberOf;
  const newer = me.termsToAccept;
  deskShown = desk;
  let next;
  if (newer)
    next = el(
      'div',
      {},
      el('p', {
        textContent: `Your leader changed who gets paid. You accepted version ${desk.splitVersion}, shown above. This is version ${newer.version}:`,
      }),
      termsFigures(newer.terms),
      payees(newer.terms),
      termsList(newer.terms),
      el('p', { textContent: 'No order goes out until you accept. If you do not agree, leave the desk below.' }),
      button(
        'Accept the new terms',
        async () => {
          const { approval: toSign } = await acceptTerms(desk.deskId, newer.version);
          return toSign ? signApproval(toSign) : 'Accepted. There is nothing to sign: your maximum fee stays the same.';
        },
        'main',
      ),
    );
  else if (approval || me.approvalNeeded)
    next = el(
      'div',
      {},
      el('p', {
        textContent: `Still to do: sign the approval of at most ${desk.terms.maximumFeePercent}. Hyperliquid holds another maximum for you, or none.`,
      }),
      button(
        'Sign the fee approval',
        async () => {
          // Always a fresh one: an approval that Hyperliquid has seen once can never be used again.
          const { approval: toSign } = await acceptTerms(desk.deskId, desk.splitVersion);
          return toSign ? signApproval(toSign) : 'Hyperliquid already holds your approval.';
        },
        'main',
      ),
    );
  else if (!agentKey())
    next = el(
      'div',
      {},
      el('p', {
        textContent: 'Still to do: make a trading key. Your main wallet approves it once; it can trade for you but cannot withdraw.',
      }),
      button('Make a trading key', makeTradingKey, 'main'),
    );
  else if (last.unclear() && (last.see(me.orders), last.unclear())) next = unclearOrder(last.unclear(), me.orders);
  else next = orderForm(mids);
  return card(
    `Trading in "${desk.name}"`,
    termsFigures(desk.terms),
    payees(desk.terms),
    me.approvalHeld === null
      ? el('p', {
          className: 'soft',
          textContent: 'What you approved at Hyperliquid is not known just now. It is read again before your next order.',
        })
      : el('p', {
          className: 'soft',
          textContent: `Your approval at Hyperliquid was at most ${me.approvalHeld.maximumFeePercent} when we last read it, at ${time(me.approvalHeld.readAt)}. We read it every few minutes. You never pay more than the fee in the order you sign.`,
        }),
    el('h3', { textContent: 'Place an order' }),
    next,
    el('p', {
      className: 'soft',
      textContent:
        'After an outage of Hyperliquid, lost orders are looked for first, one account after the other. Each further account adds about two minutes. In our test with five accounts waiting, 16 of 101 new orders were refused meanwhile. If that happens to yours, the page says so, and you can try again a little later.',
    }),
    el('h3', { textContent: 'Your orders' }),
    ordersTable(me.orders),
    el('h3', { textContent: 'Leave' }),
    el('p', { textContent: 'You leave at once. Then sign a zero-fee approval, which ends the fee at Hyperliquid too.' }),
    button('Leave this desk', async () => {
      const { approval: zero } = await api('POST', `/v1/desks/${desk.deskId}/members/me/leave`, { walletChainId: wallet.chainId });
      return signApproval(zero);
    }),
  );
}

async function draw() {
  const turn = ++drawings;
  $('who').textContent = wallet ? `${wallet.name}: ${wallet.address}` : '';
  const code = new URLSearchParams(location.hash.slice(1)).get('invite');
  const invite = code ? await api('GET', `/v1/invites/${encodeURIComponent(code)}`).catch(() => null) : null;
  const me = token ? await api('GET', '/v1/me') : null;
  // Whatever cannot be read is named, and everything else still works: leaving and signing out do not wait for Hyperliquid.
  const failed = [];
  const orNull = (what, reading) =>
    reading.catch((error) => {
      failed.push(`${what}: ${error.message}`);
      return null;
    });
  const desks = (
    me
      ? await Promise.all(
          me.desks.map((d) =>
            orNull(
              `Your desk ${d.name}`,
              Promise.all([
                api('GET', `/v1/desks/${d.id}`),
                // A day before the desk began has no statement. Then the desk is shown all the same, with the reason.
                api('GET', `/v1/desks/${d.id}/statement${queryOf(d.id)}`).catch((error) => {
                  if (error.code?.startsWith('statement.')) return { error: error.message };
                  throw error;
                }),
              ]),
            ),
          ),
        )
      : []
  ).filter((d) => d !== null);
  const mids = (me?.memberOf ? await orNull('Prices from Hyperliquid', venue('/info', { type: 'allMids' })) : null) ?? {};
  const shown = JSON.stringify([
    wallet && last.unclear(),
    code,
    invite,
    me,
    desks.map(([d, s]) => [d, chosenFor(d.id), s]),
    agentStored(),
    wallet?.address,
    failed,
  ]);
  if (busy || turn !== drawings || shown === drawn) return;
  drawn = shown;

  const parts = [];
  if (code && !invite) parts.push(card('Invitation', el('p', { textContent: 'This invite link is not valid.' })));
  if (invite && me?.memberOf?.deskId !== invite.deskId) parts.push(inviteCard(invite, code));
  if (failed.length > 0)
    parts.push(
      card(
        'Cannot be read just now',
        ...failed.map((f) => el('p', { className: 'bad', textContent: f })),
        el('p', { textContent: 'It is tried again by itself.' }),
      ),
    );
  if (!me) parts.push(signInCard());
  else {
    if (config.fake)
      parts.push(
        card(
          'Practice money',
          el('p', { textContent: 'The venue is a FAKE on this machine. An address must exist there before it can be paid or trade.' }),
          button('Give this wallet 5,000 practice USDC', async () => {
            await venue('/_fake/user', { address: wallet.address, value: '5000' });
            return 'Done. This wallet now exists at the fake venue.';
          }),
        ),
      );
    for (const [desk, statement] of desks) parts.push(deskCard(desk, statement));
    if (me.memberOf) parts.push(memberCard(me, mids));
    else if (me.approvalStillToSign)
      parts.push(
        card(
          'One thing left to sign',
          el('p', { textContent: 'You left the desk. This zero-fee approval ends the fee at Hyperliquid too.' }),
          button(
            'Sign the zero-fee approval',
            async () => {
              // Always a fresh one, like every approval.
              const { approval: zero } = await api('POST', `/v1/desks/${me.approvalStillToSign.deskId}/members/me/leave`, {
                walletChainId: wallet.chainId,
              });
              return signApproval(zero);
            },
            'main',
          ),
        ),
      );
    if (!me.memberOf && me.orders.length > 0) parts.push(card('Your orders', ordersTable(me.orders)));
    if (!me.memberOf && !invite)
      parts.push(
        card(
          desks.length > 0 ? 'Another desk' : 'Lead a desk',
          ...(desks.length > 0 ? [] : partOf(me.leaderPart)),
          splitForm(
            `create.${me.leaderPart?.share}`,
            'Create the desk',
            true,
            [['', me.leaderPart ? String(me.leaderPart.share / 1000) : '']],
            me.leaderPart,
            async (name, recipients) => {
              await api('POST', '/v1/desks', { name, recipients });
              return 'Your desk is ready. Send the invite link to your group.';
            },
          ),
        ),
      );
    parts.push(el('p', {}, button('Sign out', signOut)));
  }
  $('main').replaceChildren(...parts);
}
const agentStored = () => (wallet ? [Boolean(agentKey()), store.get(`pending.${wallet.address}`)] : null);

config = await api('GET', '/v1/config');
$('network').textContent = config.fake ? 'TEST: fake venue, practice money' : `TEST: ${config.network}`;
window.addEventListener('hashchange', () => void draw());
await draw();
setInterval(() => {
  const typing = document.activeElement?.matches('input, select');
  const reading = String(getSelection()) !== '';
  if (!busy && !document.hidden && !typing && !reading) void draw().catch(() => undefined);
}, 10_000);
