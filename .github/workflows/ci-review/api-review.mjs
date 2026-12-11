#!/usr/bin/env node
// The CI reviewer on a Claude API key (project-state#4724; a copy of project-state's .github/workflows/pr-review/api-review.mjs
// that also takes the look gate's stream input, --input-format and --output-format stream-json): the subscription plans' monthly API credit pays only for the raw
// Messages API (`claude -p` and the Agent SDK answered "Credit balance is too low" on it, 11 Dec 2026, #4716), so this
// runs the same review as the pinned CLI's `-p` call: the model and effort, the brief on stdin, Read, Grep and Glob over
// the --add-dir folders alone with the CLI's denies (.git, .env files, /proc, $RUNNER_TEMP), the turn and budget caps,
// and the answer in the --json-schema. It writes the CLI's `--output-format json` result line, so the step reads it
// unchanged. No tool runs or writes anything. The key is ANTHROPIC_API_KEY in this process's environment; it is never
// printed. Node built-ins only.
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { request } from 'node:https';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// Per million tokens (project-state tooling/board/cost.mjs PRICE): a 5-minute cache write, as the CLI is told to use.
const PRICE = { 'claude-opus-5-5': { input: 4, write5m: 5, read: 0.2, output: 20 } };
const MAX_LINES = 2000;
const MAX_LINE = 2000;
const MAX_OUT = 30000;
const MAX_FILE = 1 << 20;
// ripgrep's names for the common types, as the CLI's Grep reads `type`.
const TYPES = {
  js: ['js', 'mjs', 'cjs', 'jsx'],
  ts: ['ts', 'tsx', 'mts', 'cts'],
  md: ['md', 'markdown'],
  yaml: ['yml', 'yaml'],
  sh: ['sh', 'bash'],
  rust: ['rs'],
  py: ['py'],
};

export function parseArgs(argv) {
  const o = { addDirs: [], prompt: '', stream: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === '--model') o.model = v();
    else if (a === '--effort') o.effort = v();
    else if (a === '--add-dir') o.addDirs.push(v());
    else if (a === '--append-system-prompt') o.append = v();
    else if (a === '--max-turns') o.maxTurns = Number(v());
    else if (a === '--max-budget-usd') o.maxBudget = Number(v());
    else if (a === '--json-schema') o.schema = JSON.parse(v());
    else if (a === '--input-format' || a === '--output-format') {
      const f = v();
      if (f !== 'stream-json' && f !== 'json' && f !== 'text') throw new Error(a + ' ' + f);
      if (a === '--input-format') o.stream = f === 'stream-json';
    } else if (a.startsWith('--')) throw new Error('unknown flag ' + a);
    else o.prompt = a;
  }
  for (const k of ['model', 'effort', 'maxTurns', 'maxBudget', 'schema'])
    if (o[k] === undefined || Number.isNaN(o[k])) throw new Error('missing --' + k);
  if (!o.addDirs.length) throw new Error('missing --add-dir');
  return o;
}

/** A glob (`*`, `**`, `?`, `{a,b}`) as a regular expression over a path with / separators. */
export function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{' && glob.indexOf('}', i) < 0)
      re += '\\{'; // unclosed: a literal brace
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      re +=
        '(?:' +
        glob
          .slice(i + 1, end)
          .split(',')
          .map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*'))
          .join('|') +
        ')';
      i = end;
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

/** The folders the tools may read, and the CLI's denies; a path is checked after its symlinks resolve. */
export function confine(addDirs, runnerTemp) {
  const roots = addDirs.map((d) => realpathSync(d));
  const temp = runnerTemp
    ? (() => {
        try {
          return realpathSync(runnerTemp);
        } catch {
          return resolve(runnerTemp);
        }
      })()
    : null;
  const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
  return (p) => {
    if (!isAbsolute(p)) throw new Error('the path must be absolute: ' + p);
    let real;
    try {
      real = realpathSync(p);
    } catch {
      throw new Error('no such file or folder: ' + p);
    }
    const root = roots.find((r) => inside(real, r));
    if (!root) throw new Error('refused: outside the folders you may read: ' + p);
    if ((temp && inside(real, temp)) || inside(real, '/proc')) throw new Error('refused: ' + p);
    const parts = relative(root, real).split(sep);
    if (parts.includes('.git') || basename(real).startsWith('.env')) throw new Error('refused: ' + p);
    return real;
  };
}

