const $ = (id) => document.getElementById(id);
/** Text only, never markup: what the venue sends ends up here. */
function make(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
/** Cents for the eye, cut from the decimal string. The tables of the record come as they are, and are not counted here. */
function money(text) {
  const negative = text.startsWith('-');
  const [whole, part = ''] = text.replace('-', '').split('.');
  const cents = BigInt(whole + `${part}00`.slice(0, 2)) + (Number(part[2] ?? '0') >= 5 ? 1n : 0n);
  const shown = `$${(cents / 100n).toString().replace(/\B(?=(\d{3})+$)/g, ',')}.${(cents % 100n).toString().padStart(2, '0')}`;
  return negative && cents > 0n ? `−${shown}` : shown;
}
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
/** "25 December 2026, 06:12 (UTC)" */
const atTime = (instant) => {
  const t = new Date(instant);
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}, ${instant.slice(11, 16)} (UTC)`;
};
/** Enough of a long address to tell it from others. The whole one is there when somebody points at it. */
const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;
/** `key`: only a new record needs one. */
async function call(path, body, key) {
  const response = await fetch(
    path,
    body
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
          body: JSON.stringify(body),
        }
      : {},
  );
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error?.message ?? 'Something went wrong.');
  return answer;
}
function tableOf(rows) {
  const wrap = make('div', undefined, 'wrap');
  const body = make('table');
  for (const [label, value, note, whole] of rows) {
    const row = make('tr');
    const head = make('th', label);
    if (whole) head.title = whole;
    row.append(head, make('td', value, 'number'), make('td', note ?? ''));
    body.append(row);
  }
  wrap.append(body);
  return wrap;
}

const NAMES = {
  entries: 'Kinds of entries',
  trades: 'Trades follow on',
  money: 'The money adds up',
  results: 'Results',
  volume: 'Traded amount',
  fees: 'Fees',
  funding: 'Funding',
  transfers: 'Paid in and out',
  start: 'Start',
};
const trades = (n) => (n === 1 ? '1 trade' : `${n} trades`);
const OUTCOMES = { passed: 'agrees', failed: 'does not agree', no_evidence: 'not confirmed' };

const followed = ({ followedSince }) =>
  `We have been following this address since ${atTime(followedSince)}, so that later records of it stay complete. That ends when this record is deleted, unless another one wants it too.`;

function show(record) {
  const box = $('record');
  const r = record.result;
  const signed = r.files.length > 0;
  box.replaceChildren();
  box.hidden = false;
  // An unsigned page is a different colour from top to bottom, and says so at both ends.
  box.className = signed ? '' : 'unsigned';
  const banner = () => make('p', 'NOT SIGNED. This is an overview, and not for a bank or a tax office.', 'banner');
  if (!signed) box.append(banner());
  // Who signs, and with a test key that it proves nothing yet: word for word the first line of the files.
  if (signed) box.append(make('p', r.signedBy, r.files[0].keyId.startsWith('TEST-') ? 'banner' : 'answer good'));
  // Each table says it as well, for whoever cuts one out.
  const table = (rows) => {
    const out = tableOf(rows);
    if (!signed) out.querySelector('table').createCaption().textContent = 'NOT SIGNED';
    return out;
  };
  box.append(
    make('p', r.says, `answer ${{ complete: 'good', complete_from: 'part', not_confirmed: 'bad', no_match: 'bad' }[r.completeness]}`),
  );
  for (const paragraph of r.statement) box.append(make('p', paragraph));
  box.append(make('p', record.address, 'address'), make('p', `${r.events} rows`));
  if (record.followedSince) box.append(make('p', followed(record)));
  if (r.problem?.at) box.append(make('p', `First seen on ${atTime(r.problem.at)}${r.problem.market ? `, in ${r.problem.market}` : ''}.`));

  // Made by the service, and the same in both files.
  for (const { title, rows, note } of r.tables) {
    box.append(make('h2', title), table(rows.map((row) => [row.says, row.amount ?? '', row.more])));
    if (note !== null) box.append(make('p', note));
  }
  if (r.apps.length > 0) {
    box.append(make('h2', 'App fees, by app'));
    box.append(
      table(
        r.apps.map((app) => [
          app.name ?? (app.address === null ? 'App not confirmed' : short(app.address)),
          money(app.fees),
          trades(app.trades),
          app.address,
        ]),
      ),
    );
  }

  box.append(make('h2', 'With INTAFACED'));
  const c = r.comparison;
  if (c.state === 'refused') box.append(make('p', c.says));
  else {
    box.append(make('p', c.says, 'answer'));
    box.append(
      table([
        ['App fees you paid', money(c.paidToApps), `on ${trades(c.trades)}`],
        [
          'App fees with us',
          money(c.withUs),
          `on the same ${trades(c.trades)}: ${c.perpFeeBps} basis points on perps, ${c.spotFeeBps} on spot sales, INTAFACED's fee of ${c.feeOf}`,
        ],
        ['Left out on both sides', money(c.leftOut.appFees), `app fees on ${trades(c.leftOut.trades)}`],
      ]),
    );
  }

  box.append(make('h2', signed ? 'The file' : 'No signed file'));
  if (r.noFile) box.append(make('p', r.noFile.says));
  const links = signed ? r.files : r.overviews;
  for (const { format } of links) {
    const link = make(
      'a',
      signed ? `Download ${format.toUpperCase()}` : `Overview, not signed, ${format.toUpperCase()}`,
      signed ? 'button' : 'quiet',
    );
    link.href = `/v1/records/${record.id}/${signed ? 'file' : 'unsigned-overview'}?format=${format}`;
    box.append(link);
  }
  if (signed) box.append(make('p', `Signed with the key ${r.files[0].keyId}. A bank can check the file below on this page.`));

  box.append(make('h2', 'What was held against what'));
  const checks = make('ul');
  for (const check of r.checks) checks.append(make('li', `${NAMES[check.name]}: ${OUTCOMES[check.outcome]}. ${check.says}`));
  for (const note of r.notes) checks.append(make('li', note));
  box.append(checks);
  if (!signed) box.append(banner());
}

