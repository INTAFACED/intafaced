// Once a second: does the running app still answer, and what does the beta's status file say? One JSON line each.
import fs from 'node:fs';
import path from 'node:path';
const [link, statusFile, assetsDir, out] = process.argv.slice(2);
const old = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
const ask = async (url) => {
  const t = performance.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { accept: '*/*' } });
    const text = await r.text();
    return { code: r.status, ms: Math.round(performance.now() - t), html: /<html/i.test(text) };
  } catch (e) {
    return { code: 0, ms: Math.round(performance.now() - t), err: String(e?.cause?.code ?? e?.name ?? e).slice(0, 40) };
  }
};
for (;;) {
  const at = Date.now();
  let status = {};
  try {
    status = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
  } catch {}
  const chunk = old[Math.floor(Math.random() * old.length)];
  const [page, prices, file] = await Promise.all([
    ask(link),
    ask(`${link}api/v1/venue/tickers`),
    ask(`${link}${path.basename(assetsDir)}/${chunk}`),
  ]);
  // A missing file that answers with the app's page is missing too.
  if (file.html) file.code = 404;
  fs.appendFileSync(
    out,
    `${JSON.stringify({ at, state: status.state, phase: status.phase, sha: status.sha?.slice(0, 9), page, prices, file })}\n`,
  );
  await new Promise((r) => setTimeout(r, Math.max(0, 1000 - (Date.now() - at))));
}