function* walk(dir, check) {
  let names;
  try {
    names = readdirSync(dir).sort();
  } catch {
    return;
  }
  for (const n of names) {
    if (n === '.git' || n === 'node_modules') continue;
    const p = join(dir, n);
    let st;
    try {
      st = lstatSync(p);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) {
      try {
        check(p);
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) continue;
    }
    if (st.isDirectory()) yield* walk(p, check);
    else if (st.isFile() && !n.startsWith('.env')) yield p;
  }
}

function text(p) {
  if (statSync(p).size > MAX_FILE) return null;
  const b = readFileSync(p);
  return b.includes(0) ? null : b.toString('utf8');
}

const cut = (s) => (s.length > MAX_OUT ? s.slice(0, MAX_OUT) + '\n[cut at ' + MAX_OUT + ' characters]' : s);

export function tools(check) {
  const read = ({ file_path, offset = 1, limit = MAX_LINES }) => {
    const p = check(file_path);
    if (statSync(p).isDirectory()) throw new Error(file_path + ' is a folder: use Glob');
    const ext = p.split('.').pop().toLowerCase();
    const media = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext];
    if (media) return [{ type: 'image', source: { type: 'base64', media_type: media, data: readFileSync(p).toString('base64') } }];
    const t = text(p);
    if (t === null) throw new Error(file_path + ' is binary or over 1 MB');
    const lines = t.split('\n');
    const from = Math.max(1, offset);
    const shown = lines
      .slice(from - 1, from - 1 + limit)
      .map((l, i) => String(from + i).padStart(6) + '\t' + (l.length > MAX_LINE ? l.slice(0, MAX_LINE) + ' [line cut]' : l));
    return (
      cut(shown.join('\n') || '(empty file)') +
      (from - 1 + limit < lines.length ? '\n[' + lines.length + ' lines in all: read on with offset]' : '')
    );
  };
  const files = (path, glob) => {
    const base = check(path);
    if (statSync(base).isFile()) return [base];
    const re = glob ? globRe(glob.includes('/') ? glob : '**/' + glob) : null;
    return [...walk(base, check)].filter((f) => !re || re.test(relative(base, f).split(sep).join('/')));
  };
  const glob = ({ pattern, path }) => {
    const base = path ?? check.root;
    const found = files(base, pattern);
    return found.length
      ? found.slice(0, 200).join('\n') + (found.length > 200 ? '\n[' + found.length + ' files: first 200 shown]' : '')
      : 'No files found';
  };
  const grep = (a) => {
    const flags = a['-i'] ? 'i' : '';
    const re = new RegExp(a.pattern, flags);
    const mode = a.output_mode ?? 'files_with_matches';
    const ctx = a['-C'] ?? 0;
    const before = a['-B'] ?? ctx;
    const after = a['-A'] ?? ctx;
    const out = [];
    const head = a.head_limit > 0 ? a.head_limit : a.head_limit === 0 ? Infinity : 250; // 0: no limit, as the CLI's Grep
    for (const f of files(a.path ?? check.root, a.glob)) {
      if (a.type && !(TYPES[a.type] ?? [a.type]).some((x) => f.endsWith('.' + x))) continue;
      const t = text(f);
      if (t === null) continue;
      if (mode === 'files_with_matches') {
        if (t.split('\n').some((l) => re.test(l))) out.push(f);
      } else {
        const lines = t.split('\n');
        const hits = lines.map((l, i) => (re.test(l) ? i : -1)).filter((i) => i >= 0);
        if (!hits.length) continue;
        if (mode === 'count') {
          out.push(f + ':' + hits.length);
          continue;
        }
        const keep = new Set();
        for (const h of hits) for (let i = Math.max(0, h - before); i <= Math.min(lines.length - 1, h + after); i++) keep.add(i);
        for (const i of [...keep].sort((x, y) => x - y))
          out.push(f + ':' + (a['-n'] === false ? '' : i + 1 + ':') + lines[i].slice(0, MAX_LINE));
      }
      if (out.length >= head) break;
    }
    return out.length ? cut(out.slice(0, head).join('\n')) : 'No matches found';
  };
  return { Read: read, Grep: grep, Glob: glob };
}

