#!/usr/bin/env node
/**
 * Walks the app in a browser on GitHub's machines, with TEST funds, and never on ours or on the beta.
 *
 *   walk.mjs start [<folder for pictures>] [--branch <pushed branch> | --at <commit>]   a signed-in tester, ready in about 2 minutes: g<n>
 *   walk.mjs do g<n> <<'JS' ... JS       one step on its open page, with t, page, user, open, home, kit and print
 *   walk.mjs stop g<n>
 *
 * Chats on one computer share the numbers g1 to g40, and a number goes on to somebody else once its tester has ended. So `do` and `stop` reach
 * only a tester of the chat that started it, which is kept on this computer alone. Who starts one outside a chat uses it outside a chat.
 *
 * Ready steps, one line each and the same on the laptop and the phone (steps.mjs). They press what a person presses, end when the exchange has
 * it, answer with what it holds, and fail where a button is gone. `{ send: false }` stops at the review and answers with its words.
 *   await t.long('BTC', 1000)              dollars; also t.short; { limit, stop, target, leverage }, stop: false for none
 *   await t.close('BTC')                   { half: true }, { hold: true } holds on the coin's own page, as the phone always does
 *   await t.out(500)   await t.back()      from trading to their wallet, and all of it or an amount back
 *   const h = await t.holdBack('positions')   or 'orders/open', 'balances', …, { fail: 503 } to let it fail; then await h.letGo()
 *   await t.both('/money')                 the room as a picture on the laptop and on the phone
 *   await t.ask('what needs me')           types it into the search and leaves the answer open; also t.safe(8000) in Money
 *   await kit.price('SOL', 144)            only with --own-prices: moves a price, so that a stop goes off, an alert rings, a gain grows
 *   const mm = await kit.metamask()        the real MetaMask beside a page of its own: mm.t, mm.asks(), mm.yes(), mm.no(), mm.lock() (metamask.mjs)
 *   const p = await kit.straight()         a partner that pays shops with dollars straight from a guest's wallet, and what goes wrong there (straight.mjs)
 *   kit.phone()                            what the phone got: kind, title, body, and `quiet` for whoever hides amounts
 *   page.goto(`${kit.TELEGRAM}/practice_bot`)   their chat with our bot, in a pretend Telegram: Start, write, Block. They link it under Notifications
 *
 *   walk.mjs start [<folder>] --on iphone | --on android   the same app, and `t` is a phone that is touched on its glass: Apple's simulator with
 *                                        Safari, Google's emulator with Chrome. Nobody has signed up yet. What `t` can do stands in phone/index.mjs.
 *
 *   walk.mjs run <file.js> [more ...] [--branch <branch>] [--into <folder>]   each file on a machine of its own, all at once
 *
 * WALK_WITHIN=<seconds>: a start that takes longer gives up. WALK_ASK_AT_ONCE=1, for tests: asks for an answer from the first moment on.
 *
 * The pages beside the app (partner desks, payouts, the trader's record) run there as on the beta, on their practice networks. A step opens
 * them under the beta's own addresses, which become names of that machine on the way.
 *
 * The person has allowed trading already, as somebody who used the app before. With --untouched they have only signed up. Their first dollars lie
 * in their own wallet, as the beta gives them to everybody new. They filled in the whole form for signing up. Whoever we send the beta's address
 * passes the login in front of it and never sees that form: `kit.openTester({ size: 'phone', invited: kit.freshTester() })` is one of them, signed out,
 * and the first press that needs an account makes it. Some there still have theirs in Spending:
 * `const old = await kit.another('laptop', 'older', { older: true })` is one of them. Prices are the real
 * market's; with --own-prices they are made up (BTC 60000, ETH 3000, SOL 150) and stand still until a step moves one.
 * With --like-real beside it a stop sent with an order waits until that has filled whole, as on the real exchange, and our service covers the parts.
 *
 * A tester's steps are commits on its own branch walks/<this computer>-<n>, and its answers are artifacts of that run
 * (.github/workflows/walk.yml). Both are public, so a step names nobody and holds nothing private.
 */
import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

