import {
  h,
  $,
  show,
  ApiError,
  api,
  memory,
  wallet,
  csvOf,
  when,
  money,
  heading,
  short,
  txLink,
  action,
  isLess,
  untilFinal,
} from './common.js';

/** The firm's side: lists, what is wrong with them, asking for approval, and what became of each payout. */
const STATES = {
  draft: 'Draft',
  awaiting_approval: 'Waiting for approval',
  approved: 'Approved',
  sending: 'On its way',
  seen: 'In the network, not certain yet',
  paid: 'Paid',
  expired: 'Approval ended',
  withdrawn: 'Withdrawn',
  closed: 'Over for good, not paid',
};
const LINES = {
  listed: 'not sent',
  waiting: 'waiting',
  sending: 'on its way',
  seen: 'not certain yet',
  paid: 'paid',
  refused: 'refused by USDC, not certain yet',
  returned: 'refused by USDC',
  not_paid: 'not paid',
};
const EXAMPLE = 'name,address,reference,amount';

let session = memory.get(sessionStorage, 'payout-desk:session');
let firm = null;
let config = null;
let drawn = '';
const call = (method, path, body, headers = {}) => api(method, path, body, { authorization: `Bearer ${session}`, ...headers });
const opened = () => /^#\/([0-9a-f-]{36})$/.exec(location.hash)?.[1] ?? null;
const input = (props) => h('input', { autocomplete: 'off', ...props });
const field = (label, node) => h('label', {}, label, node);
const tag = (state, text) => h('span', { className: `tag ${state}` }, text);

/** `settings`: what the wallet signs for. Without them it only signs in. */
async function signed(safe, settings) {
  const address = await wallet.connect();
  await wallet.useNetwork({ ...config, name: config.network });
  const { message } = await api('POST', '/v1/sign-in', { wallet: address, ...(safe ? { safe } : {}), ...(settings ? { settings } : {}) });
  return { message, signature: await wallet.signText(address, message) };
}

function signInForm() {
  const name = input({ maxLength: 100, placeholder: 'Shown to the people you pay' });
  const safe = input({ placeholder: '0x… or empty' });
  show(
    'head',
    h('h1', {}, 'Payout desk'),
    h('p', { className: 'small' }, 'Pay a whole list of people from your own wallet, in one transaction. We never hold the money.'),
  );
  show(
    'forms',
    h(
      'form',
      { onsubmit: (e) => e.preventDefault() },
      h('h3', {}, 'Open or manage your desk'),
      config.accountsOnly && h('p', {}, 'A new desk is opened from inside INTAFACED. If you have one, sign in here with its wallet.'),
      field('Name of the firm, the first time', name),
      !config.practice && field('Safe address, if the firm pays from a Safe (a wallet with several owners)', safe),
      config.practice &&
        h(
          'p',
          { className: 'small' },
          'The wallet above is made for you in this browser. It gets 10,000 USDC that aren’t real when you sign in.',
        ),
      action(config.practice ? 'Sign in with this wallet' : 'Sign in with wallet', async () => {
        const proof = await signed(safe.value.trim());
        const answer = await api('POST', '/v1/firms', { name: name.value.trim() || 'My firm', ...proof });
        session = answer.sessionKey;
        memory.set(sessionStorage, 'payout-desk:session', session);
        await load();
      }),
    ),
  );
  show('body');
}

function signOut() {
  // Ends this sign-in on the server as well. When that fails it ends by itself, twelve hours after it began.
  if (session) call('POST', '/v1/keys/self/shut').catch(() => undefined);
  session = null;
  firm = null;
  drawn = '';
  sessionStorage.removeItem('payout-desk:session');
  signInForm();
}

/**
 * The text of a file. Excel's ordinary CSV is not UTF-8 and does not say what it is, so its letters could only be guessed. Then it is refused:
 * the names stand on the people's own pages. "Unicode text" has a mark in front that says what it is.
 */
