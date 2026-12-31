// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { keeper } from '../../../live/kept.ts';
import { FIRST } from '../chart/first.ts';
import { research } from './asked.ts';
import { asItCame, drop, keepAs, kinds, rename, type SetUp } from './desks.ts';
import { ids } from './layout.ts';
import { Store, withTabs } from './store.ts';

// Two tabs of one browser: each page has its own keeper and its own desks, and only localStorage is the same.
const person = (first: string | null) => {
  let now = first;
  const ears = new Set<() => void>();
  return {
    read: () => now,
    watch: (f: () => void) => (ears.add(f), () => void ears.delete(f)),
    set(next: string | null) {
      now = next;
      for (const tell of ears) tell();
    },
  };
};
const twenty = ['BTC', 'ETH', 'SOL', 'XRP', 'HYPE', 'ZEC'];
const stops: (() => void)[] = [];
const tab = (who = person('ann')) => {
  const kept = keeper(who)<unknown>('desk:boxes', null),
    store = new Store(kinds, kept, undefined, () => twenty, undefined, 'trading', { w: 1432, h: 838 });
  store.face('BTC');
  stops.push(store.listen());
  const room = (on: string) => {
    const one = new Store(kinds, kept, undefined, () => twenty, { on, opener: store });
    stops.push(one.listen());
    return one;
  };
  return Object.assign(store, { room });
};
const saveAs = (s: Store, name: string) => {
  const now = s.read();
  s.commit(keepAs(now.desks, name, now.width, now.desk), 'Saved');
};
const named = (s: Store, name: string): SetUp => s.read().desks.all.find((x) => x.name === name)!;
const own = (s: Store) =>
  s
    .read()
    .desks.all.filter((x) => !x.made)
    .map((x) => x.name);
/** What anybody finds who opens the page now. */
const reload = () => tab();
const kindsOn = (s: Store) => ids(s.read().desk.tree).map((id) => s.read().desk.boxes[id]!.kind);

beforeAll(() => withTabs());
beforeEach(() => localStorage.clear());
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  localStorage.clear();
});

// Catches: Alpha saved in one tab is gone as soon as another tab, which was open before, saves Bravo.
test('a layout saved in one tab stays when another tab saves its own', () => {
  const [a, b] = [tab(), tab()];
  saveAs(a, 'Alpha');
  saveAs(b, 'Bravo');
  expect(own(reload())).toEqual(['Alpha', 'Bravo']);
  expect(own(b)).toEqual(['Alpha', 'Bravo']);
  expect(b.read().setUp.name).toBe('Bravo');
  saveAs(a, 'Third');
  expect(own(reload())).toEqual(['Alpha', 'Bravo', 'Third']);
  const all = reload()
    .read()
    .desks.all.map((s) => s.id);
  expect(new Set(all).size).toBe(all.length);
});

// Catches: Alt and a number, which only opens another desk, writes the whole old list back and takes Alpha with it.
test('to open another desk in one tab erases nothing that was saved in the other', () => {
  const [a, b] = [tab(), tab()];
  saveAs(a, 'Alpha');
  b.open(b.read().desks.all[2]!.id);
  expect(b.read().setUp.id).toBe('focus');
  expect(own(reload())).toEqual(['Alpha']);
});

test('one name given in both tabs makes two layouts with two names', () => {
  const [a, b] = [tab(), tab()];
  saveAs(a, 'Alpha');
  saveAs(b, 'Alpha');
  expect(own(reload())).toEqual(['Alpha', 'Alpha 2']);
  expect(b.read().setUp.name).toBe('Alpha 2');
});

test('to undo a save takes back that one, and never what the other tab saved since', () => {
  const [a, b] = [tab(), tab()];
  b.open('focus');
  b.add('funding');
  saveAs(a, 'Alpha');
  saveAs(b, 'Bravo');
  b.undo();
  expect(own(reload())).toEqual(['Alpha']);
  b.undo();
  expect(own(reload())).toEqual(['Alpha']);
  b.redo();
  b.redo();
  expect(own(reload())).toEqual(['Alpha', 'Bravo']);
});

