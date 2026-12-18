import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESK, KINDS, MOVES, bodyOf, classify, closeOf, kindOf } from './classify.mjs';

const kind = (src) => kindOf(bodyOf(src, 0));

test('a load, a sync, a reset, a derived value and an action, each by its own text', () => {
  assert.equal(
    kind(
      'useEffect(() => { const c = new AbortController(); void api.call(X, {}, { signal: c.signal }).then(setData); return () => c.abort(); }, [id]);',
    ),
    'load',
  );
  assert.equal(
    kind("useEffect(() => { window.addEventListener('saved', on); return () => window.removeEventListener('saved', on); }, []);"),
    'sync',
  );
  assert.equal(kind('useEffect(() => { const t = setInterval(reload, 5000); return () => clearInterval(t); }, [reload]);'), 'sync');
  assert.equal(kind("useEffect(() => { setQuery(''); setPage(0); }, [tab]);"), 'reset');
  assert.equal(kind('useEffect(() => { if (ready) setLast(ready); }, [ready]);'), 'derived');
  assert.equal(
    kind("useEffect(() => { if (team.resource.status === 'ready') setShown(team.resource.data); }, [team.resource]);"),
    'derived',
  );
  assert.equal(kind('useEffect(() => { if (runsVersion > 0) onRun?.(); }, [runsVersion, onRun]);'), 'action');
  assert.equal(kind("useEffect(() => { if (mode === 'studio') writeDraft(userId, draft); }, [mode, userId, draft]);"), 'action');
  assert.equal(kind('useEffect(() => ref.current?.focus(), [open]);'), 'sync');
  assert.equal(kind('useEffect(effect, [x]);'), 'action');
});

test('the callback is read whole past brackets in strings and nested calls', () => {
  assert.equal(bodyOf("useEffect(() => { f(')'); g({ a: [1] }); }, [a]);", 0), "f(')'); g({ a: [1] });");
  assert.equal(bodyOf('useLayoutEffect(function () { h(); }, []);', 0), 'h();');
});

test('every kind has its move, and the desk is kept apart', () => {
  for (const k of KINDS) assert.ok(MOVES[k]);
  assert.ok(DESK.test('apps/customer/src/features/trade/screen/Desk.tsx'));
  assert.ok(DESK.test('apps/customer/src/features/watchlists/x.tsx'));
  assert.ok(DESK.test('apps/customer/src/features/charts/screen/x.tsx'));
  assert.ok(!DESK.test('apps/customer/src/features/pay/x.tsx'));
  const file = 'apps/customer/src/features/pay/x.tsx';
  const text = 'export function X() {\n  useEffect(() => { setOpen(false); }, [id]);\n}\n';
  assert.deepEqual(
    classify([{ file, line: 2, column: 3 }], () => text).map((r) => [r.kind, r.desk]),
    [['reset', false]],
  );
});

test('a bracket closes past strings, templates, comments and regex literals', () => {
  const t = "f(a, '(', `${g(')')}`, /\\)(/, // )\n b /* ) */)";
  assert.equal(closeOf(t, 1), t.length);
});