const str = (d) => ({ type: 'string', description: d });
const int = (d) => ({ type: 'integer', description: d });
export const TOOL_DEFS = [
  {
    name: 'Read',
    description: 'Reads a file by its absolute path. Lines come numbered (cat -n). Up to 2000 lines from offset; pictures come as images.',
    input_schema: {
      type: 'object',
      properties: { file_path: str('The absolute path'), offset: int('First line, from 1'), limit: int('How many lines') },
      required: ['file_path'],
    },
  },
  {
    name: 'Grep',
    description: 'Searches file contents, line by line, with a JavaScript regular expression under path (default the repository).',
    input_schema: {
      type: 'object',
      properties: {
        pattern: str('The regular expression'),
        path: str('An absolute file or folder'),
        glob: str('Only files matching this glob, as "*.ts" or "src/**/*.mjs"'),
        type: str('Only files with this extension, as "ts"'),
        output_mode: { type: 'string', enum: ['content', 'files_with_matches', 'count'], description: 'Default files_with_matches' },
        '-i': { type: 'boolean' },
        '-n': { type: 'boolean', description: 'Line numbers in content mode (default true)' },
        '-A': int('Lines after'),
        '-B': int('Lines before'),
        '-C': int('Lines around'),
        head_limit: int('At most this many lines or files (default 250)'),
      },
      required: ['pattern'],
    },
  },
  {
    name: 'Glob',
    description: 'Lists files matching a glob, as "**/*.ts", under path (default the repository).',
    input_schema: { type: 'object', properties: { pattern: str('The glob'), path: str('An absolute folder') }, required: ['pattern'] },
  },
];

/** One request; an overload, a rate limit, a server error or a dropped connection is asked again twice, 20 s and 60 s on. */
async function post(body, key, base, waits = [20000, 60000]) {
  for (let i = 0; ; i++) {
    let r;
    try {
      r = await once(body, key, base);
    } catch (e) {
      if (i >= waits.length) throw e;
    }
    if ((r && !(r.status === 429 || r.status >= 500)) || i >= waits.length) return r;
    await new Promise((ok) => setTimeout(ok, waits[i]));
  }
}

function once(body, key, base) {
  const url = new URL('/v1/messages', base || 'https://api.anthropic.com');
  return new Promise((ok, fail) => {
    const req = request(
      url,
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21' } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = JSON.parse(raw);
          } catch {
            json = { error: { message: raw.slice(0, 300) } };
          }
          ok({ status: res.statusCode, json });
        });
      },
    );
    req.on('error', fail);
    req.end(JSON.stringify(body));
  });
}

/** The input: the prompt as text, or the stream input's user message lines (ci-review.mjs streamInput), their blocks, pictures among them, as they are. */
export function readInput(raw, stream) {
  if (!stream) return raw;
  return raw
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l))
    .flatMap((m) => (m.type === 'user' ? m.message.content : []));
}