test('what was deleted, renamed or brought back in one tab stays so after a save in the other', () => {
  const first = tab();
  for (const name of ['Alpha', 'Bravo', 'Third']) saveAs(first, name);
  const [a, b] = [tab(), tab()];
  b.open('trading');
  a.commit(drop(a.read().desks, named(a, 'Alpha').id), 'deleted');
  a.commit(rename(a.read().desks, named(a, 'Bravo').id, 'Renamed'), 'Renamed');
  saveAs(b, 'Fourth');
  const after = reload();
  expect(own(after)).toEqual(['Renamed', 'Third', 'Fourth']);
  expect(after.read().desks.gone.map((s) => s.name)).toEqual(['Alpha']);
  b.back(b.read().desks.gone[0]!.id);
  a.open('focus');
  expect(own(reload()).sort()).toEqual(['Alpha', 'Fourth', 'Renamed', 'Third']);
  expect(reload().read().desks.gone).toEqual([]);
});

test('a deleted layout another tab still stands on comes back only when a hand changes it there', () => {
  const first = tab();
  saveAs(first, 'Alpha');
  const [a, b] = [tab(), tab()];
  a.commit(drop(a.read().desks, named(a, 'Alpha').id), 'deleted');
  b.show('orders1');
  expect(own(reload())).toEqual([]);
  // It stays under their hands until they leave it.
  expect(b.read().setUp.name).toBe('Alpha');
  b.add('funding');
  expect(own(reload())).toEqual(['Alpha']);
  a.open('focus');
  a.commit(drop(a.read().desks, named(a, 'Alpha').id), 'deleted');
  b.open('trading');
  expect(own(b)).toEqual([]);
  expect(own(reload())).toEqual([]);
});

test('two changes to one ready desk both stay, and nothing moves in the tab that did not make them', () => {
  const [a, b] = [tab(), tab()];
  for (const s of [a, b]) s.open('majors');
  a.add('scanner');
  const stood = b.read().desk.tree;
  b.market('chart2', 'GOLD');
  expect(b.read().desk.tree).toEqual(stood);
  const now = reload();
  expect(now.read().setUp.id).toBe('majors');
  expect(kindsOn(now)).toContain('scanner');
  expect(now.read().desk.boxes['chart2']!.market).toBe('GOLD');
  // The other way round: the arrangement comes last.
  a.market('chart3', 'NVDA');
  b.add('exposure');
  const then = reload();
  expect(then.read().desk.boxes['chart3']!.market).toBe('NVDA');
  expect(then.read().desk.boxes['chart2']!.market).toBe('GOLD');
  expect(kindsOn(then)).toContain('exposure');
});

// ---- one chart that both tabs change. It writes all it has each time, as the chart itself does.
const chartIn = (s: Store, id = 'chart1') => ({ ...FIRST, ...(s.read().desk.boxes[id]!.chosen as Partial<typeof FIRST> | undefined) });
const sets = (s: Store, part: Partial<typeof FIRST>, id = 'chart1') =>
  s.set1(id, { chosen: { ...chartIn(s, id), ...part } }, 'Setting', 'choose:' + id);
const study = (key: string, p = [14]) => ({ key, id: key.slice(0, 3), p });
const studies = (s: Store) => chartIn(s).studies.map((u) => u.key);

// Catches: RSI added in one tab is gone as soon as the other one turns the same chart to 5 minutes.
test('what each tab sets on one chart stays, and neither chart turns under a hand', () => {
  const [a, b] = [tab(), tab()],
    began = chartIn(a);
  expect(began.step).not.toBe('5m');
  sets(a, { studies: [study('rsi1')] });
  sets(b, { step: '5m' });
  expect(chartIn(b)).toEqual({ ...began, step: '5m' });
  expect(chartIn(a)).toEqual({ ...began, studies: [study('rsi1')] });
  expect(chartIn(reload())).toEqual({ ...began, step: '5m', studies: [study('rsi1')] });
  sets(a, { style: 'area', vs: ['ETH'] });
  sets(b, { studies: [study('ema1')], vs: ['SOL'] });
  expect(chartIn(reload())).toEqual({ ...began, step: '5m', style: 'area', studies: [study('rsi1'), study('ema1')], vs: ['ETH', 'SOL'] });
});

test('a study taken away or changed in one tab stays so when the other one changes that chart, and Undo takes back its own step alone', () => {
  const first = tab();
  sets(first, { studies: [study('rsi1'), study('ema1')] });
  const [a, b] = [tab(), tab()];
  sets(a, { studies: [study('ema1', [50])] });
  sets(b, { studies: [...chartIn(b).studies, study('atr1')] });
  expect(chartIn(reload()).studies).toEqual([study('ema1', [50]), study('atr1')]);
  b.undo();
  expect(chartIn(reload()).studies).toEqual([study('ema1', [50])]);
  b.redo();
  expect(studies(reload())).toEqual(['ema1', 'atr1']);
  // Both change the same thing: the last hand has it.
  sets(a, { step: '4h' });
  sets(b, { step: '1d' });
  expect(chartIn(reload()).step).toBe('1d');
});

