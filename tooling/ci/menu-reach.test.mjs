import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { BETA_MOVES, BETA_SCREENS, menuReach, readReport } from './menu-reach.mjs';
import { MENU_REACH } from '../scripts/menu-crawl.mjs';
import { makeMoves } from '../scripts/journey-moves.mjs';

const ROOMS = {
  '/': '/',
  '/home': '/home',
  '/money': '/money',
  '/money/fx': '/money/fx',
  '/hidden/room': '/hidden/room',
  '/after/hidden': '/after/hidden',
  '/old': '/old',
};
const roomOf = (path) => {
  if (path.startsWith('/trade/spot/')) return { room: '/trade/spot/:pair', alias: false };
  return ROOMS[path] ? { room: ROOMS[path], alias: path === '/old' } : null;
};
const OPENED = ['/', '/home', '/money', '/money/fx', '/trade/spot/BTC-USDT', '/hidden/room', '/after/hidden'].map((p) => [p, p]);
const crawl = (signedIn, opened = OPENED) => ({
  version: 1,
  signedOut: { roots: ['/'], edges: [], opened: [['/', '/']], errors: [] },
  signedIn: { roots: ['/home'], edges: signedIn, opened, errors: [] },
});
const screens = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, new Set(v)]));
const EDGES = [
  ['/home', '/money'],
  ['/money', '/money/fx'],
  ['/money', '/trade/spot/BTC-USDT'],
  ['/home', '/hidden/room'],
  ['/hidden/room', '/after/hidden'],
];

test('a room that sent the crawl elsewhere signed out and signed in only forwards (/register), as an alias does', () => {
  const rooms = { ...ROOMS, '/register': '/register', '/trade/futures': '/trade/futures' };
  const of = (p) => (rooms[p] ? { room: rooms[p], alias: false } : roomOf(p));
  const forwarding = (signedOutLanded, signedInLanded) => ({
    version: 1,
    signedOut: {
      roots: ['/', '/register'],
      edges: [['/', '/register']],
      opened: [
        ['/', '/'],
        ['/register', signedOutLanded],
        ['/trade/futures', '/trade/futures'],
      ],
      errors: [],
    },
    signedIn: { roots: ['/home'], edges: EDGES, opened: [...OPENED, ['/register', signedInLanded]], errors: [] },
  });
  const s = screens({ 'J-identity-04#8': ['/register', '/trade/futures', '/home'] });
  const r = menuReach({ crawl: forwarding('/trade/futures', '/home'), screens: s, roomOf: of, hidden: new Set() });
  assert.deepEqual(r.notReached, []);
  assert.deepEqual(r.stepRooms['J-identity-04#8'], ['/home', '/trade/futures']);
  const guard = forwarding('/trade/futures', '/register');
  guard.signedOut.roots = ['/'];
  guard.signedOut.edges = [['/', '/trade/futures']];
  assert.deepEqual(menuReach({ crawl: guard, screens: s, roomOf: of, hidden: new Set() }).notReached, [
    { step: 'J-identity-04#8', paths: ['/register'] },
  ]);
  const oneSide = forwarding('/trade/futures', '/home');
  oneSide.signedIn.opened = OPENED;
  assert.deepEqual(menuReach({ crawl: oneSide, screens: s, roomOf: of, hidden: new Set() }).notReached, [
    { step: 'J-identity-04#8', paths: ['/register'] },
  ]);
});

const AGENT = '/agents/0f9a7c';
const roomOfAgents = (path) => {
  if (path === '/agents' || path === '/agents/new' || path === '/unreached' || path === '/unreached/next')
    return { room: path, alias: false };
  if (path.startsWith('/agents/')) return { room: '/agents/:agentId', alias: false };
  return roomOf(path);
};
const AGENT_EDGES = [...EDGES, ['/home', '/agents'], ['/agents', '/agents/new']];
const AGENT_OPENED = [...OPENED, ['/agents', '/agents'], ['/agents/new', '/agents/new']];
const agents = (moves, hidden = new Set(), shown = { 'J-agents-02#1': [AGENT] }) =>
  menuReach({ crawl: crawl(AGENT_EDGES, AGENT_OPENED), screens: screens(shown), moves, roomOf: roomOfAgents, hidden });