async function textOf(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const read = (name, fatal = false) => new TextDecoder(name, { fatal }).decode(bytes);
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = read('utf-16le');
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = read('utf-16be');
  else
    try {
      text = read('utf-8', true);
    } catch {
      throw new ApiError(
        'not_utf8',
        'This file does not say how its letters are written, so names could come out wrong. In Excel choose "Save as" and then "CSV UTF-8", and choose the new file here.',
      );
    }
  if (text.includes('\0')) throw new ApiError('no_text', 'This is not a text file. In Excel choose "Save as" and then "CSV UTF-8".');
  return text;
}

/** One list: pasted, or read from a file into the same box, so that what is sent is what can be seen. */
function listBox(now = '') {
  const fill = (label, large) =>
    h('button', { type: 'button', className: 'quiet', onclick: () => (box.value = window.practice.list(large)) }, label);
  const box = h('textarea', { placeholder: `${EXAMPLE}\nAda,0x…,dec-1,1250.50`, spellcheck: false, value: now });
  const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain' });
  const said = h('div', { role: 'status' });
  file.addEventListener('change', async () => {
    const [chosen] = file.files;
    if (!chosen) return;
    try {
      box.value = await textOf(chosen);
      said.replaceChildren(h('p', { className: 'small' }, `${chosen.name} is in the box below. What stands there is what we check.`));
    } catch (err) {
      box.value = '';
      said.replaceChildren(h('p', { className: 'problem', role: 'alert' }, err.message));
    }
    // Otherwise a browser says nothing when the same file is chosen again after it was corrected.
    file.value = '';
  });
  return {
    value: () => {
      if (box.value.trim() === '') throw new ApiError('empty', 'There is no list yet. Choose a file or paste one.');
      return { csv: box.value };
    },
    nodes: [
      window.practice &&
        now === '' &&
        h('div', { className: 'actions' }, fill('Fill in three made-up people', false), fill('Three that need a second approver', true)),
      field('A CSV file', file),
      said,
      field('Or paste it here. The first row has to name the columns; address and amount are needed.', box),
    ],
  };
}

/** Said before a list is made, when this firm has one approver. How many a Safe asks for is said once the list is there. */
const secondFrom = () =>
  config.twoApproversFrom === null || firm.secondApprover !== null || firm.walletKind === 'safe'
    ? ''
    : ` From ${money(config.twoApproversFrom.replace(/\B(?=(\d{3})+(?!\d))(?<!\..*)/g, ','))} on a second person has to approve. Name one in your settings.`;
const least = (own, all) => (own !== null && isLess(own, all) ? own : all);
/**
 * What this payout is: the one that follows the firm's newest. The key stays until it is made, so pressing twice, or again after an error, or in
 * a second tab, makes one payout. `another`: the list was changed after an answer was lost, so it is not the same payout any more.
 */
let newest = 'none';
let next = null;
const nextKey = () => (next ??= { after: newest, another: 0 }) && `payout:after:${next.after}:${next.another}`;
function newPayoutForm() {
  const title = input({ maxLength: 100, placeholder: 'December payouts' });
  const list = listBox();
  return h(
    'form',
    { onsubmit: (e) => e.preventDefault() },
    h('h3', {}, 'New payout'),
    h(
      'p',
      { className: 'small' },
      `At most ${config.maxPeople} people, ${money(least(firm.maxPerPerson, config.maxPerPerson))} for one person and ${money(least(firm.maxPerPayout, config.maxPerPayout))} in all.${secondFrom()}`,
    ),
    field('Title. The people you pay see it.', title),
    ...list.nodes,
    action('Check the list', async () => {
      let made;
      try {
        made = await call(
          'POST',
          '/v1/payouts',
          { title: title.value.trim() || 'Payout', list: list.value() },
          { 'idempotency-key': nextKey() },
        );
      } catch (err) {
        if (err.code === 'payout_desk.idempotency_key_reused') next.another += 1;
        throw err;
      }
      newest = made.id;
      next = null;
      location.hash = `#/${made.id}`;
    }),
  );
}