test('a chart turned to another market in one tab keeps the study that the other one added', () => {
  for (const turnsLast of [true, false]) {
    localStorage.clear();
    const [a, b] = [tab(), tab()];
    for (const s of [a, b]) s.open('majors');
    const turn = () => b.market('chart2', 'GOLD'),
      add = () => sets(a, { studies: [study('rsi1')] }, 'chart2');
    for (const does of turnsLast ? [add, turn] : [turn, add]) does();
    const now = reload();
    expect(now.read().desk.boxes['chart2']!.market).toBe('GOLD');
    expect(chartIn(now, 'chart2').studies).toEqual([study('rsi1')]);
  }
});

test('a chart both tabs compare with others keeps four of them, the last ones', () => {
  const [a, b] = [tab(), tab()];
  sets(a, { vs: ['ETH', 'SOL', 'XRP'] });
  sets(b, { vs: ['HYPE', 'ZEC'] });
  expect(chartIn(reload()).vs).toEqual(['SOL', 'XRP', 'HYPE', 'ZEC']);
});

// Catches: the first change undone puts the whole desk back as it came, with what the other tab changed on it since.
test('to undo the first change of a ready desk keeps what the other tab changed on it', () => {
  const [a, b] = [tab(), tab()];
  for (const s of [a, b]) s.open('majors');
  a.add('scanner');
  b.market('chart2', 'GOLD');
  a.undo();
  const now = reload();
  expect(kindsOn(now)).not.toContain('scanner');
  expect(now.read().desk.boxes['chart2']!.market).toBe('GOLD');
  a.redo();
  expect(kindsOn(reload())).toContain('scanner');
  expect(reload().read().desk.boxes['chart2']!.market).toBe('GOLD');
});

test('boxes both tabs add to one desk are all there, one that was closed stays closed, and a pulled edge takes nothing away', () => {
  const [a, b] = [tab(), tab()];
  a.add('scanner');
  a.close(['funding1'], 'Funding');
  b.add('exposure');
  expect(kindsOn(b)).not.toContain('scanner');
  const now = kindsOn(reload());
  expect(now).toEqual(expect.arrayContaining(['scanner', 'exposure', 'chart', 'ticket']));
  expect(now).not.toContain('funding');
  const [c, d] = [tab(), tab()];
  c.add('relative');
  d.stretch('chart1', 'w', 24);
  expect(kindsOn(reload())).toContain('relative');
});

test('a ready desk put back as it came stays so', () => {
  const [a, b] = [tab(), tab()];
  a.add('scanner');
  saveAs(b, 'Bravo');
  const c = tab();
  c.commit(asItCame(c.read().desks, 'trading', c.read().width), 'as it came');
  saveAs(b, 'Third');
  expect(
    reload()
      .read()
      .desks.all.find((s) => s.id === 'trading')!.at,
  ).toEqual({});
});

// Catches: an order somebody is typing in a grouped ticket turns to another market because another tab picked one.
test('the market of a group stays under the hands of a tab, and each tab writes only the group it changed', () => {
  const first = tab();
  first.link('ticket1', 2, 'BTC');
  first.link('chart1', 3, 'BTC');
  const [a, b] = [tab(), tab()];
  a.market('ticket1', 'SOL');
  saveAs(b, 'Bravo');
  expect(b.read().desks.links).toMatchObject({ 2: 'BTC', 3: 'BTC' });
  b.market('chart1', 'ETH');
  expect(b.read().desks.links).toMatchObject({ 2: 'BTC', 3: 'ETH' });
  expect(reload().read().desks.links).toMatchObject({ 2: 'SOL', 3: 'ETH' });
});

test('a desk in its own window hears of a save, and stands as it stood', () => {
  const [a, b] = [tab(), tab()],
    room = b.room('focus');
  saveAs(a, 'Alpha');
  room.add('funding');
  expect(own(b)).toEqual(['Alpha']);
  expect(own(room)).toEqual(['Alpha']);
  expect(b.read().setUp.id).toBe('trading');
  expect(room.read().setUp.id).toBe('focus');
  room.link('ticket1', 2, 'ETH');
  expect(b.read().desks.links[2]).toBe('ETH');
  saveAs(b, 'Bravo');
  expect(own(reload())).toEqual(['Alpha', 'Bravo']);
  expect(room.read().setUp.id).toBe('focus');
  expect(
    reload()
      .read()
      .desks.all.find((s) => s.id === 'focus')!.at,
  ).not.toEqual({});
});