const REPO = 'INTAFACED/intafaced';
const HOME = process.env.WALKS_HOME ?? path.join(os.homedir(), '.intafaced', 'walks');
const GIT = path.join(HOME, 'repo.git');
const MOST = 40;
/** The pages beside the app that a walk's machine opens too, each under its own name. */
export const BESIDE = ['desks', 'payouts', 'record'];
/** One of these names, or none where a step puts the address together from pieces. */
const OURS = new RegExp(String.raw`(?<![\w-])(beta|${BESIDE.join('|')}|)(\\?\.)intafaced\\?\.com`, 'g');
const at = (n, ...rest) => path.join(HOME, n, ...rest);
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
const git = async (args, { input, env } = {}) => {
  const run = promisify(execFile)('git', ['-C', GIT, ...args], { maxBuffer: 1 << 26, env: { ...process.env, ...env } });
  if (input !== undefined) run.child.stdin.end(input);
  return (
    await run.catch((e) =>
      Promise.reject(
        new Error(
          String(e.stderr || e.message)
            .trim()
            .slice(-600),
        ),
      ),
    )
  ).stdout.trim();
};

/** Reads GitHub through `gh`, which keeps the login to itself. An answer that didn't change costs nothing of the hourly limit. */
const seen = new Map();
const gh = (args, encoding = 'utf8') =>
  promisify(execFile)('gh', ['api', ...args], { encoding, maxBuffer: 1 << 28 }).catch((e) => ({
    failed: String(e.stderr),
    stdout: e.stdout,
  }));
async function api(route) {
  const known = seen.get(route);
  const r = await gh(['-i', ...(known ? ['-H', `If-None-Match: ${known.etag}`] : []), `repos/${REPO}${route}`]);
  const [, status] = /^HTTP\/\S+ (\d+)/.exec(r.stdout) ?? [];
  if (status === '304') return known.body;
  if (r.failed) throw new Error(`GitHub answered ${status ?? r.failed.trim().slice(0, 200)} to ${route}`);
  const cut = r.stdout.search(/\r?\n\r?\n/);
  const body = JSON.parse(r.stdout.slice(cut));
  seen.set(route, { etag: /^etag: (.+?)\r?$/im.exec(r.stdout.slice(0, cut))?.[1], body });
  return body;
}
/** An artifact's zip, or null while the machine is sending it once more. */
async function zipOf(id) {
  const r = await gh([`repos/${REPO}/actions/artifacts/${id}/zip`], 'buffer');
  if (!r.failed) return r.stdout;
  if (/HTTP 404/.test(r.failed)) return null;
  throw new Error(r.failed.trim().slice(0, 200));
}
const patient = async (ask) => {
  for (let go = 1; ; go++) {
    try {
      return await ask();
    } catch (e) {
      if (go === 5 || /answered 4(?!29)/.test(e.message)) throw e;
      await wait(go * 1500);
    }
  }
};