function settingsForm() {
  const second = input({ value: firm.secondApprover ?? '', placeholder: '0x… or empty', disabled: firm.walletKind === 'safe' });
  const person = input({ value: firm.maxPerPerson ?? '', placeholder: `at most ${config.maxPerPerson}` });
  const payout = input({ value: firm.maxPerPayout ?? '', placeholder: `at most ${config.maxPerPayout}` });
  const name = input({ value: firm.name, maxLength: 100 });
  return h(
    'form',
    { onsubmit: (e) => e.preventDefault() },
    h('h3', {}, 'Settings'),
    field('Name. A new one shows at once everywhere, also on old payouts.', name),
    firm.walletKind === 'safe'
      ? h('p', { className: 'small' }, 'You pay from a Safe. The Safe itself says how many owners must approve.')
      : field('Second approver. Then nobody is paid without both of you.', second),
    firm.walletKind !== 'safe' &&
      window.practice &&
      h(
        'div',
        { className: 'actions' },
        h(
          'button',
          { type: 'button', className: 'quiet', onclick: () => (second.value = window.practice.addressOf()) },
          'Take my practice wallet “A second approver”',
        ),
      ),
    field('Most USDC for one person', person),
    field('Most USDC for one payout', payout),
    action('Save, with your wallet', async () => {
      // Said before the wallet asks, and in words for a person.
      const wrong = (what, why) => {
        throw new ApiError('settings', `${what}: ${why}`);
      };
      const other = second.value.trim();
      if (firm.walletKind !== 'safe' && other !== '' && !/^0x[0-9a-fA-F]{40}$/.test(other))
        wrong('Second approver', 'This is not a wallet address. It starts with 0x and has 40 more characters.');
      for (const [what, node] of [
        ['Most USDC for one person', person],
        ['Most USDC for one payout', payout],
      ]) {
        const limit = node.value.trim();
        if (/^[1-9]\d{0,2}\.\d{3}$/.test(limit))
          wrong(
            what,
            `"${limit}" can be ${limit.replace('.', '')} or ${limit.replace(/\.?0+$/, '')}. Write it without the point, or with other decimals.`,
          );
        if (limit !== '' && !/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(limit)) wrong(what, 'Write the limit as a plain number, like 1000.50.');
      }
      const proof = await signed(firm.walletKind === 'safe' ? firm.wallet : null, {
        name: name.value.trim() || firm.name,
        secondApprover: firm.walletKind === 'safe' ? null : second.value.trim() || null,
        maxPerPerson: person.value.trim() || null,
        maxPerPayout: payout.value.trim() || null,
      });
      firm = await api('POST', '/v1/firm/settings', proof);
      drawn = '';
      firm.drawn = false;
      await load();
      show(
        'secret',
        h('p', { className: 'direct' }, 'Saved. The approver and the limits count for payouts you ask approval for from now on.'),
      );
    }),
  );
}

function serverForm() {
  const url = input({ placeholder: 'https://…' });
  const key = (scope, label) =>
    action(
      label,
      async () => {
        const { apiKey, expiresAt } = await call('POST', '/v1/keys', { scope, revokeOthers: false });
        show(
          'secret',
          h(
            'p',
            { className: 'attention' },
            'Shown once. Keep it on your server: ',
            h('span', { className: 'mono' }, apiKey),
            ` It works until ${when(expiresAt)}.`,
          ),
        );
        await keysAndWebhooks();
      },
      { className: 'quiet' },
    );
  return h(
    'form',
    { onsubmit: (e) => e.preventDefault() },
    h('h3', {}, 'For your own server'),
    h('p', { className: 'small' }, 'No key can approve or pay. That always takes a wallet.'),
    h('div', { className: 'actions' }, key('full', 'New key'), key('prepare', 'New key that may only add lists')),
    h('div', { id: 'mine' }),
    field('Tell my server when a payout changes', url),
    action(
      'Send messages to my server',
      async () => {
        const { secret } = await call('POST', '/v1/webhooks', { url: url.value.trim() });
        show(
          'secret',
          h('p', { className: 'attention' }, 'Your server checks each message with: ', h('span', { className: 'mono' }, secret)),
        );
        await keysAndWebhooks();
      },
      { className: 'quiet' },
    ),
  );
}
/** What works now, each with a button to end it. */
async function keysAndWebhooks() {
  const [{ keys }, { webhooks }] = await Promise.all([call('GET', '/v1/keys'), call('GET', '/v1/webhooks')]);
  const end = (label, path) =>
    action(
      label,
      async () => {
        await call('POST', path);
        await keysAndWebhooks();
      },
      { className: 'quiet' },
    );
  const names = { session: 'Signed in', full: 'Key', prepare: 'Key that may only add lists' };
  const mine = $('mine');
  if (!mine) return;
  mine.replaceChildren(
    ...keys.map((k) =>
      h(
        'div',
        { className: 'inline' },
        h('span', { className: 'small' }, `${names[k.scope]} …${k.ending}${k.own ? ', this page' : ''}, until ${when(k.expiresAt)}`),
        !k.own && end('Shut', `/v1/keys/${k.id}/shut`),
      ),
    ),
    ...webhooks.map((w) =>
      h(
        'div',
        { className: 'inline' },
        h('span', { className: 'small' }, `Messages to ${w.url}, set up by ${short(w.madeBy)}`),
        end('Remove', `/v1/webhooks/${w.id}/remove`),
      ),
    ),
  );
}
const forms = () => h('div', { className: 'forms' }, newPayoutForm(), settingsForm(), serverForm());

