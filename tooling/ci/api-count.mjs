const state = { calls: 0, remaining: null, armed: false };

export function countLine({ calls, remaining }, argv = process.argv) {
  if (!calls) return null;
  const script = String(argv[1] ?? 'node').replace(/^.*?(?=tooling\/)/, '');
  const args = argv
    .slice(2)
    .filter((a) => a.length <= 40 && !a.includes('/'))
    .slice(0, 4)
    .join(' ');
  const left = remaining === null ? '' : ` (budget remaining ${remaining} at the last answer)`;
  return `GitHub API calls by ${script}${args ? ` ${args}` : ''}: ${calls}${left}`;
}

export function countCall(res) {
  state.calls++;
  const left = res?.headers?.get?.('x-ratelimit-remaining');
  if (left != null && left !== '') state.remaining = Number(left);
  if (state.armed) return;
  state.armed = true;
  process.on('exit', () => {
    const line = countLine(state);
    if (line) process.stderr.write(`${line}\n`);
  });
}

export const counted = () => ({ ...state });

export function fetchFailure(path, e) {
  const where = ` on GET ${String(path).split('?')[0]}`;
  if (e?.message?.includes(where)) return e.message;
  const cause = e?.cause;
  const why = [cause?.code, cause?.message ?? (e?.name === 'TimeoutError' ? 'no answer within the time limit' : null)]
    .filter(Boolean)
    .join(' ');
  return `${e?.message ?? 'fetch failed'}${where}${why ? `: ${why}` : ''}`;
}
