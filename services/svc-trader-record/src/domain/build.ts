import { createHash, randomUUID } from 'node:crypto';
import type { FailureCode, FileFormat, RecordResult } from '@intafaced/trader-record-contract';
import type { App } from '../app.js';
import { csvOf } from '../files/csv.js';
import { pdfOf } from '../files/pdf.js';
import { seal, sha256 } from '../files/sign.js';
import { signedBy, type SignedBy } from '../files/signed-by.js';
import { ticks } from '../clock.js';
import { StoppedError, VenueError } from '../errors.js';
import { stopPoint } from '../stop-point.js';
import { forgottenBy, isUndecided, loadEvents, Stakes, takeBack } from '../store/load.js';
import { forgetReading, savedReading, saveReading, type Look, type Reading } from '../store/readings.js';
import { identifyApps, knownApps } from '../venue/apps.js';
import { ON, readBeginnings, readNewFills, readNewFunding, readNewLedger, type Reach } from '../venue/read.js';
import { takeSnapshot, type Snapshot } from '../venue/snapshot.js';
import type { Beside, Reader, Together } from '../venue/client.js';
import { Replay } from '../venue/replay.js';
import type { Markets } from '../venue/markets.js';
import { Lookups, lookUpBridge, readSigned, readStaking, readTwapOrders } from '../venue/proofs.js';
import { endOf } from './end.js';
import { withSignedApps } from './fees.js';
import { atTime } from './evidence.js';
import { beginningsOf, LISTS_OF_MARKETS, lookOf, lookupsOf, type Read } from './pace.js';
import { describe } from './result.js';
import { heldOf, knownLengths, sizeOf, type Held } from './size.js';
import { ZERO } from '../money.js';
import { judgeWith, type Question, type Verdict } from './verdict.js';
import { sure } from '@intafaced/feature-kit';

const HOUR = 3_600_000;
/** Looks at a difference that is new, or that changes from one look to the next: together some three minutes. */
const LOOKS = 7;
/**
 * More of them, once: when it all fits and only a second answer is needed, or when a row from a bad answer has just stopped to count. That
 * alone takes some two minutes, and what is found then has to be found twice.
 */
const MORE_LOOKS = 3;
const CHUNK = 1_000;
const FIRST_LOOK: Look = {
  look: 1,
  looks: LOOKS,
  restarts: 0,
  wasOpen: false,
  reach: ON,
  first: null,
  last: null,
  notBefore: -Infinity,
  isSecond: false,
};

/** One reading, for every record that asks for this address from this day on and is not finished. Who asks meanwhile gets the same. */
export interface Job {
  /** One of its records, for the log: an address does not belong there. */
  readonly id: string;
  readonly address: string;
  readonly askedFrom: number | null;
  /** One of those who asked, as a mark that says nothing else. */
  readonly caller: string;
}

/** What all records of one reading have in common. */
export const readingOf = (address: string, askedFrom: number | null): string => `${address} ${askedFrom ?? -1}`;

/** Why a record could not be made at all. */
export class Failure extends Error {
  constructor(
    readonly code: FailureCode,
    message: string,
  ) {
    super(message);
  }
}

/** Reads everything new about an address. Safe to stop and repeat anywhere. `until` is by the venue's clock, or not known yet. */
export async function readAccount(
  app: App,
  {
    venue,
    address,
    until,
    step = async () => undefined,
    reach = ON,
    done = 0,
    read = async () => undefined,
  }: {
    venue: Reader;
    address: string;
    until: number;
    step?: (text: string) => Promise<void> | undefined;
    reach?: Reach | undefined;
    /** So many of the lists were read before. */
    done?: number | undefined;
    /** Told of each list that has come to its end. */
    read?: ((lists: number) => Promise<void>) | undefined;
  },
): Promise<void> {
  const lists = [
    ['reading deposits and transfers', readNewLedger],
    ['reading funding', readNewFunding],
    ['reading trades', readNewFills],
  ] as const;
  for (const [i, [says, readNew]] of lists.entries()) {
    if (i < done) continue;
    await step(says);
    await readNew(app.sql, { venue, address, until, reach });
    await read(i + 1);
  }
  await app.sql`UPDATE accounts SET last_read_at = now() WHERE address = ${address}`;
}

/**
 * Makes the record, or goes on with it: what a restart or a bad moment of the exchange has interrupted begins where it was. What has come to
 * its end, or is not wanted any more, leaves nothing to go on from.
 */