test('another person never gets a layout of the one before, not by a save and not by the way back', () => {
  const who = person('ann'),
    page = tab(who),
    kept = (name: string) => localStorage.getItem(`intafaced.next.${name}.desk:boxes`);
  saveAs(page, 'Alpha');
  page.add('funding');
  const hers = kept('ann');
  who.set(null);
  who.set('ben');
  expect(own(page)).toEqual([]);
  expect(page.read()).toMatchObject({ undo: null, redo: null, turned: null });
  page.undo();
  expect(kept('ben')).toBeNull();
  saveAs(page, 'Bravo');
  expect(kept('ben')).toContain('Bravo');
  expect(kept('ben')).not.toContain('Alpha');
  expect(kept('ann')).toBe(hers);
  who.set('ann');
  expect(own(page)).toEqual(['Alpha']);
});

test('a scan somebody looks at is never written because of another tab', () => {
  const [a, b] = [tab(), tab()];
  b.open('majors');
  research(b, 'Matches', [{ panel: 'chart2', id: 'XRP', chart: {} }]);
  saveAs(a, 'Alpha');
  b.market('chart3', 'GOLD');
  expect(b.read().setUp.id).toBe('scan-view');
  const now = reload().read().desks;
  expect(now.all.some((s) => s.id === 'scan-view')).toBe(false);
  expect(now.on).toBe('majors');
  expect(own(reload())).toEqual(['Alpha']);
});

test('what cannot be read in the browser takes no layout with it', () => {
  const key = 'intafaced.next.ann.desk:boxes',
    a = tab();
  saveAs(a, 'Alpha');
  const b = tab();
  localStorage.setItem(key, '{"v":2,"all":"TEST broken"}');
  saveAs(b, 'Bravo');
  expect(own(reload())).toEqual(['Alpha', 'Bravo']);
  const raw = JSON.parse(localStorage.getItem(key)!) as { all: { name: string; at: unknown }[] };
  raw.all.find((s) => s.name === 'Alpha')!.at = { laptop: 'TEST broken' };
  localStorage.setItem(key, JSON.stringify(raw));
  saveAs(b, 'Third');
  expect(own(reload()).sort()).toEqual(['Alpha', 'Bravo', 'Third']);
});

// ---- a busy tab still reads what was there before the other one wrote
const KEY = 'intafaced.next.ann.desk:boxes';
/** `does` in a tab whose browser process has not yet heard of the last write. */
const late = (old: string | null, does: () => void) => {
  const real = localStorage;
  vi.stubGlobal('localStorage', { getItem: () => old, setItem: (key: string, text: string) => real.setItem(key, text) });
  does();
  vi.unstubAllGlobals();
};
// This page plays every tab, and hears of each write at once. A real tab hears later, so here it hears only what a test tells.
const said = new WeakSet<Event>();
beforeAll(() => window.addEventListener('storage', (e) => said.has(e) || e.stopImmediatePropagation(), true));
const told = (newValue: string | null, key = KEY) => {
  const e = new StorageEvent('storage', { key, newValue });
  said.add(e);
  window.dispatchEvent(e);
};
const here = async () => {
  const s = tab();
  await withTabs();
  await Promise.resolve();
  return s;
};

test('a save that a busy tab wrote over comes back, from the tab that made it', async () => {
  const [a, b] = [await here(), await here()];
  a.open('focus');
  b.open('scalp');
  const old = localStorage.getItem(KEY);
  saveAs(a, 'Alpha');
  late(old, () => b.open('majors'));
  expect(own(reload())).toEqual([]);
  told(localStorage.getItem(KEY));
  expect(own(reload())).toEqual(['Alpha']);
  // Nothing goes back and forth after that.
  const now = localStorage.getItem(KEY);
  told(now);
  expect(localStorage.getItem(KEY)).toBe(now);
});

test('a study that a busy tab wrote over comes back, once, beside what that tab set', async () => {
  const [a, b] = [await here(), await here()];
  sets(a, { style: 'line' });
  const old = localStorage.getItem(KEY);
  sets(a, { studies: [study('rsi1')] });
  late(old, () => sets(b, { step: '5m' }));
  expect(studies(reload())).toEqual([]);
  told(localStorage.getItem(KEY));
  expect(chartIn(reload())).toMatchObject({ step: '5m', style: 'line', studies: [study('rsi1')] });
  const now = localStorage.getItem(KEY);
  told(now);
  expect(localStorage.getItem(KEY)).toBe(now);
});

