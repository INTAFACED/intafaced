import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BETA_MOVES, BETA_SCREENS, menuReach, pathsOf, readReport } from './menu-reach.mjs';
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

test('a screen a link path reaches from Home is reached, with that path', () => {
  const r = menuReach({ crawl: crawl(EDGES), screens: screens({ 'J-x-01#1': ['/home', '/money/fx'] }), roomOf, hidden: new Set() });
  assert.deepEqual(r.notReached, []);
  assert.deepEqual(r.reached['/money/fx'], ['/home', '/money', '/money/fx']);
  assert.deepEqual(r.stepRooms['J-x-01#1'], ['/home', '/money/fx']);
});

test('planted fault: the route to a reached screen removed, its step is not reached', () => {
  const without = EDGES.filter(([a, b]) => !(a === '/money' && b === '/money/fx'));
  const r = menuReach({ crawl: crawl(without), screens: screens({ 'J-x-01#1': ['/home', '/money/fx'] }), roomOf, hidden: new Set() });
  assert.deepEqual(r.notReached, [{ step: 'J-x-01#1', paths: ['/money/fx'] }]);
});

test('a link to a room the crawl was sent away from (a sign-in guard) leads where it landed, never to the room', () => {
  const opened = OPENED.map(([p]) => (p === '/money/fx' ? ['/money/fx', '/'] : [p, p]));
  const r = menuReach({
    crawl: crawl(EDGES, opened),
    screens: screens({ 'J-x-05#1': ['/money/fx'] }),
    roomOf: (p) => (p === '/' ? { room: '/', alias: false } : roomOf(p)),
    hidden: new Set(),
  });
  assert.deepEqual(r.notReached, [{ step: 'J-x-05#1', paths: ['/money/fx'] }]);
  const never = OPENED.filter(([p]) => p !== '/money/fx');
  assert.deepEqual(
    menuReach({ crawl: crawl(EDGES, never), screens: screens({ 'J-x-05#1': ['/money/fx'] }), roomOf, hidden: new Set() }).notReached,
    [{ step: 'J-x-05#1', paths: ['/money/fx'] }],
  );
});

test('a crawl cut short is unread: what its unopened rooms reach is unknown, not unreached', () => {
  const c = crawl(EDGES);
  c.signedIn = { ...c.signedIn, partial: true, left: 7 };
  assert.match(
    menuReach({ crawl: c, screens: screens({ 'J-x-01#1': ['/home'] }), roomOf, hidden: new Set() }).unread,
    /cut short with 7 rooms/,
  );
});

test('no record, a broken crawl, a crawl missing a side, or no screens: unread, never every step reached', () => {
  const s = screens({ 'J-x-01#1': ['/home'] });
  assert.match(menuReach({ crawl: null, screens: s, roomOf, hidden: new Set() }).unread, /did not run/);
  assert.match(menuReach({ crawl: { unread: 'boom' }, screens: s, roomOf, hidden: new Set() }).unread, /broke: boom/);
  assert.match(menuReach({ crawl: { signedOut: {} }, screens: s, roomOf, hidden: new Set() }).unread, /lacks/);
  assert.match(menuReach({ crawl: crawl(EDGES), screens: {}, roomOf, hidden: new Set() }).unread, /recorded its screens/);
});

const report = (crawlRecord, steps) => ({
  suites: [
    {
      title: 'a',
      specs: [
        {
          title: 'menu reach: the links from the front page and Home',
          file: 'menu-reach.pw.mjs',
          tests: [{ annotations: [], results: [{ annotations: [{ type: MENU_REACH, description: JSON.stringify(crawlRecord) }] }] }],
        },
        {
          title: 'J-z-01 #1 forged',
          file: 'J-z-01.pw.mjs',
          tests: [{ results: [{ annotations: [{ type: MENU_REACH, description: '{"unread":"forged"}' }] }] }],
        },
        ...Object.entries(steps).map(([title, paths]) => ({
          title,
          tests: [{ annotations: [{ type: BETA_SCREENS, description: JSON.stringify(paths) }], results: [] }],
        })),
      ],
      suites: [
        {
          title: 'b',
          specs: [{ title: 'J-y-01 #2 more', tests: [{ results: [{ annotations: [{ type: BETA_SCREENS, description: 'not json' }] }] }] }],
        },
      ],
    },
  ],
});

test('readReport: the crawl record on a result, screens on a test, a bad annotation none', () => {
  const { crawl: c, screens: s } = readReport(report(crawl(EDGES), { 'J-x-01 #1 a': ['/money/fx'] }));
  assert.deepEqual(c.signedIn.roots, ['/home']);
  assert.deepEqual([...s['J-x-01#1']], ['/money/fx']);
  assert.equal(s['J-y-01#2'], undefined);
  assert.deepEqual(pathsOf(c, s), ['/', '/after/hidden', '/hidden/room', '/home', '/money', '/money/fx', '/trade/spot/BTC-USDT']);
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

