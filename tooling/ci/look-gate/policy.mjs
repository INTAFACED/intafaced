const BLOCKING_FROM = '2026-11-09';

const KIT_PATHS = [/^packages\/ui\/src\/lit\//, /^packages\/ui\/gallery\//];

const BLOCKING_PATHS = [...KIT_PATHS];

function migratedRoomOf(path, importsLit) {
  const m = /^(apps\/customer\/src\/(?:screens|features)\/[^/]+)\//.exec(path);
  return m && importsLit(m[1]) ? m[1] : null;
}

export function roomName(route) {
  return route === '/'
    ? 'root'
    : route
        .replace(/^\/+/, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-$/, '');
}

export function placeOf(target) {
  if (target.startsWith('kit ')) return { surface: 'kit', room: `kit-${target.slice(4)}` };
  if (target.startsWith('admin /')) return { surface: 'admin', room: `admin-${roomName(target.slice(6))}` };
  if (target.startsWith('/')) return { surface: 'customer', room: roomName(target) };
  const venue = /^venue (?:(signed-out|new-tester|scanner) )?(\/.*)$/.exec(target);
  if (venue)
    return {
      surface: 'customer',
      room: `venue-${venue[1] ? `${venue[1]}-` : ''}${roomName(venue[2])}`,
    };
  return { surface: 'other', room: null };
}

function owns(path, target, importsLit) {
  if (KIT_PATHS.some((re) => re.test(path))) return true;
  const place = placeOf(target);
  if (place.surface === 'other') return true;
  return place.surface === 'customer' && migratedRoomOf(path, importsLit) !== null;
}

export function verdict({ failing, changed, today, importsLit = () => false }) {
  if (failing.length === 0) return { mode: 'pass', blocking: [], rows: [] };
  if (changed === null)
    return today < BLOCKING_FROM
      ? { mode: 'report', why: `report-only until ${BLOCKING_FROM}; the changed paths could not be read`, blocking: [], rows: [] }
      : {
          mode: 'block',
          why: 'the changed paths could not be read, so every failure counts',
          blocking: [],
          rows: [...new Set(failing.map((r) => r.target))],
        };
  const blocking = changed.filter((f) => BLOCKING_PATHS.some((re) => re.test(f)) || migratedRoomOf(f, importsLit));
  const rows = [...new Set(failing.filter((r) => blocking.some((f) => owns(f, r.target, importsLit))).map((r) => r.target))];
  if (today < BLOCKING_FROM) return { mode: 'report', why: `report-only until ${BLOCKING_FROM}`, blocking, rows };
  if (blocking.length === 0) return { mode: 'report', why: 'no blocking path changed', blocking, rows };
  if (rows.length === 0) return { mode: 'report', why: 'no failing row is on a room this pull request changes', blocking, rows };
  return { mode: 'block', blocking, rows };
}

// An id React or a component library generates (`_r_8a_`, `base-ui-_r_7p_`, `:r1:`, `«r2»`) is drawn afresh each
// build; axe names a node by it, so the finding keeps its identity only with that id set aside.
export const GENERATED_ID = String.raw`[:«»]|^(?:base-ui|radix)-|^_r_\w*_$`;
const generated = new RegExp(GENERATED_ID, 'i');
const withoutGeneratedIds = (s) =>
  s
    .replace(/#((?:\\.|[\w«»-])+)/g, (m, id) => (generated.test(id.replace(/\\(.)/g, '$1')) ? '#~' : m))
    .replace(/\[id="([^"]*)"\]/g, (m, id) => (generated.test(id) ? '#~' : m));
const findingKey = (item) => withoutGeneratedIds(String(item)).replace(/\d+(?:\.\d+)?/g, '#');

export function newFindings(before, after) {
  const was = new Map(before.map((r) => [`${r.target}|${r.viewport}`, r.findings ?? {}]));
  const out = [];
  for (const r of after) {
    const old = was.get(`${r.target}|${r.viewport}`) ?? {};
    for (const [kind, items] of Object.entries(r.findings ?? {})) {
      const seen = new Set((old[kind] ?? []).map(findingKey));
      const fresh = items.filter((i) => !/^… # more$/.test(findingKey(i)) && !seen.has(findingKey(i)));
      if (fresh.length) out.push({ target: r.target, viewport: r.viewport, kind, items: fresh });
    }
  }
  return out;
}

export function restoredFindings(fresh, parentRows) {
  const kept = newFindings(
    parentRows,
    fresh.map((f) => ({ target: f.target, viewport: f.viewport, findings: { [f.kind]: f.items } })),
  );
  const left = new Map(kept.map((f) => [`${f.target}|${f.viewport}|${f.kind}`, new Set(f.items)]));
  const restored = fresh.flatMap((f) => {
    const items = f.items.filter((i) => !left.get(`${f.target}|${f.viewport}|${f.kind}`)?.has(i));
    return items.length ? [{ ...f, items }] : [];
  });
  return { kept, restored };
}

export function prVerdict({ fresh, litTargets, today }) {
  const blocking = fresh.filter((f) => litTargets.has(f.target));
  if (blocking.length === 0) return { mode: 'pass', blocking };
  if (today < BLOCKING_FROM) return { mode: 'report', why: `report-only until ${BLOCKING_FROM}`, blocking };
  return { mode: 'block', blocking };
}

function luminance([r, g, b]) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function over([r, g, b, a], [br, bg, bb]) {
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
}

export function minimumFor({ fontSize, fontWeight }) {
  return fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700) ? 3 : 4.5;
}

export function worstContrast(text, pixels) {
  let worst = { ratio: Infinity, at: null };
  const seen = new Set();
  for (let i = 0; i < pixels.length; i += 4) {
    const key = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
    if (seen.has(key)) continue;
    seen.add(key);
    const bg = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const fg = text[3] === undefined || text[3] >= 1 ? text.slice(0, 3) : over(text, bg);
    const ratio = contrast(fg, bg);
    if (ratio < worst.ratio) worst = { ratio, at: bg };
  }
  return worst;
}

export function firstFamily(fontFamily) {
  return (
    String(fontFamily ?? '')
      .split(',')[0]
      ?.trim()
      .replace(/^['"]|['"]$/g, '') ?? ''
  );
}

export function judgeFont({ fontFamily, declared, platform }) {
  const first = firstFamily(fontFamily);
  const known = new Set(declared.map((f) => f.toLowerCase()));
  if (!known.has(first.toLowerCase()))
    return `first family "${first}" is not a web font the kit loads (${[...known].join(', ') || 'none loaded'})`;
  const fallback = platform.filter((p) => !p.isCustomFont && p.glyphCount > 0);
  if (fallback.length > 0)
    return `rendered in ${fallback.map((p) => `${p.familyName} (${p.glyphCount} glyphs)`).join(', ')} instead of ${first}`;
  if (platform.length === 0) return 'no glyphs were rendered';
  return null;
}

export function pixelDiff(a, b, { width, height }, tolerance = 2, mark = null) {
  if (a.length !== b.length || a.length !== width * height * 4) return { sizeChanged: true, differing: width * height };
  let differing = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (
      Math.abs(a[i] - b[i]) > tolerance ||
      Math.abs(a[i + 1] - b[i + 1]) > tolerance ||
      Math.abs(a[i + 2] - b[i + 2]) > tolerance ||
      Math.abs(a[i + 3] - b[i + 3]) > tolerance
    ) {
      differing++;
      if (mark) mark.set([255, 0, 80, 255], i);
    }
  }
  return { sizeChanged: false, differing };
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