function overview(payouts) {
  newest = payouts[0]?.id ?? 'none';
  show('forms', $('forms').firstChild && firm.drawn ? [...$('forms').childNodes] : forms());
  firm.drawn = true;
  const rows = payouts.map((p) =>
    h(
      'tr',
      {},
      h('td', {}, h('a', { href: `#/${p.id}` }, p.title)),
      h('td', {}, when(p.createdAt)),
      h('td', { className: 'number' }, String(p.people)),
      h('td', { className: 'number' }, p.total === null ? '' : money(p.total)),
      h('td', {}, tag(p.state, STATES[p.state]), p.result?.returnedPeople > 0 && ` (${p.result.returnedPeople} refused by USDC)`),
      h('td', { className: 'small' }, p.note ?? ''),
    ),
  );
  show(
    'body',
    h('h2', {}, 'Payouts'),
    rows.length === 0
      ? h('p', { className: 'small' }, 'None yet.')
      : h(
          'div',
          { className: 'scroll' },
          h(
            'table',
            {},
            h('thead', {}, h('tr', {}, ...['Title', 'Made', 'People', 'Total', 'State', ''].map(heading))),
            h('tbody', {}, ...rows),
          ),
        ),
  );
}

const problems = (p, level, title) => {
  const mine = p.problems.filter((x) => x.level === level);
  if (mine.length === 0) return null;
  return h(
    'section',
    { className: 'attention' },
    h('h2', {}, title),
    h('ul', {}, ...mine.slice(0, 200).map((x) => h('li', {}, x.line === null ? '' : `Line ${x.line}: `, x.message))),
    mine.length > 200 && h('p', {}, `And ${mine.length - 200} more.`),
  );
};

