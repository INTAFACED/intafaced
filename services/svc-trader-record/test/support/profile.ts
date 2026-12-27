import { Session } from 'node:inspector/promises';

/** Where the time goes in `work`: self and total, printed. Only on a branch that is never merged. */
export async function profiled(name: string, work: () => unknown): Promise<void> {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 500 });
  await session.post('Profiler.start');
  const began = performance.now();
  await work();
  const ms = performance.now() - began;
  const { profile } = await session.post('Profiler.stop');
  session.disconnect();
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map(profile.nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id] as const)));
  const label = (id: number) => {
    const f = nodes.get(id)!.callFrame;
    return `${f.functionName || '(anon)'} ${f.url.split('/').slice(-2).join('/')}:${f.lineNumber + 1}`;
  };
  const [own, all] = [new Map<string, number>(), new Map<string, number>()];
  const add = (m: Map<string, number>, k: string, d: number) => m.set(k, (m.get(k) ?? 0) + d);
  let sum = 0;
  for (const [i, id] of (profile.samples ?? []).entries()) {
    const d = profile.timeDeltas![i]!;
    sum += d;
    add(own, label(id), d);
    const seen = new Set<string>();
    for (let n: number | undefined = id; n !== undefined; n = parent.get(n)) {
      const l = label(n);
      if (!seen.has(l)) add(all, l, d);
      seen.add(l);
    }
  }
  const top = (m: Map<string, number>, n: number) =>
    [...m]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k, v]) => `PROFILE ${name} ${((100 * v) / sum).toFixed(1).padStart(5)}% ${k}`)
      .join('\n');
  process.stdout.write(`PROFILE ${name} took ${ms.toFixed(0)} ms\nPROFILE ${name} self\n${top(own, 25)}\nPROFILE ${name} total\n${top(all, 45)}\n`);
}