/** 130 is "about 2 hours and 10 minutes". */
function long(minutes) {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  const some = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
  return `about ${[hours > 0 ? some(hours, 'hour') : '', rest > 0 || hours === 0 ? some(rest, 'minute') : ''].filter(Boolean).join(' and ')}`;
}
call('/v1/pace').then(({ pointsPerMinute, small, middle, keepDays }) => {
  if (keepDays)
    $('kept').textContent =
      `We keep this until somebody deletes the record, or until nobody has opened it for ${keepDays === 1 ? 'a day' : `${keepDays} days`}. Then it is deleted by itself.`;
  $('pace').textContent =
    pointsPerMinute === null
      ? 'This service may not ask Hyperliquid anything yet, so it makes no new records.'
      : `We ask Hyperliquid slowly, to stay within its limits. A record takes ${long(small)} now for an address with a few trades, ${long(middle)} for one with some hundred, and longer for a busy one. You can close this page. Save its link first: it leads back to your record.`;
});

let asked = 0;
/** What was asked for last, and its key. A second click, or another try after a lost answer, is the same request until its record is finished. */
let last = { wish: '', key: '' };
function keyFor(body) {
  const wish = JSON.stringify(body);
  if (last.wish !== wish)
    last = { wish, key: [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('') };
  return last.key;
}
const bringIntoView = (id) =>
  $(id).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
/** The record on the screen, which can be deleted. Null: there is none. */
let shown = null;
function canDelete(id) {
  shown = id;
  $('delete').hidden = id === null;
  $('delete-sure').hidden = true;
  $('delete-ask').hidden = false;
}
const sure = (isAsked) => () => {
  $('delete-sure').hidden = !isAsked;
  $('delete-ask').hidden = isAsked;
};
$('delete-ask').addEventListener('click', sure(true));
$('delete-no').addEventListener('click', sure(false));
$('delete-yes').addEventListener('click', async () => {
  const id = shown;
  if (id === null) return;
  // Whoever waits for it to be finished waits no more.
  const mine = ++asked;
  $('delete').hidden = true;
  $('status').textContent = 'Deleting…';
  try {
    const { says } = await call(`/v1/records/${id}/delete`, {});
    if (mine !== asked) return;
    canDelete(null);
    last = { wish: '', key: '' };
    $('record').hidden = true;
    $('record').replaceChildren();
    $('address').value = '';
    // Its link leads nowhere any more.
    history.replaceState(null, '', location.pathname);
    $('status').textContent = says;
    bringIntoView('status');
  } catch (err) {
    if (mine !== asked) return;
    canDelete(id);
    $('status').textContent = err.message;
  }
});
/** Waits for a record and shows it. */
async function follow(record, mine) {
  if (mine === asked) canDelete(record.id);
  while (record.state === 'reading') {
    if (mine !== asked) return;
    const p = record.progress;
    const left = p.minutesLeft === null ? '' : ` ${long(p.minutesLeft).replace('a', 'A')} to go, longer if the answers don't fit together.`;
    const others = p.isBesideOthers ? ' Another record is being made as well, so this takes longer.' : '';
    const follows = record.followedSince ? ` ${followed(record)}` : '';
    $('status').textContent =
      `${p.step} (${p.trades} trades, ${p.funding} funding payments, ${p.transfers} transfers so far).${left}${others}${follows}`;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    record = await call(`/v1/records/${record.id}`);
  }
  if (mine !== asked) return;
  last = { wish: '', key: '' };
  $('status').textContent = record.state === 'failed' ? record.failure.says : '';
  if (!record.result) return;
  show(record);
  bringIntoView('record');
}
const NO_DATE = 'This is not a date we can use. Choose it from the calendar.';
$('ask').addEventListener('submit', async (event) => {
  event.preventDefault();
  const mine = ++asked;
  $('record').hidden = true;
  canDelete(null);
  try {
    const from = $('from').value;
    // Typed in another order than the box expects, a date can come out as a year of six digits, or as nothing at all.
    if ($('from').validity.badInput || (from !== '' && !/^20\d\d-\d\d-\d\d$/.test(from))) throw new Error(NO_DATE);
    $('status').textContent = 'Starting…';
    bringIntoView('status');
    const body = { address: $('address').value.trim() };
    if (from) body.from = `${from}T00:00:00Z`;
    if ($('follow').checked) body.follow = true;
    const record = await call('/v1/records', body, keyFor(body));
    // Its number stands in the address of the page, for whoever comes back later. Each has a step of its own, so that back leads to the last.
    if (location.hash !== `#${record.id}`) history.pushState(null, '', `#${record.id}`);
    await follow(record, mine);
  } catch (err) {
    if (mine === asked) $('status').textContent = err.message;
  }
});

/** What the address of the page names: a record, or nothing yet. */
async function open() {
  const mine = ++asked;
  $('record').hidden = true;
  canDelete(null);
  $('status').textContent = '';
  if (!/^#[0-9a-f-]{36}$/.test(location.hash)) return;
  try {
    const record = await call(`/v1/records/${location.hash.slice(1)}`);
    if (mine !== asked) return;
    $('address').value = record.address;
    await follow(record, mine);
  } catch (err) {
    if (mine === asked) $('status').textContent = err.message;
  }
}
addEventListener('popstate', open);
if (location.hash) open();

/** Counts the files that were chosen, so that an answer that comes late is not taken for the one about the file after it. */
let checking = 0;
const verdict = (text, className = '') => {
  $('verdict').textContent = text;
  $('verdict').className = className;
};
// A browser says nothing when the same name is chosen again, and the file behind it can be another one by now. So the box is emptied each
// time, and what was said about the file before goes with it.
$('file').addEventListener('click', () => {
  checking++;
  $('file').value = '';
  verdict('');
});
$('file').addEventListener('change', async () => {
  const [file] = $('file').files;
  if (!file) return;
  const mine = ++checking;
  $('file').value = '';
  if (file.size === 0) return verdict(`${file.name}: This file is empty.`, 'answer bad');
  const say = (text, className) => {
    if (mine === checking) verdict(`${file.name}: ${text}`, className);
  };
  say('checking…');
  try {
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('The file could not be read.'));
      reader.readAsDataURL(file);
    });
    const answer = await call('/v1/verify', { fileBase64: url.slice(url.indexOf(',') + 1) });
    say(answer.says, `answer ${answer.genuine ? (answer.test ? 'part' : 'good') : 'bad'}`);
  } catch (err) {
    say(err.message, 'answer bad');
  }
});

call('/v1/verify').then(({ keys, how }) => {
  $('how').textContent = how;
  $('key').textContent =
    keys.map((key) => `${key.label}${key.test ? ', TEST KEY, proves nothing yet' : ''}: ${key.keyId}\n${key.publicKeyPem}`).join('\n') ||
    'This service has no signing key.';
});