/** A small copy of the repository for the walks alone: no files, one commit deep. */
async function ready() {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const mine = path.join(HOME, 'name');
  if (!fs.existsSync(mine)) fs.writeFileSync(mine, randomBytes(2).toString('hex'));
  if (fs.existsSync(path.join(GIT, 'HEAD'))) return;
  const tmp = `${GIT}.${process.pid}`;
  fs.mkdirSync(tmp, { recursive: true });
  const sh = (...args) => {
    const r = spawnSync('git', ['-C', tmp, ...args], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr.trim());
  };
  sh('init', '-q', '--bare');
  sh('remote', 'add', 'origin', `https://github.com/${REPO}.git`);
  try {
    fs.renameSync(tmp, GIT);
  } catch {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
const remote = (branch) => `refs/remotes/origin/${branch}`;
const isCommit = (name) => /^[0-9a-f]{40}$/.test(name);
const has = (ref) => git(['rev-parse', '-q', '--verify', ref]).catch(() => null);
/**
 * Each branch's newest commit, or a commit by its id. Fetches at once share the file that says how deep this copy goes: one gets through and
 * the others come again. So the files of one run fetch once together, and a run beside others tries for as long as they may take, not a few times.
 */
const fetching = new Map();
export function fetchRefs(branches) {
  const refs = [...new Set(branches)].map((branch) => (isCommit(branch) ? branch : `+refs/heads/${branch}:${remote(branch)}`));
  const key = refs.join(' ');
  if (!fetching.has(key))
    fetching.set(
      key,
      fetchInTurn(refs).finally(() => fetching.delete(key)),
    );
  return fetching.get(key);
}
async function fetchInTurn(refs) {
  const until = Date.now() + 3 * 60_000;
  for (;;) {
    try {
      return await git(['fetch', '-q', '--depth=1', '--filter=blob:none', '--no-tags', 'origin', ...refs]);
    } catch (e) {
      if (Date.now() > until || !/shallow|lock/.test(e.message)) throw e;
      await wait(200 + Math.random() * 1300);
    }
  }
}

/** What a step may say in public. The addresses of our beta become the walk's own. */
export function toSend(code) {
  if (/[?&]try=/.test(code)) throw new Error('?try= opens a build on our own box. Start the tester with --branch <that branch> instead.');
  const out = code
    .replace(OURS, (_, name, dot) => [name === 'beta' ? 'app' : name, 'local-test', 'invalid'].join(dot))
    .replaceAll(os.homedir(), '/tmp/home');
  const other = /\b(?!app\b)[\w-]+\\?\.intafaced\\?\.com/.exec(out);
  if (other) throw new Error(`${other[0]} runs only on our own box.`);
  const secret = process.env.WALK_PRIVATE && new RegExp(process.env.WALK_PRIVATE, 'iu').exec(out);
  if (secret) throw new Error(`"${secret[0]}" may not go into a public walk. Say it another way.`);
  return out;
}

/** The tree of a walks/ branch: the walk's own files as `tool` has them, START and the step. */
async function commit(files, tool, parent, message, flow = 'walk') {
  const blob = (text) => git(['hash-object', '-w', '--stdin'], { input: text });
  const tree = (lines) => git(['mktree', '--missing'], { input: `${lines.join('\n')}\n` });
  const [walkDir, file] = await Promise.all([
    git(['rev-parse', `${tool}:tooling/walk`]),
    git(['rev-parse', `${tool}:.github/workflows/${flow}.yml`]),
  ]);
  const flows = await tree([`100644 blob ${file}\t${flow}.yml`]);
  const [github, tooling] = [await tree([`040000 tree ${flows}\tworkflows`]), await tree([`040000 tree ${walkDir}\twalk`])];
  const lines = [`040000 tree ${github}\t.github`, `040000 tree ${tooling}\ttooling`];
  for (const [name, text] of Object.entries(files)) lines.push(`100644 blob ${await blob(text)}\t${name}`);
  const who = { GIT_AUTHOR_NAME: 'walk', GIT_AUTHOR_EMAIL: 'walk@local-test.invalid' };
  return git(['commit-tree', await tree(lines), '-p', parent, '-m', message], {
    env: { ...who, GIT_COMMITTER_NAME: who.GIT_AUTHOR_NAME, GIT_COMMITTER_EMAIL: who.GIT_AUTHOR_EMAIL },
  });
}
async function push(sha, branch) {
  await git(['push', '-q', 'origin', `${sha}:refs/heads/${branch}`]);
  await git(['update-ref', remote(branch), sha]);
}

/** The chat this runs in, or null in an ordinary terminal. It stays in tester.json on this computer and never goes into a commit. */
const chat = () => process.env.T3CODE_THREAD_ID || process.env.LC_NITRO_CHAT || process.env.COLUMBIA_CHAT || null;
const FRESH = 'Start a fresh one: node tooling/walk/walk.mjs start';
const save = (n, tester) => fs.writeFileSync(at(n, 'tester.json'), JSON.stringify(tester, null, 2));
/** The tester behind a number, when this chat started it. With `run`, only while the number still stands for that same machine. */
function ours(n, run) {
  const tester = readJson(at(n, 'tester.json'));
  if (!tester) throw new Error(`tester ${n} is not open. ${FRESH}`);
  if ((tester.chat ?? null) !== chat()) throw new Error(`tester ${n} belongs to another chat, and nothing was done to it. ${FRESH}`);
  if (run && tester.run !== run) throw new Error(`tester ${n} has ended, and its number stands for a newer one. ${FRESH}`);
  return tester;
}
/** True while the number is still held by this process. */
const holding = (n) => {
  try {
    return fs.readFileSync(at(n, 'held'), 'utf8') === `${process.pid}`;
  } catch {
    return false;
  }
};

/** The number nobody has used for longest: somebody may still say "stop g1" long after their own g1 has ended. */
export async function claim() {
  const used = (n) => fs.statSync(at(n), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const all = Array.from({ length: MOST }, (_, i) => `g${i + 1}`).map((n) => ({ n, used: used(n) }));
  for (const { n } of all.sort((a, b) => a.used - b.used)) {
    fs.mkdirSync(at(n), { recursive: true, mode: 0o700 });
    const held = at(n, 'held');
    try {
      fs.writeFileSync(held, `${process.pid}`, { flag: 'wx' });
      // From here on the number is this chat's, also before it has a machine.
      save(n, { n, chat: chat() });
      return n;
    } catch {}
    // Held by a tester whose machine has ended, or by a start that never got one.
    const run = readJson(at(n, 'tester.json'))?.run;
    const since = fs.statSync(held).mtimeMs;
    const old = Date.now() - since > 20 * 60_000;
    if (old && (!run || (await patient(() => api(`/actions/runs/${run}`))).status === 'completed')) {
      // Several starts may see the same old one at once. Only the first gets this file, which stands for that one old hold.
      const taken = `taken-${Math.round(since)}`;
      try {
        fs.writeFileSync(at(n, taken), '', { flag: 'wx' });
      } catch {
        continue;
      }
      save(n, { n, chat: chat() });
      fs.writeFileSync(held, `${process.pid}`);
      for (const f of fs.readdirSync(at(n))) if (/^taken-/.test(f) && f !== taken) fs.rmSync(at(n, f), { force: true });
      return n;
    }
  }
  throw new Error(`all ${MOST} testers are taken`);
}

/**
 * How long no answer can be there yet, in milliseconds: the quickest of 38 machines was ready after 59 seconds, and the quickest of 77 steps
 * answered after 6. Every question starts a program on this computer, so none is asked before.
 */
const QUIET = process.env.WALK_ASK_AT_ONCE ? { ready: 0, step: 0 } : { ready: 45_000, step: 3000 };

/** Waits for one answer of the run and puts its pictures into `out`. */
async function answer(run, name, out, { until = Infinity, quiet = 0 } = {}) {
  const since = Date.now();
  const ended = async () => {
    const now = await patient(() => api(`/actions/runs/${run}`));
    if (now.status === 'completed') throw new Error(`the machine has ended (${now.conclusion}): ${now.html_url}`);
  };
  // A machine that was stopped or broke meanwhile is still noticed.
  for (let left; (left = Math.min(quiet, until - since) - (Date.now() - since)) > 0;) {
    await wait(Math.min(left, 10_000));
    if (left > 10_000) await ended();
  }
  for (let i = 0; ; i++) {
    if (Date.now() > until) throw new Error('no machine was ready in time');
    const found = (await patient(() => api(`/actions/runs/${run}/artifacts?per_page=5&name=${name}`))).artifacts?.[0];
    const zip = found && (await patient(() => zipOf(found.id)));
    if (zip) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walk-answer-'));
      try {
        fs.writeFileSync(path.join(dir, 'a.zip'), zip);
        await promisify(execFile)('unzip', ['-q', '-o', '-j', 'a.zip', '-d', 'in'], { cwd: dir });
        const said = readJson(path.join(dir, 'in', 'answer.json'));
        const files = fs.readdirSync(path.join(dir, 'in')).filter((f) => f !== 'answer.json');
        fs.mkdirSync(out, { recursive: true });
        for (const f of files) fs.copyFileSync(path.join(dir, 'in', f), path.join(out, f));
        return { ...said, files };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    // After a quiet time sooner, so that a step sent to a machine that has ended hears it as soon as ever.
    if (i % 6 === (quiet ? 2 : 5)) await ended();
    // Every question is a program of its own on this computer. The longer it takes, the rarer they get: an answer is never seen more than a twentieth late.
    await wait(Math.min(5000, Math.max(name === 'ready' ? 1000 : 300, (Date.now() - since) / 20)));
  }
}

async function start({ out, branch, commit: wanted, untouched, ownPrices, likeReal = false, on = null, first = null, say = console.log }) {
  await ready();
  if (on && !['iphone', 'android'].includes(on)) throw new Error('--on is iphone or android');
  const from = wanted ?? branch ?? 'main';
  if (wanted && !isCommit(wanted)) throw new Error('--at needs a whole commit id');
  const { WALK_TOOL: other } = process.env;
  await fetchRefs(['walks/root', from, ...(other ? [other] : [])]);
  const app = isCommit(from) ? from : await git(['rev-parse', remote(from)]);
  // The walk's files come from the version it walks: main's may already look for the words of a newer screen.
  const tool = other ? await git(['rev-parse', remote(other)]) : app;
  const until = Date.now() + (Number(process.env.WALK_WITHIN) || 30 * 60) * 1000;
  const n = await claim();
  const stillMine = () => {
    if (!holding(n)) throw new Error(`tester ${n} was stopped while it started. ${FRESH}`);
  };
  try {
    const mine = `walks/${fs.readFileSync(path.join(HOME, 'name'), 'utf8')}-${n.slice(1)}${on ? `-${on}` : ''}`;
    const parent = (await has(remote(mine))) ?? (await git(['rev-parse', remote('walks/root')]));
    const files = {
      START: `${JSON.stringify({ app, first: first !== null, untouched, ownPrices, ...(likeReal && { likeReal }), ...(on && { phone: on }), at: new Date().toISOString() })}\n`,
      STEP: first ?? '',
    };
    const flow = on ? 'walk-phone' : 'walk';
    const sha = await commit(files, tool, parent, app, flow);
    stillMine();
    await push(sha, mine);
    let run = null;
    for (let i = 0; !run; i++) {
      if (i > 60) throw new Error('GitHub did not start a machine within a minute');
      await wait(1000);
      run = (await patient(() => api(`/actions/runs?head_sha=${sha}&event=push&per_page=5`))).workflow_runs?.find((r) =>
        /^Walk\b/.test(r.name),
      );
    }
    if (!holding(n)) cancel(run.id);
    stillMine();
    const tester = { n, chat: chat(), run: run.id, link: run.html_url, branch: mine, tip: sha, app, tool, flow, files, out };
    save(n, tester);
    const got = await answer(run.id, 'ready', out, { until, quiet: QUIET.ready });
    if (!got.ok) throw new Error(`${got.said}${got.files.join(' ')}\n${run.html_url}`);
    if (on) {
      say(
        `READY: tester ${n} on a GitHub machine, ${branch ?? 'commit'} ${app.slice(0, 7)}.\n${got.said}Pictures: ${out}. ${run.html_url}`,
      );
      return tester;
    }
    const said = got.said.trim().split('\n');
    const dollars = said.pop();
    say(
      `READY: tester ${n} on a GitHub machine, on ${branch ?? 'commit'} ${app.slice(0, 7)}, a new person with ${dollars} play dollars to trade with and 1,000 in their own wallet. ` +
        `await kit.another('laptop', 'older', { older: true }) is somebody from before, whose 1,000 lie in Spending. ` +
        `The pages beside the app stand there too: ${BESIDE.map((name) => `https://${name}.intafaced.com`).join(', ')} (payouts needs a minute), and \`await kit.clock('<UTC time>')\` moves the machine's clock forward, to see a day end. ` +
        `Next: do ${n}, with await t.snap('name') for a picture (WebP), await t.go('/money') to walk to a room as a person does, by its button (page.goto loads the whole app anew), await t.draws(30) while you judge a motion, and t = await home('phone') for the phone. ` +
        `Ready steps on the real buttons, print what they answer: t.long('BTC', 1000, { limit, stop, target, leverage }) or t.short, t.close('BTC', { half, hold }), t.out(500) and t.back() for money, const h = await t.holdBack('positions', { fail: 503 }) and h.letGo(), t.both('/money') for a picture at both sizes. ` +
        `Between two steps the page stands still. It closes itself after 15 minutes without a step. Pictures: ${out}. ${run.html_url}`,
    );
    if (said.length) say(`The first person didn't get in, which can be a fault of the app:\n${said.join('\n')}`);
    return tester;
  } catch (e) {
    stopOwn(n);
    throw e;
  }
}

/** A picture whose whole path under /tmp stands in the step goes there too, as it would on this computer. */
function putBack(code, files, out) {
  for (const f of files) {
    const where = [...code.matchAll(/\/tmp\/[\w./-]+/g)].map((m) => m[0]).find((p) => path.basename(p) === f);
    if (!where || path.resolve(where) === path.join(out, f)) continue;
    fs.mkdirSync(path.dirname(where), { recursive: true });
    fs.copyFileSync(path.join(out, f), where);
  }
}

async function step(n, code) {
  const sending = toSend(code);
  const { run } = ours(n);
  if (!run || !fs.existsSync(at(n, 'held'))) throw new Error(`tester ${n} is not open. ${FRESH}`);
  let [sha, tester] = [null, null];
  for (let go = 1; !sha; go++) {
    tester = ours(n, run);
    const next = await commit({ ...tester.files, STEP: sending }, tester.tool, tester.tip, 'step', tester.flow);
    // The number may have gone on to somebody else meanwhile, here and below.
    ours(n, run);
    try {
      await push(next, tester.branch);
      sha = next;
    } catch (e) {
      // Another step went in between: this one comes after it.
      if (go === 5 || !/fetch first|non-fast-forward|cannot lock|stale/.test(e.message)) throw e;
      await wait(1500);
    }
  }
  ours(n, run);
  save(n, { ...tester, tip: sha });
  const got = await answer(run, sha.slice(0, 12), tester.out, { quiet: QUIET.step }).catch((e) => {
    if (/has ended/.test(e.message) && readJson(at(n, 'tester.json'))?.run === run) fs.rmSync(at(n, 'held'), { force: true });
    throw e;
  });
  putBack(code, got.files, tester.out);
  return got;
}

/** Nobody waits for the machine to end. One that never hears it ends by itself after 15 minutes without a step. */
function cancel(run) {
  spawn('gh', ['api', '-X', 'POST', `repos/${REPO}/actions/runs/${run}/cancel`], { detached: true, stdio: 'ignore' })
    .on('error', () => {})
    .unref();
}
function stop(n) {
  const { run } = ours(n);
  if (run) cancel(run);
  fs.rmSync(at(n, 'held'), { force: true });
}
/** The same for a tester this process started. If its machine has ended, the number may be somebody else's by now, and so may its machine. */
export function stopOwn(n) {
  if (holding(n)) stop(n);
}

async function runFiles(files, { branch, commit: wanted, untouched, ownPrices, likeReal, on, into }) {
  const codes = files.map((f) => toSend(fs.readFileSync(f, 'utf8')));
  await ready();
  const all = await Promise.all(
    files.map(async (file, i) => {
      const out = path.join(into, path.basename(file).replace(/\.\w+$/, ''));
      try {
        const tester = await start({ out, branch, commit: wanted, untouched, ownPrices, likeReal, on, first: codes[i], say: () => {} });
        const got = await answer(tester.run, tester.tip.slice(0, 12), out).finally(() => stopOwn(tester.n));
        return { file, ...got, link: tester.link, out };
      } catch (e) {
        return { file, ok: false, said: `ERROR ${e.message}\n`, out };
      }
    }),
  );
  for (const r of all)
    console.log(
      `== ${r.ok ? 'DONE' : 'FAILED'} ${r.file} ${r.seconds ? `(${Math.round(r.seconds)} s)` : ''} ${r.link ?? ''} ${r.out}\n${r.said}`,
    );
  return all.every((r) => r.ok);
}

async function main(argv) {
  const take = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? null : argv.splice(i, 2)[1];
  };
  const [branch, commit, into, on] = [take('--branch'), take('--at'), take('--into'), take('--on')];
  const flag = (name) => argv.includes(name) && argv.splice(argv.indexOf(name), 1).length > 0;
  const [untouched, ownPrices, likeReal] = [flag('--untouched'), flag('--own-prices'), flag('--like-real')];
  const [cmd, ...rest] = argv;
  const stamp = () => path.join(HOME, 'pictures', new Date().toISOString().replace(/\W/g, ''));
  if (cmd === 'start')
    return void (await start({ out: path.resolve(rest[0] ?? stamp()), branch, commit, untouched, ownPrices, likeReal, on }));
  if (cmd === 'do' && rest[0]) {
    const got = await step(rest[0], fs.readFileSync(0, 'utf8'));
    return void process.stdout.write(got.said);
  }
  if (cmd === 'stop' && rest[0]) return void (stop(rest[0]), console.log(`tester ${rest[0]} is closed`));
  if (cmd === 'run' && rest.length)
    return void (
      (await runFiles(rest, { branch, commit, untouched, ownPrices, likeReal, on, into: path.resolve(into ?? stamp()) })) ||
      (process.exitCode = 1)
    );
  throw new Error(
    "walk.mjs: start [folder] [--branch b | --at commit] | do g<n> <<'JS' … JS | stop g<n> | run <file.js> … [--branch b] [--into folder] [--own-prices [--like-real]]",
  );
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