export async function buildRecord(app: App, job: Job, signal?: AbortSignal): Promise<void> {
  try {
    await makeRecord(app, job, signal);
  } catch (err) {
    if (!(err instanceof VenueError)) await forgetReading(app.sql, job);
    throw err;
  }
}
async function makeRecord(app: App, job: Job, signal: AbortSignal | undefined): Promise<void> {
  const { sql } = app;
  const reading = readingOf(job.address, job.askedFrom);
  const venue = app.venue.for(job.caller, (points) => app.pace.paid(reading, points), signal);
  app.pace.begins(reading);
  const step = async (text: string): Promise<void> => {
    await sql`UPDATE records SET step = ${text}
      WHERE state = 'reading' AND address = ${job.address} AND COALESCE(asked_from_ms, -1) = ${job.askedFrom ?? -1}`;
  };
  // Where this first reading ends does not matter: what is missing up to the snapshot is read after it.
  const clock = await app.venue.now(job.caller);
  const saved = await savedReading(sql, job);
  let known: Reading | null = saved;
  const keep = async (now: Reading): Promise<void> => {
    known = now;
    await saveReading(sql, job, now);
    stopPoint('reading.saved');
  };
  const isResumed = saved !== null;
  // Meanwhile the exchange may have forgotten more, and the record would say that it is less. So the first of two answers has to come again too.
  if (saved?.isOld === true)
    await keep({
      ...saved,
      begins: await readBeginnings(sql, venue, job.address),
      look: saved.look && { ...saved.look, first: null, isSecond: false },
    });
  if (known === null) {
    await step('reading trades');
    await takeBack(sql, job.address);
    const begins = await readBeginnings(sql, venue, job.address);
    // Once here and once at every look: a file for somebody new needs one look only, and one empty answer must not decide what was staked.
    const staked = await readStaking(venue, job.address);
    await keep({ lists: 0, begins, stakes: staked.map((row) => ({ row, lacked: null })), look: null });
  }
  if (sure(known).look === null) {
    const { lists: done } = sure(known);
    const read = (lists: number): Promise<void> => keep({ ...sure(known), lists });
    await readAccount(app, { venue, address: job.address, until: clock, step, done, read });
    await step('looking up apps');
    await identifyApps(sql, { venue, address: job.address, now: clock, warn: (message) => app.log.warn({ record: job.id }, message) });
    await keep({ ...sure(known), look: FIRST_LOOK });
  }
  const held = await heldOf(app, job.address);
  if (isResumed) knownLengths(held, job.address, (request, rows) => app.venue.learn(request, rows));
  const { verdict, readAt, markets, isForgotten } = await check(app, {
    venue,
    job,
    held,
    reading: sure(known),
    isResumed,
    keep,
    step,
    signal,
  });
  const label = (coin: string): string => markets.label(coin);
  await step('writing the record');
  const apps = await knownApps(sql);
  const { signer } = app;
  const { result: described, rows } = describe({
    verdict,
    readAt,
    askedFrom: job.askedFrom,
    isMadeUp: app.settings.isMadeUp,
    isTestKey: signer?.test === true,
    ourFee: app.settings.ourFee,
    apps,
    label,
    isForgotten,
  });
  const counted = { ...described, events: rows.length };
  const contentHash = createHash('sha256')
    .update(JSON.stringify([job.address, counted, rows]))
    .digest('hex');

  const files: { format: FileFormat; bytes: Buffer }[] = [];
  let by: SignedBy | null = null;
  // The only place a signature is made, and `signable` means that every check agrees.
  const signed = verdict.signable && signer !== null;
  if (signed) {
    by = signedBy(signer, app.publicUrl);
    const csv = seal(csvOf(job.address, { result: counted, rows, by }), 'csv', signer);
    const pdf = seal(pdfOf(job.address, { result: counted, rows, csvSha256: sha256(csv), by }), 'pdf', signer);
    files.push({ format: 'csv', bytes: csv }, { format: 'pdf', bytes: pdf });
  } else
    files.push(
      { format: 'csv', bytes: csvOf(job.address, { result: counted, rows, by: null }) },
      { format: 'pdf', bytes: pdfOf(job.address, { result: counted, rows, csvSha256: null, by: null }) },
    );
  const result: RecordResult = {
    ...counted,
    signedBy: by?.says ?? null,
    files: signed ? files.map((f) => ({ format: f.format, sha256: sha256(f.bytes), bytes: f.bytes.length, keyId: signer.keyId })) : [],
    overviews: signed ? [] : files.map((f) => ({ format: f.format, bytes: f.bytes.length })),
    noFile: signed
      ? null
      : verdict.signable
        ? { code: 'trader_record.signing_key_unset', says: 'This service has no signing key, so it gives out no signed files.' }
        : { code: 'trader_record.not_signable', says: 'Something is missing, or could not be checked. So there is no signed file.' },
  };
  stopPoint('record.built');
  const content = randomUUID();
  // All of it or nothing: a record is never ready without its rows and files.
  await sql.begin(async (tx) => {
    await tx`INSERT INTO contents (id) VALUES (${content})`;
    for (let at = 0; at < rows.length; at += CHUNK)
      await tx`INSERT INTO record_events ${tx(rows.slice(at, at + CHUNK).map((e) => ({ content_id: content, seq: e.seq, event: tx.json(e) })))}`;
    for (const f of files)
      await tx`INSERT INTO record_files (content_id, format, bytes, sha256, key_id)
        VALUES (${content}, ${f.format}, ${f.bytes}, ${sha256(f.bytes)}, ${signed ? signer.keyId : null})`;
    await tx`UPDATE records SET state = 'ready', step = 'ready', finished_at = now(), from_ms = ${verdict.from}, to_ms = ${verdict.end.t},
      content_hash = ${contentHash}, content_id = ${content}, result = ${tx.json(result)}
      WHERE state = 'reading' AND address = ${job.address} AND COALESCE(asked_from_ms, -1) = ${job.askedFrom ?? -1}`;
    await forgetReading(tx, job);
    // Whoever wanted it can have deleted it meanwhile. Then none of it is kept.
    const [wanted] = await tx`SELECT id FROM records WHERE content_id = ${content} LIMIT 1`;
    if (wanted === undefined) throw new StoppedError('nobody wants this record any more');
  });
  stopPoint('record.stored');
}