export async function review(o, input, { key, base, runnerTemp, send = post }) {
  const check = confine(o.addDirs, runnerTemp);
  check.root = o.addDirs[0];
  const run = tools(check);
  const price = PRICE[o.model];
  const use = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0 };
  const result = (subtype, extra) => ({
    type: 'result',
    subtype,
    is_error: subtype !== 'success',
    num_turns: turns,
    total_cost_usd: use.costUSD,
    usage: {
      input_tokens: use.inputTokens,
      output_tokens: use.outputTokens,
      cache_read_input_tokens: use.cacheReadInputTokens,
      cache_creation_input_tokens: use.cacheCreationInputTokens,
      speed: 'standard',
    },
    modelUsage: use.inputTokens + use.outputTokens ? { [o.model]: use } : {},
    ...extra,
  });
  const system =
    'You are a code reviewer running headless in CI, with no person to ask. Read the input, use your tools to read what it reaches, then give your answer in the required JSON form.' +
    (o.append ? '\n\n' + o.append : '');
  const given = Array.isArray(input)
    ? [...input.map((b) => ({ ...b })), ...(o.prompt ? [{ type: 'text', text: o.prompt }] : [])]
    : [{ type: 'text', text: [input, o.prompt].filter(Boolean).join('\n\n') }];
  const messages = [{ role: 'user', content: given }];
  let turns = 0;
  while (true) {
    if (turns >= o.maxTurns) return result('error_max_turns', { result: 'Reached the maximum number of turns (' + o.maxTurns + ')' });
    turns++;
    // One cache point, on the newest message: each call reads the one before it.
    for (const m of messages) for (const b of m.content) delete b.cache_control;
    messages.at(-1).content.at(-1).cache_control = { type: 'ephemeral' };
    const { status, json } = await send(
      {
        model: o.model,
        max_tokens: 32000,
        system,
        messages,
        tools: TOOL_DEFS,
        output_config: { effort: o.effort, format: { type: 'json_schema', schema: o.schema } },
      },
      key,
      base,
    );
    if (status !== 200)
      return result('error_during_execution', { result: 'API Error: ' + status + ' ' + (json?.error?.message ?? 'no message') });
    const u = json.usage ?? {};
    use.inputTokens += u.input_tokens ?? 0;
    use.outputTokens += u.output_tokens ?? 0;
    use.cacheReadInputTokens += u.cache_read_input_tokens ?? 0;
    use.cacheCreationInputTokens += u.cache_creation_input_tokens ?? 0;
    if (price)
      use.costUSD =
        (use.inputTokens * price.input +
          use.outputTokens * price.output +
          use.cacheReadInputTokens * price.read +
          use.cacheCreationInputTokens * price.write5m) /
        1e6;
    messages.push({ role: 'assistant', content: json.content });
    if (json.stop_reason !== 'tool_use') {
      const said = json.content
        .filter((b) => b.type === 'text')
        .map((b) => b.text)
        .join('');
      if (json.stop_reason !== 'end_turn') return result('error_during_execution', { result: 'stopped on ' + json.stop_reason });
      try {
        return result('success', { result: said, structured_output: JSON.parse(said) });
      } catch {
        return result('error_during_execution', { result: 'the answer is not JSON: ' + said.slice(0, 300) });
      }
    }
    if (use.costUSD > o.maxBudget) return result('error_max_budget_usd', { result: 'Exceeded the budget of $' + o.maxBudget });
    const answers = [];
    for (const b of json.content.filter((x) => x.type === 'tool_use')) {
      try {
        if (!run[b.name]) throw new Error('no tool named ' + b.name);
        const out = run[b.name](b.input ?? {});
        answers.push({ type: 'tool_result', tool_use_id: b.id, content: out });
      } catch (e) {
        answers.push({ type: 'tool_result', tool_use_id: b.id, content: String(e.message), is_error: true });
      }
    }
    messages.push({ role: 'user', content: answers });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const o = parseArgs(process.argv.slice(2));
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    console.error('no ANTHROPIC_API_KEY');
    process.exit(1);
  }
  let r;
  try {
    r = await review(o, readInput(readFileSync(0, 'utf8'), o.stream), {
      key,
      base: process.env.ANTHROPIC_BASE_URL,
      runnerTemp: process.env.RUNNER_TEMP,
    });
  } catch (e) {
    r = {
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      result: String(e?.message ?? e).replaceAll(key, '***'),
      modelUsage: {},
    };
  }
  process.stdout.write(JSON.stringify(r) + '\n');
  process.exit(r.is_error ? 1 : 0);
}
