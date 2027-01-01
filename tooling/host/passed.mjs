// A real server runs only a version of main that passed everything. GitHub's public record says so, read without a key; what can't be
// read counts as not passed. Coming back from the recovery sheet never asks, so that it works on a day GitHub doesn't.
import { APP_REPO, JUDGES, jobsBy, judgesOf, passedAll } from '../ci/passed-all.mjs';
import { building } from '../ci/phase.mjs';

/** Everybody outside is played by this one, so what runs beside it is a rehearsal, also where it is made like production. */
export const PLAYED = 'tooling/launch/stand-in.yml';
export const judged = (as, files) => as !== 'rehearsal' && !files.includes(PLAYED);

/** One page of GitHub's public record. Sixty an hour are free for one address. */
export async function publicly(path) {
  const answer = await fetch(`https://api.github.com/${path}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'host' },
    signal: AbortSignal.timeout(20_000),
  }).catch((err) => {
    throw new Error(`whether a version passed is unread: GitHub can't be reached (${err.cause?.code ?? err.name})`);
  });
  if (!answer.ok) throw new Error(`whether a version passed is unread: GitHub answered ${answer.status} for ${path}`);
  return answer.json();
}

// The copy for testing takes what the beta takes, production only what ended green to the last job.
const how = (as, ask) => ({ jobsOf: jobsBy(ask), early: as === 'copy' && building });

/** Ends in an error unless `sha` may run here. `onMain`: whether main holds it. */
export async function mustHavePassed(sha, { as, onMain, ask = publicly }) {
  if (!onMain(sha)) throw new Error(`${sha.slice(0, 9)} isn't a version of main of ${APP_REPO}, and only those run here`);
  const verdict = await passedAll(sha, await judgesOf(`head_sha=${sha}&per_page=20`, ask), how(as, ask));
  if (!verdict.ok) throw new Error(`this version may not run here: ${verdict.why}`);
  return verdict.why;
}

const LOOKED_AT = 5;
/** Main's newest version that may run here. */
export async function newestPassed({ as, onMain, ask = publicly }) {
  const green = await judgesOf('status=success&per_page=100', ask);
  const [first, ...others] = JUDGES.map((judge) => green[judge]);
  const both = [...first]
    .sort((a, b) => b.run_number - a.run_number)
    .map((run) => run.head_sha)
    .filter((sha, at, all) => all.indexOf(sha) === at && others.every((runs) => runs.some((run) => run.head_sha === sha)));
  let why = 'no version of main passed everything lately';
  for (const sha of both.slice(0, LOOKED_AT)) {
    try {
      await mustHavePassed(sha, { as, onMain, ask });
      return sha;
    } catch (err) {
      why = err.message;
    }
  }
  throw new Error(why);
}
