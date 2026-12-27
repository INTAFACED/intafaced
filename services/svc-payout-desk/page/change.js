import { h, put } from './kit.js';
import { csvOf } from './csv.js';
import { textOf } from './lists.js';
import { go, load, takesFiles } from './page.js';
import { Act, AGAIN, call, FREE, KV, no, Pane, Press, root, S, Said, Small, some, TxLink, untilFinal, when } from './shared.js';

export function Change(p) {
  if (!FREE.includes(p.state)) return null;
  return Pane(
    '.change',
    'Change or stop it',
    null,
    h(
      'div.body',
      null,
      h(
        'div.acts',
        null,
        Press('Change the list', () => changeSheet(p)),
        Press('Withdraw', () => withdrawSheet(p)),
      ),
    ),
  );
}
export function About(p) {
  return Pane(
    '.about',
    'This payout',
    null,
    h(
      'div.body',
      null,
      p.approval
        ? h(
            'div.check-no',
            null,
            h('span', null, 'Check number of this list'),
            h('code', null, p.approval.authorization),
            Small(
              S.firm.walletKind === 'safe' || S.config.practice
                ? 'It belongs to exactly this list.'
                : 'It belongs to exactly this list. Each wallet has to show the same one before somebody signs.',
            ),
          )
        : null,
      KV('Made', when(p.createdAt)),
      p.approval && !['draft', 'paid'].includes(p.state) ? KV('Approval ends', when(p.approval.expiresAt)) : null,
      p.transaction ? KV('Transaction', TxLink(p.transaction)) : null,
      p.networkCost ? h('div.kv.phone-only', null, h('span', null, 'Network fee'), h('b', null, `${p.networkCost.eth} ETH`)) : null,
      p.paysAgainFor ? KV('The same people again, for', p.paysAgainFor) : null,
      p.version > 1 ? KV('Version of the list', String(p.version)) : null,
      p.retryOf
        ? KV(
            'Came back from',
            h(
              'button.text.plain',
              { type: 'button', onclick: () => go(`#/${p.retryOf}`) },
              S.payouts.find((q) => q.id === p.retryOf)?.title ?? 'an earlier payout',
            ),
          )
        : null,
      h(
        'p.small.only-once',
        null,
        p.state === 'paid'
          ? 'These references are used up: a list that has one of them again is refused.'
          : 'Everybody is paid exactly once: a reference that is paid or under way is refused in every other list.',
      ),
    ),
  );
}

// ---------- sheets
function Sheet(title, from, ...kids) {
  const shut = () => {
      over.remove();
      removeEventListener('keydown', key);
      takesFiles(null);
    },
    key = (e) => e.key === 'Escape' && shut(),
    over = h(
      'div.sheet-over',
      { onclick: (e) => e.target === over && shut() },
      h('div.sheet', { role: 'dialog', 'aria-label': title }, h('h3', null, title), from ? h('p.from', null, from) : null, ...kids),
    );
  over.shut = shut;
  root.append(over);
  addEventListener('keydown', key);
  return over;
}
/** One list: pasted, or read from a file into the same box, so that what is sent is what can be seen. */
export function ListBox(value = '') {
  const said = h('div.err'),
    box = h('textarea', {
      spellcheck: 'false',
      placeholder: 'name,address,reference,amount\nAda,0x…,dec-1,250.50',
      'aria-label': 'The list',
    });
  box.value = value;
  const use = async (f) => {
      try {
        box.value = await textOf(f);
        put(said, Small(`${f.name} is in the box below. What stands there is what we check.`));
      } catch (e) {
        box.value = '';
        put(said, h('p.no', { role: 'alert' }, e.message));
      }
      count();
    },
    file = h('input', {
      type: 'file',
      accept: '.csv,text/csv,text/plain',
      hidden: true,
      onchange: () => {
        if (file.files[0]) use(file.files[0]);
        file.value = '';
      },
    });
  const lines = h('span.dim'),
    count = () => {
      const rows = box.value.split(/\r\n|\r|\n/).filter((l) => l.replace(/[,;\s]/g, '')),
        // A row with an address in it is a person already.
        n = rows.length - (/0x[0-9a-f]{40}/i.test(rows[0] ?? '') ? 0 : 1);
      lines.textContent = n > 0 ? some(n, 'person', 'people') : '';
    };
  box.addEventListener('input', count);
  count();
  return {
    box,
    use,
    said,
    count,
    lines,
    choose: () => file.click(),
    file,
    value: () => {
      if (!box.value.trim()) throw no('empty', 'There is no list yet. Choose a file or paste one.');
      return { csv: box.value };
    },
  };
}
function changeSheet(p) {
  const l = ListBox(csvOf(p, S.edit?.of === `${p.id} ${p.version}` ? S.edit : null)),
    err = h('div.err'),
    s = Sheet(
      'Change the list',
      p.title,
      p.state === 'draft' ? null : Said(AGAIN),
      h(
        'div.box-head',
        null,
        h('span.small', null, 'The first row names the columns; address and amount are needed.'),
        Press('Choose a CSV file', l.choose),
      ),
      l.file,
      l.said,
      l.box,
      err,
      h(
        'div.acts',
        null,
        Press('Not now', () => s.shut()),
        Act(
          'Replace the list',
          async () => {
            await call('POST', `/v1/payouts/${p.id}/list`, { version: p.version, list: l.value() });
            S.edit = null;
            s.shut();
            await load();
          },
          err,
        ),
      ),
    );
  s.firstChild.classList.add('broad');
  l.box.focus();
  takesFiles(l.use);
}
function withdrawSheet(p) {
  const err = h('div.err'),
    s = Sheet(
      'Withdraw this payout?',
      p.title,
      Said(
        p.state === 'draft'
          ? 'Nothing was asked for yet, so it is over at once. Its references are free again.'
          : `We won’t send it. Until the approval ends, somebody who saved it could still send it. About ${untilFinal()} after that you can use these references again.`,
      ),
      err,
      h(
        'div.acts',
        null,
        Press('Keep it', () => s.shut()),
        Act(
          'Withdraw it',
          async () => {
            await call('POST', `/v1/payouts/${p.id}/withdraw`);
            s.shut();
            await load();
          },
          err,
        ),
      ),
    );
}