test('known-good: an in-app move from a reached room reaches a record’s own room, with that path', () => {
  assert.deepEqual(agents([]).notReached, [{ step: 'J-agents-02#1', paths: [AGENT] }], 'the crawl alone: no link to it');
  const r = agents([['/agents/new', AGENT]]);
  assert.deepEqual(r.notReached, []);
  assert.deepEqual(r.reached['/agents/:agentId'], ['/home', '/agents', '/agents/new', AGENT]);
  assert.deepEqual(agents([['/agents/new', AGENT]], new Set(), { 'J-agents-08#3': ['/agents/77aa'] }).notReached, []);
});

test('planted fault: a move from a room no path reaches leaves both unreached', () => {
  const r = agents([['/unreached', '/unreached/next']], new Set(), { 'J-x-01#1': ['/unreached', '/unreached/next'] });
  assert.deepEqual(r.notReached, [{ step: 'J-x-01#1', paths: ['/unreached', '/unreached/next'] }]);
  assert.deepEqual(agents([['/unreached', AGENT]]).notReached, [{ step: 'J-agents-02#1', paths: [AGENT] }]);
});

test('planted fault: a move through a room the beta hides is dropped, at either end', () => {
  const hidden = new Set(['/hidden/room']);
  assert.deepEqual(agents([['/hidden/room', AGENT]], hidden).notReached, [{ step: 'J-agents-02#1', paths: [AGENT] }]);
  const r = agents(
    [
      ['/agents/new', '/hidden/room'],
      ['/hidden/room', AGENT],
    ],
    hidden,
  );
  assert.equal(r.reached['/hidden/room'], undefined);
  assert.deepEqual(r.notReached, [{ step: 'J-agents-02#1', paths: [AGENT] }]);
  assert.deepEqual(agents([['/hidden/room', AGENT]]).notReached, []);
});

const movesReport = (steps) => ({
  suites: [
    {
      title: 'a',
      specs: [
        {
          title: 'menu reach: the links from the front page and Home',
          file: 'menu-reach.pw.mjs',
          ok: true,
          tests: [
            {
              status: 'expected',
              annotations: [{ type: BETA_MOVES, description: JSON.stringify([['/hidden/room', AGENT]]) }],
              results: [{ annotations: [{ type: MENU_REACH, description: JSON.stringify(crawl(AGENT_EDGES, AGENT_OPENED)) }] }],
            },
          ],
        },
        ...steps.map(({ title, status = 'expected', ok = status === 'expected', shown, moves }) => ({
          title,
          ok,
          tests: [
            {
              status,
              annotations: [
                { type: BETA_SCREENS, description: JSON.stringify(shown) },
                ...(moves ? [{ type: BETA_MOVES, description: typeof moves === 'string' ? moves : JSON.stringify(moves) }] : []),
              ],
              results: [],
            },
          ],
        })),
      ],
    },
  ],
});

test('readReport: moves only from steps that passed first time, never from the crawl, a bad annotation none', () => {
  const { moves } = readReport(
    movesReport([
      { title: 'J-agents-02 #1 a', shown: [AGENT], moves: [['/agents/new', AGENT]] },
      { title: 'J-agents-02 #2 again', shown: [AGENT], moves: [['/agents/new', AGENT]] },
      { title: 'J-agents-03 #1 failed', status: 'unexpected', shown: [], moves: [['/agents', '/unreached']] },
      { title: 'J-agents-03 #2 flaky', status: 'flaky', shown: [], moves: [['/agents', '/unreached/next']] },
      { title: 'J-agents-03 #3 ok but not', ok: false, status: 'expected', shown: [], moves: [['/agents', '/x']] },
      { title: 'J-agents-04 #1 junk', shown: [], moves: 'not json' },
      { title: 'J-agents-04 #2 odd', shown: [], moves: [['/a'], ['/a', 7], ['http://x.test/a', '/b'], 'x'] },
      { title: 'J-agents-04 setup', shown: [], moves: [['/agents', '/y']] },
    ]),
  );
  assert.deepEqual(moves, [['/agents/new', AGENT]]);
});

