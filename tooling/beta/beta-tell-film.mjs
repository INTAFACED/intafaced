/**
 * A recording of somebody's screen as something an agent reads: one picture for each sentence they said, and one wherever the screen changed a lot.
 * beta-tell.mjs runs this beside the words. Free tools, on this machine, one at a time.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** The machine's own, not one that waits in a queue: this process is at the lowest priority already. */
const tool = (name) => (fs.existsSync(`/usr/bin/${name}`) ? `/usr/bin/${name}` : name);
/** What somebody uploads may name other files or addresses. Only the file itself is read. */
const only = (file) => ['-protocol_whitelist', 'file', '-f', /\.(?:webm|mkv)$/.test(file) ? 'matroska' : 'mov', '-i', `file:${file}`];
const run = (name, args, more = {}) => {
  const r = spawnSync(tool(name), ['-v', 'error', ...args], {
    timeout: 60 * 60_000,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...more,
  });
  if (r.error) throw r.error;
  return r;
};

export const hasSound = (file) =>
  run('ffprobe', ['-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', ...only(file)])
    .stdout.toString()
    .trim() !== '';
/** In seconds. 0: the file doesn't say. */
export const lengthOf = (file) =>
  Number(
    run('ffprobe', ['-show_entries', 'format=duration', '-of', 'csv=p=0', ...only(file)])
      .stdout.toString()
      .trim(),
  ) || 0;

/** For one that doesn't say: when its last picture or sound begins. */
export const countedLength = (file) =>
  Number(
    run('ffprobe', ['-show_entries', 'packet=pts_time', '-of', 'csv=p=0', ...only(file)])
      .stdout.toString()
      .split('\n')
      .reduce((last, row) => Math.max(last, Number.parseFloat(row) || 0), 0),
  );

/** A browser writes a recording without its length or an index. The same pictures and sound, with both, so that a moment can be found in it. */
export function seekable(file) {
  if (!/\.(?:webm|mkv)$/.test(file) || lengthOf(file)) return;
  const next = path.join(path.dirname(file), `.whole-${process.pid}${path.extname(file)}`);
  try {
    const r = run('ffmpeg', ['-err_detect', 'ignore_err', ...only(file), '-map', '0', '-c', 'copy', '-y', next]);
    // The one that came stays unless nothing of it is missing in the new one.
    if (r.status === 0 && lengthOf(next) && fs.statSync(next).size > fs.statSync(file).size * 0.97) {
      fs.chmodSync(next, 0o600);
      fs.renameSync(next, file);
    }
  } finally {
    fs.rmSync(next, { force: true });
  }
}

/**
 * The sound from `from` on, `long` seconds of it, as the speech model reads it. Where the file has none (a microphone that came late, a laptop that held its
 * breath) there is silence, so that each word keeps its minute.
 */
export function soundOf(file, { from, long, into }) {
  const shape = ['-vn', '-af', 'aresample=16000:async=1:first_pts=0,apad', '-ac', '1', '-t', String(long), '-c:a', 'pcm_s16le'];
  run('ffmpeg', ['-err_detect', 'ignore_err', '-ss', String(from), ...only(file), ...shape, '-y', into]);
  if (!fs.statSync(into, { throwIfNoEntry: false })?.size) throw new Error('no sound could be read from it');
  fs.chmodSync(into, 0o600);
}

const SMALL = [64, 40];
/** Twice a second, how much of the screen is another one than in the picture kept last. Prices and a pointer are little, another page is much. */
export function changesIn(frames, { each = 0.5, much = 0.22, apart = 1.5 } = {}) {
  const size = SMALL[0] * SMALL[1],
    out = [];
  const differs = (a, b) => {
    let n = 0;
    for (let i = 0; i < size; i++) if (Math.abs(frames[a * size + i] - frames[b * size + i]) > 14) n++;
    return n / size;
  };
  let kept = 0;
  for (let n = 1; n * size < frames.length; n++) {
    if (differs(kept, n) < much) continue;
    // Still on its way: the picture is taken once it stands.
    const next = (n + 1) * size < frames.length ? differs(n, n + 1) : 0;
    if (next >= much) continue;
    kept = n;
    const at = n * each;
    if (at - (out.at(-1) ?? -apart) >= apart) out.push(at);
  }
  return out;
}

const MOST = 250;
/**
 * Pictures in `into`, named by their moment: {at: [{at, file, for}]}. `for`: the sentence it belongs to; without one the screen changed there. A long
 * recording comes in portions: `long` seconds from `from` on, after the pictures it has (`had`).
 */
export function stillsOf(file, { said = [], into, from = 0, long, had = [] }) {
  const frames = run('ffmpeg', [
    ...(from ? ['-ss', String(from)] : []),
    ...(long ? ['-t', String(long)] : []),
    ...only(file),
    '-an',
    '-vf',
    `fps=2,scale=${SMALL[0]}:${SMALL[1]}:flags=area,format=gray`,
    '-f',
    'rawvideo',
    '-',
  ]).stdout;
  const many = Math.floor(frames.length / (SMALL[0] * SMALL[1]));
  if (!many) throw new Error('no picture could be read from it');
  const end = from + many / 2;
  // A moment after they began to say it: then they are there, and point at it.
  const moments = said.map((s, i) => ({ at: Math.min(s.at + 1, (said[i + 1]?.at ?? Infinity) - 0.1, end - 0.3), for: s.at }));
  const near = (at) => moments.some((m) => Math.abs(m.at - at) < 1);
  for (const at of [...(from ? [] : [0.2]), ...changesIn(frames).map((one) => from + one)]) if (!near(at) && at < end) moments.push({ at });
  moments.sort((a, b) => a.at - b.at);
  if (!had.length) fs.rmSync(into, { recursive: true, force: true });
  fs.mkdirSync(into, { recursive: true, mode: 0o700 });
  const out = [];
  for (const m of moments.slice(0, MOST)) {
    const at = Math.max(0, m.at),
      s = Math.floor(m.for ?? at);
    let name = `${Math.floor(s / 60)}-${String(s % 60).padStart(2, '0')}`;
    while ([...had, ...out].some((one) => one.file === `${name}.webp`)) name += 'b';
    const to = path.join(into, `${name}.webp`);
    run('ffmpeg', ['-ss', at.toFixed(2), ...only(file), '-frames:v', '1', '-vf', "scale='min(iw,2560)':-2", '-quality', '82', '-y', to]);
    if (!fs.existsSync(to)) continue;
    fs.chmodSync(to, 0o600);
    out.push({ at: Math.round(at * 10) / 10, file: `${name}.webp`, ...(m.for === undefined ? {} : { for: m.for }) });
  }
  return { at: [...had, ...out] };
}