test('it comes back from the busy tab too, when the one that saved is closed by then', async () => {
  const [a, b] = [await here(), await here()];
  a.open('focus');
  b.open('scalp');
  const old = localStorage.getItem(KEY);
  saveAs(a, 'Alpha');
  const saved = localStorage.getItem(KEY);
  stops[0]!();
  late(old, () => saveAs(b, 'Bravo'));
  expect(own(reload())).toEqual(['Bravo']);
  told(saved);
  expect(own(reload())).toEqual(['Alpha', 'Bravo']);
});

test('a delete that a busy tab wrote over holds, and one that was meant is never taken back', async () => {
  const first = tab();
  saveAs(first, 'Alpha');
  const [a, b] = [await here(), await here()];
  b.open('trading');
  const old = localStorage.getItem(KEY);
  a.commit(drop(a.read().desks, named(a, 'Alpha').id), 'deleted');
  late(old, () => b.open('focus'));
  expect(own(reload())).toEqual(['Alpha']);
  told(localStorage.getItem(KEY));
  expect(own(reload())).toEqual([]);

  saveAs(a, 'Bravo');
  b.open('scalp');
  b.commit(drop(b.read().desks, named(b, 'Bravo').id), 'deleted');
  told(localStorage.getItem(KEY));
  expect(own(reload())).toEqual([]);
});

test('a tab of an older version that writes its old list takes no fresh save with it', async () => {
  const a = await here();
  a.open('focus');
  const { by: _by, ...older } = JSON.parse(localStorage.getItem(KEY)!) as { by: unknown };
  saveAs(a, 'Alpha');
  localStorage.setItem(KEY, JSON.stringify(older));
  told(localStorage.getItem(KEY));
  expect(own(reload())).toEqual(['Alpha']);
});

test('what another person’s tab writes is never mixed with this one’s', async () => {
  const who = person('ann'),
    page = tab(who);
  await withTabs();
  await Promise.resolve();
  saveAs(page, 'Alpha');
  const hers = localStorage.getItem(KEY);
  who.set('ben');
  saveAs(page, 'Bravo');
  const { by: _by, ...older } = JSON.parse(hers!) as { by: unknown };
  told(JSON.stringify(older));
  expect(localStorage.getItem(KEY)).toBe(hers);
  expect(own(page)).toEqual(['Bravo']);
  expect(localStorage.getItem('intafaced.next.ben.desk:boxes')).not.toContain('Alpha');
});

// Catches: the first change right after the page opens, before the file above has come, writes over the other tab.
test('a change before the page knows how to join two lists waits for it, and loses nothing', async () => {
  vi.resetModules();
  const fresh = await import('./store.ts'),
    a = tab(),
    b = new fresh.Store(kinds, keeper(person('ann'))<unknown>('desk:boxes', null), undefined, () => twenty, undefined, 'trading');
  stops.push(b.listen());
  saveAs(a, 'Alpha');
  saveAs(b, 'Bravo');
  expect(own(b)).toEqual(['Bravo']);
  expect(own(reload())).toEqual(['Alpha']);
  await vi.waitFor(() => expect(own(reload())).toEqual(['Alpha', 'Bravo']));
  expect(own(b)).toEqual(['Alpha', 'Bravo']);
});

// Catches: a page that has only just opened deletes a layout, and the tab that saved it a moment ago brings it back.
test('a delete right after the page opens holds', async () => {
  const a = await here();
  saveAs(a, 'Alpha');
  vi.resetModules();
  const fresh = await import('./store.ts'),
    b = new fresh.Store(kinds, keeper(person('ann'))<unknown>('desk:boxes', null), undefined, () => twenty, undefined, 'trading');
  b.commit(drop(b.read().desks, named(b, 'Alpha').id), 'deleted');
  told(localStorage.getItem(KEY));
  expect(own(reload())).toEqual([]);
});

// Catches (#21134): each tab closes another small chart, and what one of them passed over is lost, so the chart both kept changes its market.
test('small charts closed in two tabs leave the last one on its market', () => {
  const [a, b] = [tab(), tab()];
  for (const s of [a, b]) s.open('majors');
  const last = (s: Store) => Object.values(s.read().desk.boxes).flatMap((x) => (x.kind === 'chart' && x.link === 0 ? [x.market] : []));
  expect(last(b)).toEqual(['ETH', 'SOL', 'XRP']);
  a.close(['chart2'], 'Chart');
  b.close(['chart3'], 'Chart');
  const again = reload();
  again.open('majors');
  expect(last(again)).toEqual(['XRP']);
});