/**
 * Takes the venue's own figures and holds ours against them. The venue has many servers, and some are seconds or minutes behind: a trade
 * can be in one answer and not yet in the next. So before a "no" we look again, further back each time, until two looks say the same.
 *
 * There are three ways to end without a signature, and they are not the same:
 * - what the venue lists has a gap or contradicts itself: the person gets the overview, with what is wrong;
 * - its answers still changed at the last look: that says nothing about this address, and asking again later will do;
 * - there was more to look up than one record may cost: asking again goes on where this stopped.
 *
 * Before every look everything the ones before it have left behind is stored, and during it every
 * answer. So an interrupted one goes on where it was, and no other is made again.
 */
async function check(
  app: App,
  {
    venue: exchange,
    job,
    held,
    reading: { begins, stakes, ...known },
    isResumed,
    keep,
    step,
    signal,
  }: {
    venue: Reader & Together & Beside;
    job: Job;
    held: Held;
    reading: Reading;
    isResumed: boolean;
    keep: (reading: Reading) => Promise<void>;
    step: (text: string) => Promise<void>;
    signal: AbortSignal | undefined;
  },
) {
  const reading = readingOf(job.address, job.askedFrom);
  const warn = (message: string): void => app.log.warn({ record: job.id }, message);
  const replay = new Replay(app.sql, job, (points) => app.pace.paid(reading, points));
  const venue = replay.over(exchange);
  // Two answers count as two only so long apart: two minutes, and the seventh look comes after two and a half.
  const apartMs = 40 * app.settings.recheckMs;
  const lookups = new Lookups(app.sql, venue, { address: job.address, shared: app.prices, apartMs });
  const staking = new Stakes(apartMs, ticks, stakes);
  let { first, last, reach, restarts, looks, wasOpen } = known.look ?? FIRST_LOOK;
  let { look, notBefore, isSecond } = known.look ?? FIRST_LOOK;
  let begun = begins;
  /** What the next look asks, and for how long it waits before. */
  const ahead = (waitMs: number, more: readonly Read[] = []): void => {
    const size = sizeOf(held, reach);
    app.pace.expects(reading, [...(isSecond ? beginningsOf(size, app.pace.room) : []), ...more, ...lookOf(size, app.pace.room)], waitMs);
  };
  /** The next look, and not before `ms` have passed. */
  const lookAgain = async (ms: number, second = false): Promise<void> => {
    look++;
    [notBefore, isSecond] = [ticks() + ms, second];
    ahead(ms);
    const next: Look = { look, looks, restarts, wasOpen, reach, first, last, notBefore, isSecond };
    await keep({ ...known, begins: begun, stakes: staking.seen, look: next });
    await replay.begin(look, false);
  };
  ahead(Math.max(0, notBefore - ticks()), [...LISTS_OF_MARKETS, ...lookupsOf(sizeOf(held, reach))]);
  /** Only the first reason for more looks counts, so there is an end. */
  const lookOn = (look: number): void => void (looks === LOOKS && (looks = Math.max(LOOKS, look + MORE_LOOKS)));
  await replay.begin(look, isResumed);
  let markets: Markets = await app.markets(venue);
  let refreshed = 0;
  for (;;) {
    if (ticks() < notBefore) await patience(notBefore - ticks(), signal);
    if (isSecond) {
      begun = await readBeginnings(app.sql, venue, job.address);
      isSecond = false;
    }
    await step(
      look === 1 ? 'taking the figures from Hyperliquid' : `the answers do not fit together yet, looking again (${look} of ${looks})`,
    );
    const now: Snapshot = await takeSnapshot(venue, markets, job.address);
    // By the venue's clock, not ours.
    await readAccount(app, { venue, address: job.address, until: now.at, reach });
    const stored = await loadEvents(app.sql, job.address, markets);
    const lacks = (list: Markets): boolean =>
      stored.some((e) => e.kind === 'fill' && !list.has(e.coin)) || [...now.cash.by.keys()].some((token) => !list.knowsCoin(token));
    if (refreshed < look && lacks(markets)) {
      // A market that is new, or a list from a server that is behind. With another list this look begins again.
      refreshed = look;
      const other = await app.markets(venue, markets);
      const better = other.size > markets.size;
      markets = other;
      if (better) continue;
    }
    const end = endOf(now.at);
    if (job.askedFrom !== null && job.askedFrom >= end) {
      // It was not too late when it was asked for, so this server is behind.
      if (restarts++ < LOOKS) {
        await patience(app.settings.recheckMs, signal);
        continue;
      }
      throw new Failure(
        'trader_record.from_in_future',
        `A record ends on ${atTime(end)} now, so it cannot start on ${atTime(job.askedFrom)}.`,
      );
    }
    const empty = stored.length === 0 && [...now.cash.by.values()].every((amount) => amount === ZERO);
    if (empty && look > 1)
      throw new Failure(
        'trader_record.nothing_found',
        'Hyperliquid knows nothing about this address. Is it the address you trade with, and not that of an app or a sub-account?',
      );
    if (empty) {
      await lookAgain(app.settings.recheckMs);
      continue;
    }
    if (stored.length > 0 && stored.every((e) => e.t >= end))
      throw new Failure(
        'trader_record.too_new',
        `Everything this address has done is newer than ${atTime(end)}, and a record ends there now. Ask again after ${atTime(end + 25 * HOUR)}.`,
      );
    await step('looking up deposits, withdrawals and signed orders');
    const bridge = await lookUpBridge(app.sql, { venue, address: job.address, events: stored, warn });
    const signed = await readSigned(venue, markets, job.address);
    staking.take(await readStaking(venue, job.address));
    const events = withSignedApps(stored, signed.orders);
    const twaps = events.some((e) => e.kind === 'fill' && e.twapId !== null)
      ? await readTwapOrders(venue, job.address)
      : new Map<string, never>();
    lookups.until = now.at;
    await step('holding every figure against another');
    const all = events.filter((e) => e.t <= now.at);
    const question: Question = {
      address: job.address,
      events: all,
      since: events.filter((e) => e.t > now.at),
      now,
      askedFrom: job.askedFrom,
      label: (coin) => markets.label(coin),
      volumeRule: (coin) => markets.volumeRule(coin),
      priceUnit: (coin) => markets.priceUnit(coin),
      coinUnit: (token) => markets.coinUnit(token),
      route: (token) => markets.route(token),
      proofs: {
        bridge,
        signed,
        staking: staking.all,
        twaps,
        counterpart: lookups.counterpart,
        prices: lookups.pricesOf,
        close: lookups.close,
        estimate: lookups.estimate,
        isWaiting: lookups.isWaiting,
        rates: lookups.ratesOf,
      },
    };
    const verdict: Verdict = await judgeWith(question, async (wants) => {
      await step('looking up prices, rates and the other side of transfers');
      app.pace.expects(
        reading,
        lookups.costOf(wants).map((cost) => ({ hold: cost, cost })),
      );
      return lookups.find(wants);
    });
    // What only one answer lacked so far is not decided yet. Then nothing is signed, and nobody is told that something is wrong with them.
    const undecided = isUndecided(stored);
    const isOpen = undecided || staking.isOpen;
    if (wasOpen && !isOpen) lookOn(look);
    wasOpen = isOpen;
    const done = { verdict, readAt: now.at, markets, isForgotten: (): boolean => false };
    // Two guards that no test needs: without them the random test finds no wrong file, because the sums have to fit with an open row in them.
    // `!undecided` and `!staking.isOpen` are for what the sums can't see: two rows that never happened and cancel each other out, like a way
    // into staking and back. Then one answer lacks them, and that is all there is to notice. Don't take them out as unused.
    // A start after some staking rests on the history of staking, so nothing in that may be open either.
    if (verdict.signable && !undecided && (verdict.coins === null || !staking.isOpen)) {
      const isOld = forgottenBy([begun], stored);
      if (verdict.coins === null && isOld !== null && !verdict.events.some(isOld)) return done;
      // Two things one answer alone cannot show: which coins were there at a start that is not the first deposit, and that the venue has
      // forgotten trades of ours. So a second one has to say the same, and two of the same moment are one.
      if (first !== null && first.coins === verdict.coins && ticks() - first.at >= apartMs) {
        const isForgotten = forgottenBy([first.begins, begun], stored);
        if (isForgotten !== null) return { ...done, isForgotten };
      }
      if (first === null) lookOn(look);
      // An answer that was empty is not the first of two.
      const isEmpty = first !== null && forgottenBy([first.begins], stored) === null;
      if (first === null || isEmpty || first.coins !== verdict.coins) first = { at: ticks(), coins: verdict.coins, begins: begun };
      if (look >= looks) throw unsettled();
      const ms = Math.max(app.settings.recheckMs, apartMs - (ticks() - first.at));
      const why =
        verdict.coins === null ? 'Hyperliquid no longer lists some of these trades' : 'This record does not start at the first deposit';
      await step(`it all fits. ${why}, and for that one answer is not enough: asking once more in ${Math.ceil(ms / 1_000)} seconds`);
      reach = { overlap: 26 * HOUR, apartMs };
      await lookAgain(ms, true);
      continue;
    }
    // For the next look, and for whoever asks next.
    await lookups.drop(verdict.suspects);
    if (lookups.short && verdict.completeness !== 'no_match' && !verdict.signable)
      throw new Failure(
        'trader_record.not_finished',
        'This address needs more lookups than one record may make at Hyperliquid. What was found is kept: ask again, and it goes on from there. Nothing is wrong with the address so far.',
      );

    // The same finding twice, on the same rows, is an answer. One about the last hours can still be a server that is behind.
    const finding = { key: findingOf(verdict, now.at), rows: stored.length };
    const same = last !== null && last.key === finding.key && last.rows === finding.rows;
    if (same && !isOpen && !(isNew(verdict, now.at) && look < looks)) return done;
    if (look >= looks) throw unsettled();
    last = finding;
    // A row can have come late, or be from a bad answer, also long ago and before this record. Where the difference shows is not where the row
    // belongs. So now what the venue lists takes the place of all we hold. After that only the last days, unless it is still about older ones.
    reach = { overlap: look === 1 || undecided || !isNew(verdict, now.at) ? Infinity : 26 * HOUR, apartMs };
    app.log.info({ record: job.id, look, problem: verdict.problem?.says }, 'does not match yet; looking again');
    const ms = Math.min(60_000, app.settings.recheckMs * 2 ** (look - 1));
    await step(`the answers do not fit together yet, looking again in ${Math.ceil(ms / 1_000)} seconds (${look + 1} of ${looks})`);
    await lookAgain(ms);
  }
}
const unsettled = (): Failure =>
  new Failure(
    'trader_record.venue_unsettled',
    "Hyperliquid's answers did not fit together, or changed from one look to the next. Either some of its servers are behind, or this address traded at just that moment. Neither says anything bad about it. What was read is kept: ask again in ten minutes, best when it isn't trading.",
  );
const patience = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const stop = (): void => {
      clearTimeout(timer);
      reject(sure(signal).reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

/** Whether it can be something that just happened: something that differs, and not at a place long past. */
function isNew(verdict: Verdict, now: number): boolean {
  const at = verdict.problem?.at ?? null;
  return at === null || now - Date.parse(at) < 24 * HOUR;
}
/** What a look found, without the figures that move while an address trades. */
function findingOf(verdict: Verdict, now: number): string {
  const at = verdict.problem?.at ?? null;
  const checks = verdict.checks.map((c) => `${c.name} ${c.outcome}`);
  return JSON.stringify([checks, verdict.problem?.market ?? null, isNew(verdict, now) ? 'new' : at]);
}
