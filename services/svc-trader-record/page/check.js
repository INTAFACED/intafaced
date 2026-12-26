import { h, put, many, short, Mark } from './kit.js';
import { checkRoom, go } from './page.js';
import { api, b64Of, hashOf, sample } from './service.js';
import { copy, minus, Pane, Press, root, say, Sheet } from './shared.js';

/** Is a file genuine? */
const size = (n) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** What the CSV says about itself, read in the browser. It is what stands in the file, and worth as much as its signature. */
function inside(text) {
  const rows = text.split('\n', 90).map((l) => l.replace(/^"|"$/g, '').replaceAll('""', '"')),
    find = (re) => {
      for (const l of rows) {
        const m = re.exec(l);
        if (m) return m[1];
      }
      return null;
    };
  return {
    address: find(/^# Address: (0x[0-9a-f]{40})/),
    period: find(/^# Period: (.+? to .+?), UTC\./),
    result: find(/^#\s+The result after everything: (-?[\d.]+)/),
    fees: find(/^#\s+All fees together: (-?[\d.]+)/),
    end: find(/^#\s+At the end, [\d-]+: (-?[\d.]+)/),
    read: find(/Read at (.+?)\. /),
  };
}
/** The first table of the file, line by line as it stands there: the result, and what it is made of. */
const sumsOf = (text) => {
  const rows = text.split('\n', 90).map((l) => l.replace(/^"|"$/g, '')),
    at = rows.findIndex((l) => l.startsWith('# Result of perps'));
  let n = at + 1;
  while (/^#   \S/.test(rows[n] ?? '')) n++;
  return at < 0
    ? []
    : rows
        .slice(at + 1, n)
        .map((l) => /^#   (.+): (-?\d+\.\d\d)(?:\D.*)?$/.exec(l)?.slice(1))
        .filter(Boolean);
};
const stateOf = (a) => (a.genuine ? (a.test ? 'test' : 'good') : 'bad'),
  headOf = (a) =>
    ({
      genuine: a.test ? 'Unchanged, but signed with a TEST key' : 'Genuine',
      changed: 'Changed after it was signed',
      unknown_key: 'Not signed by us',
      no_signature: 'No signature of ours',
      none: 'Not checked',
    })[a.code];
/**
 * What an answer looks like, before anybody has dropped a file: our example as it was signed, and the same one with a single digit changed. Both are sent to the check like every
 * other file, so what stands here is what it really answers. Without an example there is only the place to drop a file.
 */
async function answers(run) {
  const two = await Promise.all(
    ['ours', 'digit'].map(async (k) => {
      const f = await sample(k),
        bytes = new Uint8Array(await f.arrayBuffer()),
        a = await api('POST', '/v1/verify', { fileBase64: b64Of(bytes) }),
        text = new TextDecoder().decode(bytes);
      return { k, f, a, has: inside(text), sums: sumsOf(text), sign: text.trimEnd().split(' ').at(-1) };
    }),
  );
  const [ours, other] = two,
    off = [...ours.has.result].findIndex((c, i) => c !== other.has.result[i]);
  if (off < 0) return null;
  const paper = ({ a, has, sums, sign }) =>
    h(
      `div.paper.${stateOf(a)}`,
      null,
      h('b.p-title', null, 'Trader’s record'),
      [
        ['Address', short(has.address)],
        ['Period, UTC', has.period.replace(/, \d\d:\d\d/g, '').replace(/([A-Z][a-z]{2})[a-z]*/g, '$1')],
      ].map(([w, v]) => h('div.kv', null, h('span', null, w), h('b', null, v))),
      h('small.p-part', null, 'Result of perps, in USDC'),
      sums.map(([w, v]) => {
        const is = w === 'The result after everything';
        return h(
          `div.kv${is ? '.whole' : '.more'}`,
          null,
          h('span', null, w),
          h('b', null, is ? [v.slice(0, off), h('mark', null, v[off]), v.slice(off + 1)] : minus(many(v))),
        );
      }),
      h('div.kv.signed', null, h('span', null, 'Signature'), h('code', null, `${sign.slice(0, 10)}…${sign.slice(-6)}`)),
      h('em', null, Mark(stateOf(a) === 'good' ? 'seal' : stateOf(a) === 'test' ? 'warn' : 'shut')),
    );
  return [
    h('p.ex-of', null, h('b', null, 'What an answer looks like'), ' Two examples with made-up figures. Only one digit is different.'),
    h(
      'div.ex-two',
      null,
      two.map((x) =>
        h(
          `button.ex-card.${stateOf(x.a)}`,
          { type: 'button', onclick: () => run(x.f) },
          paper(x),
          h('span.ex-says', null, h('b', null, headOf(x.a)), h('span', null, x.a.says)),
        ),
      ),
    ),
  ];
}
const touch = matchMedia('(hover: none)').matches;
export function makeCheck() {
  const stage = h('div.stage'),
    input = h('input', {
      type: 'file',
      accept: '.csv,.pdf',
      hidden: true,
      onchange: () => {
        const [f] = input.files;
        input.value = '';
        if (f) test(f);
      },
    }),
    key = h('div');
  const Try = () =>
    h(
      'p.small.tries',
      null,
      'No file at hand? Try one of ours: ',
      [
        ['ours', 'as we signed it'],
        ['digit', 'one digit changed'],
        ['excel', 'saved again by another program'],
        ['overview', 'an overview'],
      ].map(([k, w], i) => [i ? ', ' : '', Press(w, async () => test(await sample(k)), '.text')]),
      '.',
    );
  const like = h('div.like.waits');
  let turnOf = 0;
  const empty = () => {
    turnOf++;
    put(
      stage,
      h(
        'button.drop',
        { type: 'button', onclick: () => input.click() },
        Sheet('asks'),
        h(
          'span',
          null,
          h('b', null, touch ? 'Check a CSV or PDF' : 'Drop the CSV or PDF here'),
          touch ? null : h('span', null, 'or press to choose it'),
          h(
            'span.rule',
            null,
            'Choose the file as you received it. Opening it is fine. Saving it again, in Excel for example, breaks the signature.',
          ),
        ),
      ),
      like,
      Try(),
    );
  };
  answers((f) => test(f))
    .catch(() => null)
    .then((shown) => {
      put(like, shown);
      like.classList.remove('waits');
    });
  async function test(f) {
    const t = ++turnOf;
    put(stage, h('div.verdict', null, Sheet('asks'), h('div', null, h('h2', null, 'Checking…'), h('p.f-name', null, f.name))));
    let a,
      bytes = new Uint8Array(await f.arrayBuffer());
    try {
      if (!bytes.length) throw new Error('This file is empty.');
      a = await api('POST', '/v1/verify', { fileBase64: b64Of(bytes) });
    } catch (e) {
      a = { genuine: false, code: 'none', test: false, says: say(e) };
    }
    if (t !== turnOf) return;
    const state = stateOf(a),
      own = a.genuine && /\.csv$/i.test(f.name) ? inside(new TextDecoder().decode(bytes.subarray(0, 40_000))) : null,
      sha = await hashOf(bytes);
    if (t !== turnOf) return;
    put(
      stage,
      h(
        `div.verdict.${state}`,
        { role: 'status' },
        Sheet(state),
        h(
          'div',
          null,
          h('h2', null, headOf(a)),
          h('p.v-says', null, a.says),
          h(
            'p.f-name',
            null,
            h('b', null, f.name),
            h('span', null, size(bytes.length)),
            a.keyId ? h('span', null, `key ${a.keyId}`) : null,
          ),
          own?.address
            ? h(
                'div.own',
                null,
                h('small', null, 'What stands in it'),
                h('div.kv', null, h('span', null, 'Address'), h('b', null, own.address)),
                h('div.kv', null, h('span', null, 'Period, UTC'), h('b', null, own.period)),
                own.result &&
                  h('div.kv', null, h('span', null, 'The result after everything'), h('b', null, `${minus(many(own.result))} USDC`)),
                own.fees && h('div.kv', null, h('span', null, 'All fees together'), h('b', null, `${minus(many(own.fees))} USDC`)),
                h('div.kv', null, h('span', null, 'At the end'), h('b', null, `${minus(many(own.end))} USDC`)),
              )
            : a.genuine
              ? h('p.said', null, 'Read the figures in the PDF itself. This page checks that nobody has changed them.')
              : h(
                  'p.said',
                  null,
                  a.code === 'none'
                    ? 'Nothing is known about this file yet.'
                    : 'Don’t rely on its figures. Ask for the file again, exactly as it was saved from this page.',
                ),
          h('p.small.sha', null, 'SHA-256 ', h('code', null, sha)),
          h(
            'div.acts',
            null,
            Press('Check another file', () => {
              empty();
              input.click();
            }),
          ),
        ),
      ),
    );
    stage.querySelector('.verdict').scrollIntoView({ block: 'nearest' });
  }
  const T_ = [
    [
      'Genuine',
      'good',
      'This file is from INTAFACED and nobody has changed it. It shows what Hyperliquid’s public records said when we read them.',
    ],
    [
      'Test key',
      'bad',
      'Unchanged, but signed with a key that is only for trying out. That proves nothing yet: anybody could have made it.',
    ],
    ['Changed', 'bad', 'One digit is enough. Saving it again with another program does it too.'],
    ['Not ours', 'bad', 'No signature, or one of a key that is not ours. An overview is never signed.'],
  ];
  const el = h(
    'main.check-room',
    null,
    dropsOn(
      Pane(
        '.hero.place',
        null,
        null,
        h(
          'div.ask-head',
          null,
          h('h1', null, 'Is a file genuine?'),
          h(
            'p',
            null,
            'For a bank or a tax office that got a trader’s record from us. It takes a second, nobody has to sign in, and we don’t keep the file.',
          ),
        ),
        stage,
        input,
      ),
    ),
    h(
      'div.aside',
      null,
      Pane(
        '.means',
        'What the answer means',
        null,
        h(
          'div.body',
          null,
          T_.map(([w, c, t]) => h('div.mean', null, h(`i.dot.${c}`), h('p', null, h('b', null, w), t))),
        ),
      ),
      Pane(
        '.not-said',
        'What it never means',
        null,
        h(
          'div.body',
          null,
          h('p.said', null, 'INTAFACED is not an auditor or an authority.'),
          h('p.said', null, 'A record doesn’t say who owns the address, and it is not tax advice.'),
          h('p.said', null, 'It relies on Hyperliquid. If its records were wrong in the same way everywhere, the file would be wrong too.'),
        ),
      ),
      Pane('.without', 'Check it without us', null, h('div.body', null, key)),
    ),
  );
  api('GET', '/v1/verify').then(
    ({ keys, how }) =>
      put(
        key,
        h('p.said', null, how),
        keys.length
          ? keys.map((k) =>
              h(
                'div.key',
                null,
                h(
                  'div.kv',
                  null,
                  h('span', null, k.label),
                  h(`b${k.test ? '.down' : ''}`, null, k.test ? 'TEST KEY, proves nothing yet' : k.algorithm),
                ),
                h('pre', null, k.publicKeyPem.trim()),
                h(
                  'div.acts',
                  null,
                  Press('Copy the key', () => copy(k.publicKeyPem, 'The public key is copied.')),
                  Press('Copy the commands', () => copy(BY_HAND(k), 'The commands are copied. They need OpenSSL 3.')),
                ),
                h('small', null, 'With OpenSSL 3'),
                h(
                  'pre.cmd',
                  null,
                  BY_HAND(k)
                    .split('\n')
                    .filter((l) => !/^(cat|-----|[A-Za-z0-9+/=]{40,}$|K$)/.test(l))
                    .join('\n')
                    .trim(),
                ),
              ),
            )
          : h('p.said', null, 'This service has no signing key.'),
      ),
    (e) => put(key, h('p.no', null, say(e))),
  );
  empty();
  return { el, test, empty };
}
/** Tried with OpenSSL 3 on a file of this page: the last line is taken off, and the rest is held against the key. */
const BY_HAND = (k) =>
  `F=record.csv   # or the .pdf\ncat > key.pem <<'K'\n${k.publicKeyPem.trim()}\nK\nN=$(tail -n 1 "$F" | wc -c)\nhead -c $(($(wc -c < "$F") - N)) "$F" > body\ntail -n 1 "$F" | awk '{print $NF}' | xxd -r -p > sig\nopenssl pkeyutl -verify -pubin -inkey key.pem \\\n  -rawin -in body -sigfile sig\n`;
/** A file that is dropped goes to the check, wherever it lands. */
export function dropsOn(el) {
  el.classList.add('takes-files');
  return el;
}
let depth = 0;
addEventListener('dragenter', (e) => {
  if ([...(e.dataTransfer?.types ?? [])].includes('Files')) {
    depth++;
    root.classList.add('dragging');
  }
});
addEventListener('dragleave', () => {
  if (depth && !--depth) root.classList.remove('dragging');
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  depth = 0;
  root.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (f) {
    go('check');
    checkRoom().test(f);
  }
});
