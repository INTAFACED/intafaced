/**
 * What each question was answered with, for the replay (project-state#5648).
 *
 * The app puts many reads into one `/api/v1/together` and groups them by the moment, so a replayed page never asks in the
 * same groups. It is told that this door is closed, asks one by one (apps/customer/src/shared/together.ts) and gets the
 * recorded answer to that question whose asking lies nearest, no earlier than it came back.
 */
import { ALLOWLISTED_QUERY_KEYS, TOGETHER_PATH, questionOf } from './beta-rewind-scrub.mjs';

/** The reads the app may put together. */
const TOGETHER_READ_RE = /^\/api\/(?:v1\/venue|trade\/trpc)\/(?!.*\/(?:stream|file)$)/;
/** A tRPC address asks several things at once; any other asks one. */
export const partsOf = (path) => {
  const [, door, names] = /^(\/api\/[a-z0-9-]+\/trpc\/)([^/]+)$/.exec(path) ?? [];
  return door ? names.split(',').map((name) => door + name) : [path];
};
const STARS_QUESTION = questionOf(
  '/api/identity/trpc/preferences.get?input=' + encodeURIComponent(JSON.stringify({ namespace: 'trade.watchlists' })),
  [],
);

/** An unchanged answer (304) is the last full one with its new times. Runs in the replayed page too, so it leans on nothing here. */
export function withTimes(path, body, asOf, reportedAt) {
  const inTrpc = path.startsWith('/api/trade/trpc/');
  const data = inTrpc ? body?.result?.data : body;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return body;
  const patched = { ...data, ...(asOf && 'asOf' in data ? { asOf } : {}), ...(reportedAt && 'reportedAt' in data ? { reportedAt } : {}) };
  return inTrpc ? { ...body, result: { ...body.result, data: patched } } : patched;
}

/** A chart that came back as its last bar alone, put onto the one before it as the app does; undefined if they don't fit. */
function withLastBar(before, { rowCount, candleEnd }) {
  const rows = before?.value;
  if (!Array.isArray(rows) || rows.length !== rowCount || !Array.isArray(candleEnd?.value) || candleEnd.value.length !== 1)
    return undefined;
  return { ...candleEnd, value: [...rows.slice(0, -1), candleEnd.value[0]] };
}

const FIGURES = '/api/v1/venue/market-figures';
/**
 * The figures of every market, where the page was sent only those that moved (`withMovedFigures`, packages/contracts/src/trade-venue-door.ts).
 * So the replayed page gets all of them, whatever it holds. Undefined where they don't follow on the ones before.
 */
function withAllFigures(before, body) {
  if (!body || body.since === null) return body;
  if (!before || before.version !== body.since) return undefined;
  const { count, fields: old } = before.value;
  const fields = { ...old };
  for (const [way, { skip, values }] of Object.entries(body.value)) {
    if (!Object.hasOwn(old, way)) return undefined;
    const of = old[way].of ?? Array.from({ length: count }, (_, i) => (old[way].values.length === 1 ? 0 : i));
    const rows = of.map((at) => (at === null ? null : old[way].values[at]));
    const has = of.map((at, i) => (at === null ? null : i));
    let at = -1;
    for (const [i, over] of skip.entries()) {
      at += over + 1;
      if (at >= count) return undefined;
      rows[at] = values[i];
      has[at] = at;
    }
    fields[way] = { values: rows, of: has };
  }
  return { ...body, since: null, value: { count, fields } };
}

/**
 * `{ bodies, questions, rids, unkept }`: every answer of the tape by its question, the requests it stands in for, and what
 * was answered without the tape holding with what. Null for a tape without any question's parameters: those replay in their
 * recorded order.
 */
export function buildAnswers(events) {
  const asksKnown = (ev) =>
    ev.kind === 'http.start' ? Object.keys(ev.query ?? {}).length > 0 : ev.kind === 'http.body' && (ev.body?.questions || ev.body?.stars);
  if (!events.some(asksKnown)) return null;
  const starts = new Map();
  const last = new Map();
  const bodies = [];
  const questions = {};
  const rids = {};
  const unkept = new Set();
  const keep = (asked, start, ev, answer) => {
    const figures = asked.split(' ')[0] === FIGURES;
    const question = figures ? asked.replace(/ since=\S+/, '') : asked;
    const kept = { askedMs: start.tMs, cameMs: ev.tMs, status: answer.status ?? 200 };
    if (answer.error) kept.error = answer.error;
    else if (kept.status === 304) {
      Object.assign(kept, { status: 200, asOf: answer.asOf, reportedAt: answer.reportedAt, body: last.get(question) });
    } else {
      const before = bodies[last.get(question)];
      const full = figures && kept.status === 200 ? withAllFigures(before, answer.body) : answer.body;
      const body = answer.candleEnd ? withLastBar(before, answer) : full;
      if (body === undefined || body === null) return void (questions[question] ??= []).push(kept);
      kept.body = bodies.push(body) - 1;
      if (kept.status === 200) last.set(question, kept.body);
    }
    (questions[question] ??= []).push(kept);
  };
  for (const ev of events) {
    if (ev.kind === 'http.start') {
      starts.set(ev.rid, ev);
      if (ev.method === 'GET' && ev.path.split('?')[0] === TOGETHER_PATH) rids[ev.rid] = 'together';
    }
    const start = starts.get(ev.rid);
    if (!start || start.method !== 'GET' || (ev.kind !== 'http.body' && ev.kind !== 'http.error')) continue;
    if (rids[ev.rid] === 'together') {
      if (!Array.isArray(ev.body?.questions)) continue;
      rids[ev.rid] = 'known';
      ev.body.questions.forEach((question, i) => {
        if (typeof question === 'string' && typeof ev.body.answers?.[i]?.status === 'number') keep(question, start, ev, ev.body.answers[i]);
      });
    } else if (TOGETHER_READ_RE.test(start.path)) {
      const query = new URLSearchParams(start.query ?? {}).toString();
      rids[ev.rid] = 'known';
      keep(questionOf(query ? `${start.path}?${query}` : start.path, [...ALLOWLISTED_QUERY_KEYS]), start, ev, ev);
    } else if (ev.kind === 'http.body' && ev.body?.stars) {
      rids[ev.rid] = 'unkept';
      for (const part of partsOf(start.path)) unkept.add(part);
      keep(STARS_QUESTION, start, ev, { status: 200, body: { result: { data: ev.body.stars } } });
    } else if (ev.kind === 'http.body' && ev.body === undefined && !ev.error && ev.status >= 200 && ev.status < 300 && ev.status !== 204) {
      rids[ev.rid] = 'unkept';
      for (const part of partsOf(start.path)) unkept.add(part);
    }
  }
  // Of what came before the window, only the newest can still stand on the page.
  const used = [];
  for (const [question, all] of Object.entries(questions)) {
    const from = all.findIndex((answer) => answer.cameMs >= 0);
    questions[question] = all.slice(Math.max(0, (from < 0 ? all.length : from) - 1));
    for (const answer of questions[question]) if (answer.body !== undefined) answer.body = used.push(bodies[answer.body]) - 1;
  }
  return { bodies: used, questions, rids, unkept: [...unkept] };
}