async function csv(p) {
  const response = await fetch(`/v1/payouts/${p.id}/statement.csv`, {
    headers: { authorization: `Bearer ${session}` },
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new ApiError('statement', (await response.json()).error.message);
  const link = h('a', { href: URL.createObjectURL(await response.blob()), download: `payout-${p.title.replace(/[^\w-]+/g, '-')}.csv` });
  link.click();
  URL.revokeObjectURL(link.href);
}

function buttons(p) {
  const act = (path, body) => async () => {
    await call('POST', `/v1/payouts/${p.id}/${path}`, body);
    await load();
  };
  const list = [];
  // A missing second approver is put right in the settings, not in the list. So it can be asked again as it is.
  if (p.state === 'draft' && p.problems.every((x) => x.level !== 'error' || x.code === 'second_approver_needed')) {
    const read = h('input', { type: 'checkbox' });
    if (p.warnings > 0)
      list.push(h('label', { className: 'check' }, read, `I have read the ${p.warnings} warning(s). These payments are right.`));
    list.push(
      action('Ask for approval', async () => {
        if (p.warnings > 0 && !read.checked) throw new ApiError('unread', 'Read the warnings first, then tick the box.');
        await act('request', { version: p.version, acceptWarnings: p.warnings })();
      }),
    );
  }
  if (p.state === 'expired')
    list.push(action('Ask for approval again', act('request', { version: p.version, acceptWarnings: p.warnings })));
  if (p.approveUrl && ['awaiting_approval', 'approved'].includes(p.state))
    list.push(h('a', { href: p.approveUrl, target: '_blank' }, 'Open the approval page'));
  // The wallet for practice only signs, and there we always send it.
  if (p.state === 'approved' && !config.practice)
    list.push(
      action(
        'Send it from my own wallet',
        async () => {
          const from = await wallet.connect();
          const tx = await call('GET', `/v1/payouts/${p.id}/transaction`);
          await wallet.useNetwork({ ...config, name: config.network });
          await wallet.send(from, tx.to, tx.data);
        },
        { className: 'quiet' },
      ),
    );
  if (p.state === 'paid') list.push(action('Download the statement', () => csv(p)));
  if (p.state === 'paid' && p.final && p.result?.returnedPeople > 0 && !p.retriedBy)
    list.push(
      action('Pay the refused people again', async () => {
        const made = await call('POST', `/v1/payouts/${p.id}/retry`);
        location.hash = `#/${made.id}`;
      }),
    );
  if (['draft', 'awaiting_approval', 'approved', 'expired'].includes(p.state))
    list.push(action('Withdraw', act('withdraw'), { className: 'quiet' }));
  return h('div', { className: 'actions' }, ...list);
}

function changeForm(p) {
  if (!['draft', 'awaiting_approval', 'approved', 'expired'].includes(p.state)) return null;
  const list = listBox(csvOf(p));
  return h(
    'details',
    {},
    h('summary', {}, 'Change the list'),
    h(
      'form',
      { onsubmit: (e) => e.preventDefault() },
      p.state !== 'draft' &&
        h(
          'p',
          { className: 'small' },
          'Everybody has to approve again then. If everybody had approved the old list, whoever kept the approvals can still send that one until they end. Only one of the two can ever be paid.',
        ),
      ...list.nodes,
      action('Replace the list', async () => {
        await call('POST', `/v1/payouts/${p.id}/list`, { version: p.version, list: list.value() });
        await load();
      }),
    ),
  );
}

const row = (name, ...value) => h('div', { className: 'row' }, h('dt', {}, name), h('dd', {}, ...value));

function detail(p, statement) {
  show('forms');
  firm.drawn = false;
  const people = p.lines.map((l) =>
    h(
      'tr',
      {},
      h('td', { className: 'number' }, String(l.line)),
      h('td', {}, l.name ?? ''),
      h('td', { className: 'mono' }, l.address),
      h('td', { className: 'number' }, l.amount),
      h('td', {}, l.reference ?? ''),
      h('td', {}, tag(l.state, LINES[l.state]), l.newAddress && p.state !== 'paid' && h('span', { className: 'tag new' }, ' new address')),
      h('td', {}, l.receiptUrl && h('a', { href: l.receiptUrl, target: '_blank' }, 'their page')),
    ),
  );
  show(
    'body',
    h('p', {}, h('a', { href: '#/' }, 'All payouts')),
    h('div', { className: 'inline' }, h('h1', {}, p.title), tag(p.state, STATES[p.state])),
    p.note && h('p', {}, p.note),
    h(
      'dl',
      {},
      row('People', String(p.people)),
      p.total !== null && row('Total', money(p.total)),
      p.networkCost &&
        row(
          'Network fee',
          `${p.networkCost.eth}${config.practice ? '' : ' test'} ETH${
            !p.networkCost.estimated
              ? ''
              : config.relayer === 'off'
                ? ', about. Your own wallet pays it, because you send the payout yourself.'
                : ', about. We pay it when we send the payout.'
          }`,
        ),
      p.approval &&
        row(
          'Approvals',
          h(
            'span',
            {},
            `${p.approval.approvers.filter((a) => a.approvedAt).length} of ${p.approval.needed}, until ${when(p.approval.expiresAt)}`,
          ),
          ...p.approval.approvers.map((a) =>
            h(
              'div',
              { className: 'small' },
              h('span', { className: 'mono' }, short(a.address)),
              a.approvedAt ? ` approved ${when(a.approvedAt)}` : ' has not approved',
            ),
          ),
        ),
      p.transaction && row('Transaction', txLink(p.transaction)),
      p.state === 'paid' && p.result && row('Paid', `${money(p.result.paid)} to ${p.result.paidPeople} people`),
      p.state === 'paid' &&
        p.result?.returnedPeople > 0 &&
        row(
          'Not paid',
          `${money(p.result.returned)} for ${p.result.returnedPeople} people. USDC refused their address${
            p.final
              ? ', and you have that money back.'
              : `. In about ${untilFinal(config.practice)} that is certain. Until then the network can still change it, so do not pay them again yet.`
          }`,
        ),
      statement &&
        row(
          'Checked',
          statement.check.matches === null
            ? 'We cannot prove that right now. Look again in a moment.'
            : statement.check.matches
              ? h(
                  'span',
                  { className: 'direct' },
                  statement.lines.every((l) => l.state === 'paid')
                    ? `The network confirms: each person got the amount in this list (${statement.check.transfersRead} transfers read just now).`
                    : `The network confirms: ${statement.check.transfersRead} people got the amount in this list, and USDC refused the others.`,
                )
              : h('span', { className: 'tag error' }, statement.check.differences.join(' ')),
        ),
    ),
    buttons(p),
    p.approveUrl &&
      ['awaiting_approval', 'approved'].includes(p.state) &&
      h(
        'p',
        { className: 'small' },
        'Anybody with the link to the approval page can read the whole list. Once paid, all addresses and amounts are public on the network.',
      ),
    problems(p, 'error', 'To fix first'),
    p.state !== 'paid' && problems(p, 'warning', 'To read first'),
    changeForm(p),
    h('h2', {}, 'People'),
    h(
      'div',
      { className: 'scroll' },
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, ...['', 'Name', 'Address', 'USDC', 'Reference', 'State', ''].map(heading))),
        h('tbody', {}, ...people),
      ),
    ),
  );
}