test('planted fault: a step that failed made its move, and the room stays unreached', () => {
  const read = readReport(
    movesReport([
      { title: 'J-agents-02 #1 shows', shown: [AGENT] },
      { title: 'J-agents-02 #2 fails', status: 'unexpected', shown: [AGENT], moves: [['/agents/new', AGENT]] },
    ]),
  );
  assert.deepEqual(read.moves, []);
  const r = menuReach({ ...read, roomOf: roomOfAgents, hidden: new Set() });
  assert.deepEqual(
    r.notReached.map((x) => x.step),
    ['J-agents-02#1', 'J-agents-02#2'],
  );
});

function drivenPage() {
  const page = new EventEmitter();
  let url = 'about:blank';
  const main = { url: () => url };
  const nav = (next) => ((url = new URL(next, 'http://127.0.0.1:5173').href), page.emit('framenavigated', main));
  page.mainFrame = () => main;
  page.url = () => url;
  page.goto = async (next) => nav(next);
  page.app = nav;
  return page;
}

test('planted fault: a room entered by page.goto, recorded by journey.mjs’s recorder, stays unreached; a click reaches it', async () => {
  const recorder = makeMoves((u) => new URL(u).port === '5173');
  const run = async (drive) => {
    const page = drivenPage();
    recorder.watch(page);
    const seen = recorder.begin();
    await drive(page);
    const note = recorder.end(seen);
    const report = movesReport([{ title: 'J-agents-02 #1 opens it', shown: [AGENT] }]);
    if (note) report.suites[0].specs[1].tests[0].annotations.push(note);
    return menuReach({ ...readReport(report), roomOf: roomOfAgents, hidden: new Set() });
  };
  const typed = await run(async (page) => {
    await page.goto('/agents/new');
    await page.goto(AGENT);
  });
  assert.deepEqual(typed.notReached, [{ step: 'J-agents-02#1', paths: [AGENT] }]);
  const clicked = await run(async (page) => {
    await page.goto('/agents/new');
    page.app(AGENT);
  });
  assert.deepEqual(clicked.notReached, []);
});

test('the CLI reads the moves, counts them, and passes their paths to the beta rule', () => {
  const dir = mkdtempSync(join(tmpdir(), 'menu-reach-moves-'));
  writeFileSync(
    join(dir, 'report.json'),
    JSON.stringify(
      movesReport([
        { title: 'J-agents-02 #1 a', shown: [AGENT], moves: [['/agents/new', AGENT]] },
        { title: 'J-agents-02 #2 b', shown: ['/agents/hidden-one'], moves: [['/agents/new', '/agents/hidden-one']] },
      ]),
    ),
  );
  writeFileSync(
    join(dir, 'rule.mjs'),
    "import { readFileSync } from 'node:fs'; const p = JSON.parse(readFileSync(0, 'utf8')); process.stdout.write(JSON.stringify({ hidden: p.filter((x) => x.includes('hidden')) }));\n",
  );
  writeFileSync(
    join(dir, 'routes.mjs'),
    "export const findRoom = (p) => (['/', '/home', '/agents', '/agents/new'].includes(p) ? { path: p } : p.startsWith('/agents/') ? { path: '/agents/:agentId' } : undefined);\n",
  );
  const cli = fileURLToPath(new URL('./menu-reach.mjs', import.meta.url));
  execFileSync(
    process.execPath,
    [
      cli,
      '--report',
      join(dir, 'report.json'),
      '--out',
      join(dir, 'out.json'),
      '--beta-rule',
      join(dir, 'rule.mjs'),
      '--routes',
      join(dir, 'routes.mjs'),
    ],
    { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '' } },
  );
  const out = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'));
  assert.equal(out.moves, 2);
  assert.deepEqual(out.notReached, []);
  assert.deepEqual(out.reached['/agents/:agentId'], ['/home', '/agents', '/agents/new', AGENT]);
});
