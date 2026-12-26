// Nino's morning, minute by minute: a link made at different times, looked at at different times. No two words may stand on each other.
import { execSync } from 'node:child_process';
import { open, wait } from './lib.mjs';
const size = process.argv[2] ?? 'laptop';
const w = await open(size, 'morning', { timezoneId: 'Asia/Makassar' });
const { p, text, until, ok } = w;
const day = new Date().toISOString().slice(0, 10);
const next = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const jump = (t, d = day) => execSync(`sudo date -u -s "${d} ${t}"`);
const look = async (name) => {
  await p.reload();
  await until('the group', async () => /link made|the day began/.test(await text('.hero')));
  await wait(700);
  const bad = await p.evaluate(() => {
    const seen = [...document.querySelectorAll('.group-room .hero svg text')].filter((t) => t.checkVisibility() && t.textContent.trim());
    const boxes = seen.map((t) => ({ t: t.textContent.trim(), b: t.getBoundingClientRect(), v: t.ownerSVGElement.getBoundingClientRect() }));
    const out = [];
    for (const [i, x] of boxes.entries()) {
      if (x.b.left < x.v.left - 3 || x.b.right > x.v.right + 3) out.push(`cut: ${x.t}`);
      for (const y of boxes.slice(i + 1)) {
        const wide = Math.min(x.b.right, y.b.right) - Math.max(x.b.left, y.b.left);
        const high = Math.min(x.b.bottom, y.b.bottom) - Math.max(x.b.top, y.b.top);
        if (wide > 1 && high > 3) out.push(`“${x.t}” on “${y.t}”`);
      }
    }
    return out;
  });
  ok(`${name}: ${/link made|the day began/.exec(await text('.hero'))[0]}`, bad.length === 0, bad.join(' | '));
  await w.shot(name.replace(/[^a-z0-9]+/gi, '-'));
};
let n = 0;
const link = async (at) => {
  jump(at);
  await p.reload();
  await wait(900);
  await p.getByRole('button', { name: 'Compare', exact: true }).filter({ visible: true }).first().click();
  await wait(300);
  await w.lead(`Group ${++n}`);
};
try {
  await link('22:00:40');
  for (const t of ['22:20:00', '23:00:30', '23:30:00', '23:50:00']) { jump(t); await look(`made 06-00, now ${t.slice(0, 5)}Z`); }
  await link('23:55:00');
  await look('made 07-55, now at once');
  jump('00:20:00', next); await look('made 07-55, now 08-20');
  jump('00:59:00', next); await look('made 07-55, now 08-59');
} catch (e) {
  ok('the walk', false, `${e.stack ?? e} ${await text('.hero')}`);
  await w.shot('error').catch(() => 0);
}
await w.end();