async function load() {
  config ??= await api('GET', '/v1/config');
  if (!session) return signInForm();
  const id = opened();
  let data;
  try {
    firm = { ...(await call('GET', '/v1/firm')), drawn: firm?.drawn ?? false };
    data = id ? await call('GET', `/v1/payouts/${id}`) : (await call('GET', '/v1/payouts')).payouts;
  } catch (err) {
    if (err.code === 'payout_desk.key_invalid') return signOut();
    throw err;
  }
  // Drawn again only when something changed, so that a half-written form is not thrown away.
  const now = JSON.stringify([id, firm.name, id ? { ...data, networkCost: data.networkCost?.estimated ? null : data.networkCost } : data]);
  if (now === drawn) return;
  const statement = id && data.state === 'paid' ? await call('GET', `/v1/payouts/${id}/statement`).catch(() => null) : null;
  // What could not be proven yet is asked for again in the next round.
  drawn = statement?.check.matches === null ? '' : now;
  show(
    'head',
    h(
      'div',
      { className: 'inline' },
      h('h1', {}, firm.name),
      action('Sign out', async () => signOut(), { className: 'quiet' }),
    ),
    h(
      'p',
      { className: 'small' },
      'Pays from ',
      h('span', { className: 'mono' }, firm.wallet),
      firm.walletKind === 'safe' ? ', a Safe.' : '.',
      config.practice ? ' We never hold the money.' : ` ${config.network}, a test network. We never hold the money.`,
    ),
    h(
      'p',
      { className: 'small' },
      'The money stays in that wallet until a payout is approved. Never send USDC to the payout contract yourself: nobody could get it back.',
    ),
  );
  if (id) return detail(data, statement);
  const again = !firm.drawn;
  overview(data);
  if (again) await keysAndWebhooks();
}

const fail = (err) => show('problem', h('p', { className: 'problem', role: 'alert' }, err.message));
addEventListener('hashchange', () => {
  drawn = '';
  show('problem');
  show('secret');
  load().catch(fail);
});
load().catch(fail);
const refresh = () => session && !document.hidden && load().catch(() => undefined);
setInterval(refresh, 2_000);
document.addEventListener('visibilitychange', refresh);
