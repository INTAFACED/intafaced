import type { Sql } from 'postgres';
import { isSerializationFailure, transaction, type Queryable } from '@intafaced/db';
import type { EventBus } from '@intafaced/events';
import { z } from 'zod';
import type {
  BlueprintContract,
  BlueprintExport,
  BlueprintProfile,
  BlueprintRecord,
  CardOpener,
  CardRender,
  CardShare,
  CardSize,
  CrewRole,
  EraseReceipt,
  MentorMatch,
  OnboardInput,
  OnboardOutput,
  Placement,
  Visibility,
} from '@intafaced/contracts';
import {
  blueprintProfileSchema,
  CARD_DIMENSIONS,
  crewRoleSchema,
  decisionStyleSchema,
  energyRhythmSchema,
  learningModeSchema,
  riskTemperamentSchema,
} from '@intafaced/contracts/blueprint';
import { composeCard } from './card/compose.js';
import { assertZeroPiiSurface } from './attestations/zero-pii.js';
import { mayViewCard } from './visibility.js';
import { BlueprintRow, MentorMatchRow, OpenerRow, ShareRow, StoredProfile } from './rows.js';
import type { CardRenderer } from './card/card-renderer.js';
import { EngineProtocolError, EngineUnavailableError, type BlueprintRequest, type NeuralEngineClient } from './engine/neural-engine.js';
import { deterministicUuid } from './deterministic.js';
import { chooseCrew, crewName, newCrewId, rankCrews, type CrewCandidate } from './matching/crew-matching.js';
import { shortlistMentors, type MentorCandidate } from './matching/mentor-matching.js';
import { setBlueprintSpanAttribute, withBlueprintSpan } from './tracing.js';

export class BlueprintError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'blueprint.not_found'
      | 'blueprint.crew_not_found'
      | 'blueprint.crew_full'
      | 'blueprint.engine_unavailable'
      | 'blueprint.engine_protocol'
      | 'blueprint.invalid_profile'
      | 'blueprint.crew_capacity_unset'
      | 'blueprint.mentor_shortlist_unset'
      | 'blueprint.season_unset'
      | 'blueprint.share_limit_unset'
      | 'blueprint.share_limit_reached'
      | 'blueprint.opens_list_limit_unset'
      | 'blueprint.open_log_unavailable',
  ) {
    super(message);
    this.name = 'BlueprintError';
  }
}

function publishedCrewCapacity(value: number | undefined): number {
  if (value === undefined || typeof value !== 'number' || !Number.isInteger(value) || value < 2 || value > 24) {
    throw new BlueprintError(
      'BLUEPRINT_CREW_CAPACITY is unset — owner must publish a crew size (never invent 6)',
      'blueprint.crew_capacity_unset',
    );
  }
  return value;
}

function publishedMentorShortlistSize(value: number | undefined): number {
  if (value === undefined || typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 10) {
    throw new BlueprintError(
      'BLUEPRINT_MENTOR_SHORTLIST_SIZE is unset — owner must publish a shortlist length (never invent 3)',
      'blueprint.mentor_shortlist_unset',
    );
  }
  return value;
}

function publishedSeason(value: number | undefined): number {
  if (value === undefined || typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new BlueprintError('BLUEPRINT_SEASON is unset — owner must publish a crew season (never invent 1)', 'blueprint.season_unset');
  }
  return value;
}

function publishedSharesPerOwner(value: number | undefined): number {
  if (value === undefined || typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new BlueprintError(
      'BLUEPRINT_SHARES_PER_OWNER is unset — owner must publish a share limit (never invent one)',
      'blueprint.share_limit_unset',
    );
  }
  return value;
}

function publishedOpensListLimit(value: number | undefined): number {
  if (value === undefined || typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new BlueprintError(
      'BLUEPRINT_OPENS_LIST_LIMIT is unset — owner must publish an openers list limit (never invent one)',
      'blueprint.opens_list_limit_unset',
    );
  }
  return value;
}

const CARD_NOT_FOUND = 'No Blueprint to render a card for — run the Blueprint session first';

function startFreshCrewId(season: number, userId: string, step: number): string {
  if (step === 0) return newCrewId(season, userId);
  const salt = step === 1 ? 'start-fresh' : `start-fresh:${step}`;
  return deterministicUuid(`crew:s${season}:${salt}`, userId);
}

export interface BlueprintServiceOptions {
  crewCapacity?: number;
  mentorShortlistSize?: number;
  season?: number;
  sharesPerOwner?: number;
  opensListLimit?: number;
}

type BlueprintRow = z.infer<typeof BlueprintRow>;

type ShareRow = z.infer<typeof ShareRow>;

type OpenerRow = z.infer<typeof OpenerRow>;

const IdRow = z.object({ id: z.string() });
const IdNameRow = z.object({ id: z.string(), name: z.string() });
const CrewIdRow = z.object({ crew_id: z.string() });
const ShareIdRow = z.object({ share_id: z.string() });
const CountRow = z.object({ count: z.number() });
const NRow = z.object({ n: z.number() });
const OkRow = z.object({ ok: z.number() });

const CandidateRow = z.object({
  crew_id: z.string(),
  capacity: z.number(),
  occupied: z.number(),
  members: z.array(
    z.object({
      crewRole: crewRoleSchema,
      decisionStyle: decisionStyleSchema,
      riskTemperament: riskTemperamentSchema,
      energyRhythm: energyRhythmSchema,
      learningMode: learningModeSchema,
    }),
  ),
});

const CrewRow = z.object({
  id: z.string(),
  name: z.string(),
  formed_at: z.date(),
  season: z.number(),
  xp: z.string(),
  lobby_id: z.string().nullable(),
  capacity: z.number(),
});

type MentorMatchRow = z.infer<typeof MentorMatchRow>;

export class BlueprintService implements BlueprintContract {
  private readonly crewCapacity: number | undefined;
  private readonly mentorShortlistSize: number | undefined;
  private readonly season: number | undefined;
  private readonly sharesPerOwner: number | undefined;
  private readonly opensListLimit: number | undefined;

  constructor(
    private readonly sql: Sql,
    private readonly engine: NeuralEngineClient,
    private readonly bus: EventBus,
    private readonly renderer: CardRenderer,
    options: BlueprintServiceOptions = {},
  ) {
    this.crewCapacity = options.crewCapacity;
    this.mentorShortlistSize = options.mentorShortlistSize;
    this.season = options.season;
    this.sharesPerOwner = options.sharesPerOwner;
    this.opensListLimit = options.opensListLimit;
  }

  async onboard(input: OnboardInput): Promise<OnboardOutput> {
    return withBlueprintSpan('blueprint.onboard', { stage: 'session', userId: input.userId }, async () => {
      const result = await this.deriveProfile(input);

      const parsed = blueprintProfileSchema.safeParse(result.profile);
      if (!parsed.success) {
        throw new BlueprintError('Neural Engine returned a profile this service cannot store', 'blueprint.invalid_profile');
      }
      const profile = parsed.data;

      const written = await transaction(
        this.sql,
        async (tx) => {
          const blueprint = await this.upsertBlueprint(tx, input, result.engineVersion, profile);
          const placement = await this.placeInCrew(tx, input.userId, profile);
          const mentors = await this.writeMentorShortlist(tx, input.userId, profile);
          return { blueprint, placement, mentors };
        },
        { isolation: 'serializable', maxAttempts: 5 },
      );

      await this.announce(written.blueprint, written.placement, input.userId);

      return {
        blueprint: written.blueprint,
        placement: written.placement,
        mentors: written.mentors,
      };
    });
  }

  private async deriveProfile(input: OnboardInput): Promise<{ engineVersion: string; profile: BlueprintProfile }> {
    return withBlueprintSpan('blueprint.engine', { stage: 'engine', userId: input.userId }, async (span) => {
      const request: BlueprintRequest = {
        requestId: crypto.randomUUID(),
        locale: input.locale,
        responses: input.responses,
        ...(input.birthData ? { birthData: input.birthData } : {}),
      };

      try {
        const result = await this.engine.profile(request);
        span.setAttribute('intafaced.engineVersion', result.engineVersion);
        span.setAttribute('intafaced.latencyMs', result.latencyMs);
        return { engineVersion: result.engineVersion, profile: result.profile };
      } catch (err) {
        if (err instanceof EngineUnavailableError) {
          throw new BlueprintError('The Neural Engine is unavailable — no Blueprint was created', 'blueprint.engine_unavailable');
        }
        if (err instanceof EngineProtocolError) {
          throw new BlueprintError('The Neural Engine returned an unusable profile', 'blueprint.engine_protocol');
        }
        throw err;
      }
    });
  }

  private async upsertBlueprint(
    tx: Queryable,
    input: OnboardInput,
    engineVersion: string,
    profile: BlueprintProfile,
  ): Promise<BlueprintRecord> {
    const rows = BlueprintRow.array().parse(
      await tx`
      INSERT INTO blueprint.blueprints (user_id, engine_version, profile, visibility, mentor_available)
      VALUES (
        ${input.userId}, ${engineVersion}, ${this.sql.json(profile as never)},
        ${input.visibility}, ${input.mentorAvailable}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        engine_version   = EXCLUDED.engine_version,
        profile          = EXCLUDED.profile,
        visibility       = EXCLUDED.visibility,
        mentor_available = EXCLUDED.mentor_available,
        updated_at       = now()
      RETURNING id, user_id, engine_version, profile, card_asset_url, visibility, mentor_available, created_at
    `,
    );

    const row = rows[0];
    if (!row) throw new BlueprintError('Blueprint write returned no row', 'blueprint.not_found');
    return toBlueprintRecord(row);
  }

  private async placeInCrew(tx: Queryable, userId: string, profile: BlueprintProfile): Promise<Placement> {
    const season = publishedSeason(this.season);
    const candidates = await this.loadCandidates(tx, season);
    const ranked = rankCrews(profile, candidates);
    const choice = chooseCrew(profile, candidates);

    const existing = CrewIdRow.array().parse(
      await tx`
      SELECT crew_id FROM blueprint.crew_members WHERE user_id = ${userId}
    `,
    );

    const scores: Record<string, number> = {};
    for (const scored of ranked) scores[scored.crewId] = scored.score;
    const candidateSummary = candidates.map((c) => ({ crewId: c.crewId, size: c.members.length }));

    const current = existing[0];
    if (current) {
      const crew = await this.loadCrew(tx, current.crew_id);
      const matchRunId = await this.recordMatchRun(tx, userId, candidateSummary, scores, current.crew_id);
      return {
        crewId: crew.id,
        crewName: crew.name,
        score: scores[current.crew_id] ?? 0,
        matchRunId,
        crewFormed: false,
      };
    }

    if (choice) {
      await this.insertMembership(tx, choice.crewId, userId, profile.crewRole);
      const crew = await this.loadCrew(tx, choice.crewId);
      const matchRunId = await this.recordMatchRun(tx, userId, candidateSummary, scores, choice.crewId);
      return { crewId: crew.id, crewName: crew.name, score: choice.score, matchRunId, crewFormed: false };
    }

    const crew = await this.formStartFreshCrew(tx, season, userId);
    await this.insertMembership(tx, crew.id, userId, profile.crewRole);
    const matchRunId = await this.recordMatchRun(tx, userId, candidateSummary, scores, crew.id);

    return { crewId: crew.id, crewName: crew.name, score: 0, matchRunId, crewFormed: true };
  }

  private async loadCandidates(tx: Queryable, season: number): Promise<CrewCandidate[]> {
    const rows = CandidateRow.array().parse(
      await tx`
      SELECT
        c.id AS crew_id,
        c.capacity,
        COUNT(m.user_id)::int AS occupied,
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'crewRole',        b.profile ->> 'crewRole',
              'decisionStyle',   b.profile ->> 'decisionStyle',
              'riskTemperament', b.profile ->> 'riskTemperament',
              'energyRhythm',    b.profile ->> 'energyRhythm',
              'learningMode',    b.profile ->> 'learningMode'
            )
            ORDER BY m.user_id
          ) FILTER (WHERE b.profile IS NOT NULL),
          '[]'::jsonb
        ) AS members
      FROM blueprint.crews c
      LEFT JOIN blueprint.crew_members m ON m.crew_id = c.id
      LEFT JOIN blueprint.blueprints  b ON b.user_id = m.user_id
      WHERE c.season = ${season}
      GROUP BY c.id, c.capacity
      ORDER BY c.id
    `,
    );

    return rows.map((row) => ({
      crewId: row.crew_id,
      capacity: row.capacity,
      occupied: row.occupied,
      members: row.members,
    }));
  }

  private async membershipCount(tx: Queryable, crewId: string): Promise<number> {
    const counted = CountRow.array().parse(
      await tx`
      SELECT COUNT(*)::int AS count FROM blueprint.crew_members WHERE crew_id = ${crewId}
    `,
    );
    return counted[0]?.count ?? 0;
  }

  private async formStartFreshCrew(tx: Queryable, season: number, userId: string): Promise<{ id: string; name: string }> {
    for (let step = 0; ; step += 1) {
      const crewId = startFreshCrewId(season, userId, step);
      if ((await this.membershipCount(tx, crewId)) > 0) continue;
      return this.formCrew(tx, crewId, season);
    }
  }

  private async insertMembership(tx: Queryable, crewId: string, userId: string, role: CrewRole): Promise<void> {
    const crews = z
      .object({ capacity: z.number() })
      .array()
      .parse(
        await tx`
      SELECT capacity FROM blueprint.crews WHERE id = ${crewId} FOR UPDATE
    `,
      );
    const crew = crews[0];
    if (!crew) throw new BlueprintError(`Crew ${crewId} does not exist`, 'blueprint.crew_not_found');

    const counted = CountRow.array().parse(
      await tx`
      SELECT COUNT(*)::int AS count FROM blueprint.crew_members WHERE crew_id = ${crewId}
    `,
    );
    const size = counted[0]?.count ?? 0;

    const mine = z
      .object({ user_id: z.string() })
      .array()
      .parse(
        await tx`
      SELECT user_id FROM blueprint.crew_members WHERE crew_id = ${crewId} AND user_id = ${userId}
    `,
      );
    if (mine[0]) return;

    if (size >= crew.capacity) {
      throw new BlueprintError(`Crew ${crewId} is full (${size}/${crew.capacity})`, 'blueprint.crew_full');
    }

    await tx`
      INSERT INTO blueprint.crew_members (crew_id, user_id, role)
      VALUES (${crewId}, ${userId}, ${role})
      ON CONFLICT (crew_id, user_id) DO NOTHING
    `;
  }

  private async formCrew(tx: Queryable, crewId: string, season: number): Promise<{ id: string; name: string }> {
    const existing = IdNameRow.array().parse(
      await tx`
      SELECT id, name FROM blueprint.crews WHERE id = ${crewId}
    `,
    );
    if (existing[0]) return existing[0];

    const capacity = publishedCrewCapacity(this.crewCapacity);
    const base = crewName(crewId);
    const taken = IdRow.array().parse(
      await tx`
      SELECT id FROM blueprint.crews WHERE name = ${base} AND season = ${season}
    `,
    );
    const name = taken.length > 0 ? `${base} ${crewId.slice(0, 4).toUpperCase()}` : base;

    const rows = IdNameRow.array().parse(
      await tx`
      INSERT INTO blueprint.crews (id, name, season, capacity)
      VALUES (${crewId}, ${name}, ${season}, ${capacity})
      ON CONFLICT (id) DO NOTHING
      RETURNING id, name
    `,
    );

    const row = rows[0] ?? (await this.loadCrew(tx, crewId));
    return { id: row.id, name: row.name };
  }

  private async loadCrew(tx: Queryable, crewId: string): Promise<{ id: string; name: string }> {
    const rows = IdNameRow.array().parse(
      await tx`
      SELECT id, name FROM blueprint.crews WHERE id = ${crewId}
    `,
    );
    const row = rows[0];
    if (!row) throw new BlueprintError(`Crew ${crewId} does not exist`, 'blueprint.crew_not_found');
    return row;
  }

  private async recordMatchRun(
    tx: Queryable,
    userId: string,
    candidates: ReadonlyArray<{ crewId: string; size: number }>,
    scores: Record<string, number>,
    placedCrewId: string | null,
  ): Promise<string> {
    const rows = IdRow.array().parse(
      await tx`
      INSERT INTO blueprint.match_runs (user_id, candidates, scores, placed_crew_id)
      VALUES (${userId}, ${this.sql.json(candidates as never)}, ${this.sql.json(scores as never)}, ${placedCrewId})
      RETURNING id
    `,
    );
    const row = rows[0];
    if (!row) throw new BlueprintError('Match run write returned no row', 'blueprint.not_found');
    return row.id;
  }

  async joinCrew(crewId: string, userId: string, role: CrewRole): Promise<void> {
    await transaction(
      this.sql,
      async (tx) => {
        await this.insertMembership(tx, crewId, userId, role);
      },
      { isolation: 'serializable', maxAttempts: 5 },
    );
  }

  private async writeMentorShortlist(tx: Queryable, studentId: string, profile: BlueprintProfile): Promise<MentorMatch[]> {
    const rows = z
      .object({ user_id: z.string(), profile: StoredProfile })
      .array()
      .parse(
        await tx`
      SELECT user_id, profile
        FROM blueprint.blueprints
       WHERE mentor_available = true AND user_id <> ${studentId}
       ORDER BY user_id
    `,
      );

    const candidates: MentorCandidate[] = rows.map((r) => ({ userId: r.user_id, profile: r.profile }));
    const shortlist = shortlistMentors(studentId, profile, candidates, publishedMentorShortlistSize(this.mentorShortlistSize));

    const written: MentorMatch[] = [];
    for (const entry of shortlist) {
      await tx`
        INSERT INTO blueprint.mentor_matches (student_id, mentor_id, fit_score, status)
        VALUES (${studentId}, ${entry.mentorId}, ${entry.fitScore}, 'shortlisted')
        ON CONFLICT (student_id, mentor_id) DO UPDATE SET fit_score = EXCLUDED.fit_score, updated_at = now()
      `;
      written.push({ studentId, mentorId: entry.mentorId, fitScore: entry.fitScore, status: 'shortlisted' });
    }

    return written;
  }

  async get(input: { userId: string }): Promise<BlueprintRecord | null> {
    const rows = BlueprintRow.array().parse(
      await this.sql`
      SELECT id, user_id, engine_version, profile, card_asset_url, visibility, mentor_available, created_at
        FROM blueprint.blueprints WHERE user_id = ${input.userId}
    `,
    );
    const row = rows[0];
    return row ? toBlueprintRecord(row) : null;
  }

  async card(input: { userId: string; size: CardSize }): Promise<CardRender> {
    return withBlueprintSpan('blueprint.card', { stage: 'card', userId: input.userId }, async (span) => {
      const blueprint = await this.get(input);
      if (!blueprint) {
        throw new BlueprintError('No Blueprint to render a card for — run the Blueprint session first', 'blueprint.not_found');
      }

      const render = await this.renderCard(blueprint, input.size);
      setBlueprintSpanAttribute(span, 'cardRaster', render.raster.status);

      if (render.raster.status === 'rendered' && input.size === 'portrait') {
        await this.sql`
          UPDATE blueprint.blueprints SET card_asset_url = ${render.raster.url}, updated_at = now()
           WHERE user_id = ${blueprint.userId}
        `;
      }

      return render;
    });
  }

  async cardFor(input: { viewerId: string; subjectUserId?: string; size: CardSize; shareId?: string }): Promise<CardRender> {
    return withBlueprintSpan('blueprint.cardFor', { stage: 'card', userId: input.viewerId }, async (span) => {
      if (input.shareId) {
        const render = await this.openThroughShare(input.viewerId, input.shareId, input.subjectUserId);
        setBlueprintSpanAttribute(span, 'cardRaster', render.raster.status);
        return render;
      }

      if (!input.subjectUserId) {
        throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');
      }
      if (input.viewerId === input.subjectUserId) {
        return this.card({ userId: input.viewerId, size: input.size });
      }

      const blueprint = await this.visibleBlueprint(input.viewerId, input.subjectUserId);
      const render = await this.renderCard(blueprint, input.size);
      setBlueprintSpanAttribute(span, 'cardRaster', render.raster.status);
      return render;
    });
  }

  async createShare(input: { userId: string; size: CardSize }): Promise<CardShare> {
    const limit = publishedSharesPerOwner(this.sharesPerOwner);
    return withBlueprintSpan('blueprint.shares.create', { stage: 'share', userId: input.userId }, async () =>
      transaction(this.sql, async (tx) => {
        const owner = IdRow.array().parse(
          await tx`
          SELECT id FROM blueprint.blueprints WHERE user_id = ${input.userId} FOR UPDATE
        `,
        );
        if (!owner[0]) throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');

        const existing = ShareRow.array().parse(
          await tx`
          SELECT id, owner_user_id, size, created_at, revoked_at
            FROM blueprint.card_shares
           WHERE owner_user_id = ${input.userId} AND size = ${input.size} AND revoked_at IS NULL
        `,
        );
        const already = existing[0];
        if (already) return this.toCardShare(tx, already);

        const active = NRow.array().parse(
          await tx`
          SELECT count(*)::int AS n
            FROM blueprint.card_shares
           WHERE owner_user_id = ${input.userId} AND revoked_at IS NULL
        `,
        );
        if ((active[0]?.n ?? 0) >= limit) {
          throw new BlueprintError(
            'No active share slot is left under the published shares-per-owner limit',
            'blueprint.share_limit_reached',
          );
        }

        const inserted = ShareRow.array().parse(
          await tx`
          INSERT INTO blueprint.card_shares (owner_user_id, size)
          VALUES (${input.userId}, ${input.size})
          RETURNING id, owner_user_id, size, created_at, revoked_at
        `,
        );
        const row = inserted[0];
        if (!row) {
          throw new BlueprintError('The share could not be recorded', 'blueprint.share_limit_reached');
        }
        return this.toCardShare(tx, row);
      }),
    );
  }

  async listShares(input: { userId: string }): Promise<CardShare[]> {
    return withBlueprintSpan('blueprint.shares.list', { stage: 'share', userId: input.userId }, async () => {
      const rows = ShareRow.array().parse(
        await this.sql`
        SELECT id, owner_user_id, size, created_at, revoked_at
          FROM blueprint.card_shares
         WHERE owner_user_id = ${input.userId}
         ORDER BY created_at DESC, id DESC
      `,
      );
      const listed: CardShare[] = [];
      for (const row of rows) listed.push(await this.toCardShare(this.sql, row));
      return listed;
    });
  }

  async revokeShare(input: { userId: string; shareId: string }): Promise<CardShare> {
    return withBlueprintSpan('blueprint.shares.revoke', { stage: 'share', userId: input.userId }, async () =>
      transaction(this.sql, async (tx) => {
        const updated = ShareRow.array().parse(
          await tx`
          UPDATE blueprint.card_shares
             SET revoked_at = now()
           WHERE id = ${input.shareId} AND owner_user_id = ${input.userId} AND revoked_at IS NULL
          RETURNING id, owner_user_id, size, created_at, revoked_at
        `,
        );
        const fresh = updated[0];
        if (fresh) return this.toCardShare(tx, fresh);

        const stored = ShareRow.array().parse(
          await tx`
          SELECT id, owner_user_id, size, created_at, revoked_at
            FROM blueprint.card_shares
           WHERE id = ${input.shareId} AND owner_user_id = ${input.userId}
        `,
        );
        const row = stored[0];
        if (!row) throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');
        return this.toCardShare(tx, row);
      }),
    );
  }

  async shareOpeners(input: { userId: string; shareId: string }): Promise<CardOpener[]> {
    const limit = publishedOpensListLimit(this.opensListLimit);
    return withBlueprintSpan('blueprint.shares.openers', { stage: 'share', userId: input.userId }, async () => {
      const owned = IdRow.array().parse(
        await this.sql`
        SELECT id FROM blueprint.card_shares WHERE id = ${input.shareId} AND owner_user_id = ${input.userId}
      `,
      );
      if (!owned[0]) throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');
      if (limit === 0) return [];
      const rows = OpenerRow.array().parse(
        await this.sql`
        SELECT CASE
                 WHEN EXISTS (
                   SELECT 1
                     FROM blueprint.crew_members viewer
                     JOIN blueprint.crew_members owner_member ON owner_member.crew_id = viewer.crew_id
                    WHERE viewer.user_id = o.viewer_user_id
                      AND owner_member.user_id = ${input.userId}
                 ) THEN 'crew member'
                 ELSE 'signed-in account'
               END AS kind,
               o.first_opened, o.last_opened, o.open_count
          FROM blueprint.card_opens o
          JOIN blueprint.card_shares s ON s.id = o.share_id
         WHERE s.id = ${input.shareId} AND s.owner_user_id = ${input.userId}
         ORDER BY o.last_opened DESC, o.first_opened DESC
         LIMIT ${limit}
      `,
      );
      return rows.map(toOpener);
    });
  }

  async setVisibility(input: { userId: string; visibility: Visibility }): Promise<BlueprintRecord> {
    return withBlueprintSpan('blueprint.setVisibility', { stage: 'visibility', userId: input.userId }, async () => {
      const rows = BlueprintRow.array().parse(
        await this.sql`
        UPDATE blueprint.blueprints
           SET visibility = ${input.visibility}, updated_at = now()
         WHERE user_id = ${input.userId}
        RETURNING id, user_id, engine_version, profile, card_asset_url, visibility, mentor_available, created_at
      `,
      );
      const row = rows[0];
      if (!row) {
        throw new BlueprintError('No Blueprint to update — run the Blueprint session first', 'blueprint.not_found');
      }
      return toBlueprintRecord(row);
    });
  }

  /**
   * External: Compose the card and ask the renderer for a raster. **Writes nothing.**
   *
   * Split out of `card()` so `export()` can carry the same artifact without
   * inheriting the side effect. `export` is a tRPC `.query()` — retried,
   * prefetched, and cached by any sane client — and a read path that persists a
   * column on every call is a write path wearing a read's clothes. `card()` writes
   * `card_asset_url`, and so does an owner's read of their own share (a real
   * portrait render only, inside that share transaction). A stranger's read does not.
   */
  private async renderCard(blueprint: BlueprintRecord, size: CardSize, sql?: Sql): Promise<CardRender> {
    const db = sql ?? this.sql;
    const placed = z
      .object({ name: z.string(), season: z.number() })
      .array()
      .parse(
        await db`
      SELECT c.name, c.season
        FROM blueprint.crew_members m
        JOIN blueprint.crews c ON c.id = m.crew_id
       WHERE m.user_id = ${blueprint.userId}
    `,
      );
    const crew = placed[0] ?? null;

    const svg = composeCard({ profile: blueprint.profile, crewName: crew?.name ?? null, season: crew?.season ?? null }, size);
    const { width, height } = CARD_DIMENSIONS[size];

    const raster = await this.renderer.rasterize({ svg, size, width, height, blueprintId: blueprint.id });

    const shareMode = raster.status === 'rendered' ? 'png' : 'svg';
    const render: CardRender = { size, width, height, svg, raster, shareMode };
    assertZeroPiiSurface('card.render', render);
    return render;
  }

  async mentors(input: { userId: string }): Promise<MentorMatch[]> {
    return withBlueprintSpan('blueprint.mentors', { stage: 'mentors', userId: input.userId }, async () => {
      const rows = MentorMatchRow.array().parse(
        await this.sql`
        SELECT student_id, mentor_id, fit_score, status
          FROM blueprint.mentor_matches WHERE student_id = ${input.userId} ORDER BY fit_score DESC, mentor_id ASC
      `,
      );
      return rows.map(toMentorMatch);
    });
  }

  async export(input: { userId: string }): Promise<BlueprintExport> {
    return withBlueprintSpan('blueprint.export', { stage: 'export', userId: input.userId }, async () => {
      const blueprint = await this.get(input);

      const memberships = z
        .object({ crew_id: z.string(), user_id: z.string(), role: crewRoleSchema, joined_at: z.date() })
        .array()
        .parse(
          await this.sql`
        SELECT crew_id, user_id, role, joined_at FROM blueprint.crew_members WHERE user_id = ${input.userId}
      `,
        );
      const membership = memberships[0] ?? null;

      const crews = membership
        ? CrewRow.array().parse(
            await this.sql`
              SELECT id, name, formed_at, season, xp, lobby_id, capacity
                FROM blueprint.crews WHERE id = ${membership.crew_id}
            `,
          )
        : [];
      const crew = crews[0] ?? null;

      const crewmates = membership
        ? z
            .object({ user_id: z.string(), role: crewRoleSchema, joined_at: z.date() })
            .array()
            .parse(
              await this.sql`
            SELECT user_id, role, joined_at
              FROM blueprint.crew_members
             WHERE crew_id = ${membership.crew_id} AND user_id <> ${input.userId}
             ORDER BY user_id
          `,
            )
        : [];

      const runs = z
        .object({
          id: z.string(),
          candidates: z.array(z.object({ crewId: z.string(), size: z.number() })),
          scores: z.record(z.string(), z.number()),
          placed_crew_id: z.string().nullable(),
          ts: z.date(),
        })
        .array()
        .parse(
          await this.sql`
        SELECT id, candidates, scores, placed_crew_id, ts
          FROM blueprint.match_runs WHERE user_id = ${input.userId} ORDER BY ts ASC
      `,
        );

      const asStudent = MentorMatchRow.array().parse(
        await this.sql`
        SELECT student_id, mentor_id, fit_score, status
          FROM blueprint.mentor_matches WHERE student_id = ${input.userId} ORDER BY fit_score DESC, mentor_id ASC
      `,
      );

      const asMentor = MentorMatchRow.array().parse(
        await this.sql`
        SELECT student_id, mentor_id, fit_score, status
          FROM blueprint.mentor_matches WHERE mentor_id = ${input.userId} ORDER BY fit_score DESC, student_id ASC
      `,
      );

      const card = blueprint ? await this.renderCard(blueprint, 'portrait') : null;

      return {
        exportedAt: new Date().toISOString(),
        schemaVersion: 2 as const,
        blueprint,
        card,
        crew: crew
          ? {
              id: crew.id,
              name: crew.name,
              formedAt: crew.formed_at.toISOString(),
              season: crew.season,
              xp: String(crew.xp),
              lobbyId: crew.lobby_id,
              capacity: crew.capacity,
            }
          : null,
        membership: membership
          ? {
              crewId: membership.crew_id,
              userId: membership.user_id,
              role: membership.role,
              joinedAt: membership.joined_at.toISOString(),
            }
          : null,
        crewmates: crewmates.map((c) => ({ userId: c.user_id, role: c.role, joinedAt: c.joined_at.toISOString() })),
        matchRuns: runs.map((r) => ({
          id: r.id,
          candidates: r.candidates,
          scores: r.scores,
          placedCrewId: r.placed_crew_id,
          ts: r.ts.toISOString(),
        })),
        mentorMatches: asStudent.map(toMentorMatch),
        mentoringOthers: asMentor.map(toMentorMatch),
        shares: await this.sharesForExport(input.userId),
        cardsOpened: await this.opensForExport(input.userId),
      };
    });
  }

  async erase(input: { userId: string }): Promise<EraseReceipt> {
    return withBlueprintSpan('blueprint.erase', { stage: 'erase', userId: input.userId }, async () => {
      const outcome = await transaction(
        this.sql,
        async (tx) => {
          const found = IdRow.array().parse(
            await tx`
            SELECT id FROM blueprint.blueprints WHERE user_id = ${input.userId}
          `,
          );
          const blueprintId = found[0]?.id ?? null;

          const touchedCrews = CrewIdRow.array().parse(
            await tx`
            SELECT crew_id FROM blueprint.crew_members WHERE user_id = ${input.userId}
          `,
          );
          const crewIds = touchedCrews.map((r) => r.crew_id);

          const cardOpens = ShareIdRow.array().parse(
            await tx`
            DELETE FROM blueprint.card_opens AS o
             USING blueprint.card_shares AS s
             WHERE o.share_id = s.id
               AND (o.viewer_user_id = ${input.userId} OR s.owner_user_id = ${input.userId})
            RETURNING o.share_id
          `,
          );

          const shares = IdRow.array().parse(
            await tx`
            DELETE FROM blueprint.card_shares WHERE owner_user_id = ${input.userId} RETURNING id
          `,
          );

          const mentorMatches = IdRow.array().parse(
            await tx`
            DELETE FROM blueprint.mentor_matches
             WHERE student_id = ${input.userId} OR mentor_id = ${input.userId}
            RETURNING id
          `,
          );

          const memberships = CrewIdRow.array().parse(
            await tx`
            DELETE FROM blueprint.crew_members WHERE user_id = ${input.userId} RETURNING crew_id
          `,
          );

          const matchRuns = IdRow.array().parse(
            await tx`
            DELETE FROM blueprint.match_runs WHERE user_id = ${input.userId} RETURNING id
          `,
          );

          const blueprints = IdRow.array().parse(
            await tx`
            DELETE FROM blueprint.blueprints WHERE user_id = ${input.userId} RETURNING id
          `,
          );

          let emptiedCrews = 0;
          if (crewIds.length > 0) {
            const dissolved = IdRow.array().parse(
              await tx`
              DELETE FROM blueprint.crews AS c
               WHERE c.id = ANY(${crewIds}::uuid[])
                 AND NOT EXISTS (SELECT 1 FROM blueprint.crew_members m WHERE m.crew_id = c.id)
              RETURNING c.id
            `,
            );
            emptiedCrews = dissolved.length;
          }

          return {
            blueprintId,
            removed: {
              blueprints: blueprints.length,
              crewMemberships: memberships.length,
              matchRuns: matchRuns.length,
              mentorMatches: mentorMatches.length,
              emptiedCrews,
              shares: shares.length,
              cardOpens: cardOpens.length,
            },
          };
        },
        { isolation: 'serializable', maxAttempts: 5 },
      );

      const erasedAt = new Date().toISOString();

      if (outcome.blueprintId) {
        await this.bus.publish(
          'blueprintDeleted',
          { blueprintId: outcome.blueprintId, userId: input.userId, erasedAt },
          { idempotencyKey: `blueprint.erase:${input.userId}:${outcome.blueprintId}` },
        );
      }

      return { userId: input.userId, erasedAt, removed: outcome.removed };
    });
  }

  private async shareCard(
    tx: Queryable,
    viewerId: string,
    shareId: string,
    subjectUserId: string | undefined,
    lock: boolean,
  ): Promise<{ share: ShareRow; blueprint: BlueprintRecord }> {
    const shares = ShareRow.array().parse(
      await tx`
      SELECT id, owner_user_id, size, created_at, revoked_at
        FROM blueprint.card_shares
       WHERE id = ${shareId}
       ${lock ? tx`FOR UPDATE` : tx``}
    `,
    );
    const share = shares[0];
    if (!share || share.revoked_at !== null) throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');
    if (subjectUserId !== undefined && subjectUserId !== share.owner_user_id) {
      throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');
    }

    const rows = BlueprintRow.array().parse(
      await tx`
      SELECT id, user_id, engine_version, profile, card_asset_url, visibility, mentor_available, created_at
        FROM blueprint.blueprints
       WHERE user_id = ${share.owner_user_id}
    `,
    );
    const row = rows[0];
    if (!row) throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');
    const blueprint = toBlueprintRecord(row);

    let sameCrew = false;
    if (viewerId !== share.owner_user_id && blueprint.visibility === 'crew') {
      const same = OkRow.array().parse(
        await tx`
        SELECT 1 AS ok
          FROM blueprint.crew_members a
          JOIN blueprint.crew_members b ON a.crew_id = b.crew_id
         WHERE a.user_id = ${viewerId} AND b.user_id = ${share.owner_user_id}
         LIMIT 1
      `,
      );
      sameCrew = Boolean(same[0]);
    }
    if (
      !mayViewCard({
        viewerId,
        subjectUserId: share.owner_user_id,
        visibility: blueprint.visibility,
        sameCrew,
      })
    ) {
      throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');
    }

    return { share, blueprint };
  }

  private async openThroughShare(viewerId: string, shareId: string, subjectUserId: string | undefined): Promise<CardRender> {
    const read = await this.shareCard(this.sql, viewerId, shareId, subjectUserId, false);
    const render = await this.renderCard(read.blueprint, read.share.size);
    return transaction(this.sql, async (tx) => {
      const { share, blueprint } = await this.shareCard(tx, viewerId, shareId, subjectUserId, true);
      if (viewerId !== share.owner_user_id) {
        try {
          const written = ShareIdRow.array().parse(
            await tx`
            INSERT INTO blueprint.card_opens (share_id, viewer_user_id, first_opened, last_opened, open_count)
            VALUES (${share.id}, ${viewerId}, now(), now(), 1)
            ON CONFLICT (share_id, viewer_user_id)
            DO UPDATE SET last_opened = now(), open_count = blueprint.card_opens.open_count + 1
            RETURNING share_id
          `,
          );
          if (!written[0]) {
            throw new BlueprintError('The open could not be recorded, so the card was not returned', 'blueprint.open_log_unavailable');
          }
        } catch (err) {
          if (err instanceof BlueprintError || isSerializationFailure(err)) throw err;
          throw new BlueprintError('The open could not be recorded, so the card was not returned', 'blueprint.open_log_unavailable');
        }
      }

      const again = z
        .object({ revoked_at: z.date().nullable() })
        .array()
        .parse(
          await tx`
        SELECT revoked_at
          FROM blueprint.card_shares
         WHERE id = ${share.id}
         FOR UPDATE
      `,
        );
      if (!again[0] || again[0].revoked_at !== null) throw new BlueprintError(CARD_NOT_FOUND, 'blueprint.not_found');

      if (viewerId === share.owner_user_id && render.raster.status === 'rendered' && share.size === 'portrait') {
        await tx`
          UPDATE blueprint.blueprints SET card_asset_url = ${render.raster.url}, updated_at = now()
           WHERE user_id = ${blueprint.userId}
        `;
      }

      return render;
    });
  }

  private async toCardShare(sql: Queryable, row: ShareRow): Promise<CardShare> {
    const counts = NRow.array().parse(
      await sql`
      SELECT COALESCE(SUM(open_count), 0)::int AS n FROM blueprint.card_opens WHERE share_id = ${row.id}
    `,
    );
    return {
      id: row.id,
      size: row.size,
      createdAt: row.created_at.toISOString(),
      revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
      state: row.revoked_at ? 'revoked' : 'active',
      openCount: counts[0]?.n ?? 0,
    };
  }

  private async opensForExport(userId: string): Promise<BlueprintExport['cardsOpened']> {
    const rows = z
      .object({ share_id: z.string(), first_opened: z.date(), last_opened: z.date(), open_count: z.number() })
      .array()
      .parse(
        await this.sql`
      SELECT share_id, first_opened, last_opened, open_count
        FROM blueprint.card_opens
       WHERE viewer_user_id = ${userId}
       ORDER BY last_opened DESC, share_id
    `,
      );
    return rows.map((row) => ({
      shareId: row.share_id,
      firstOpened: row.first_opened.toISOString(),
      lastOpened: row.last_opened.toISOString(),
      openCount: row.open_count,
    }));
  }

  private async sharesForExport(userId: string): Promise<BlueprintExport['shares']> {
    const shareRows = ShareRow.array().parse(
      await this.sql`
      SELECT id, owner_user_id, size, created_at, revoked_at
        FROM blueprint.card_shares
       WHERE owner_user_id = ${userId}
       ORDER BY created_at DESC, id DESC
    `,
    );
    if (shareRows.length === 0) return [];
    const ids = shareRows.map((share) => share.id);
    const openers = OpenerRow.extend({ share_id: z.string() })
      .array()
      .parse(
        await this.sql`
      SELECT o.share_id,
             CASE
               WHEN EXISTS (
                 SELECT 1
                   FROM blueprint.crew_members viewer
                   JOIN blueprint.crew_members owner_member ON owner_member.crew_id = viewer.crew_id
                  WHERE viewer.user_id = o.viewer_user_id
                    AND owner_member.user_id = ${userId}
               ) THEN 'crew member'
               ELSE 'signed-in account'
             END AS kind,
             o.first_opened, o.last_opened, o.open_count
        FROM blueprint.card_opens o
       WHERE o.share_id = ANY(${ids}::uuid[])
       ORDER BY o.last_opened DESC, o.first_opened DESC
    `,
      );
    return Promise.all(
      shareRows.map(async (share) => {
        const rows = openers.filter((opener) => opener.share_id === share.id);
        const counted = await this.toCardShare(this.sql, share);
        return {
          ...counted,
          openers: rows.map(toOpener),
        };
      }),
    );
  }

  private async visibleBlueprint(viewerId: string, subjectUserId: string): Promise<BlueprintRecord> {
    const blueprint = await this.get({ userId: subjectUserId });
    if (!blueprint) {
      throw new BlueprintError('No Blueprint to render a card for — run the Blueprint session first', 'blueprint.not_found');
    }

    let sameCrew = false;
    if (blueprint.visibility === 'crew') {
      const same = OkRow.array().parse(
        await this.sql`
        SELECT 1 AS ok
          FROM blueprint.crew_members a
          JOIN blueprint.crew_members b ON a.crew_id = b.crew_id
         WHERE a.user_id = ${viewerId} AND b.user_id = ${subjectUserId}
         LIMIT 1
      `,
      );
      sameCrew = Boolean(same[0]);
    }

    if (!mayViewCard({ viewerId, subjectUserId, visibility: blueprint.visibility, sameCrew })) {
      throw new BlueprintError('No Blueprint to render a card for — run the Blueprint session first', 'blueprint.not_found');
    }
    return blueprint;
  }

  private async announce(blueprint: BlueprintRecord, placement: Placement, userId: string): Promise<void> {
    await this.bus.publish(
      'blueprintCreated',
      {
        blueprintId: blueprint.id,
        userId,
        engineVersion: blueprint.engineVersion,
        visibility: blueprint.visibility,
      },
      { idempotencyKey: `blueprint.created:${blueprint.id}` },
    );

    const sized = z
      .object({ count: z.number(), role: crewRoleSchema.nullable() })
      .array()
      .parse(
        await this.sql`
      SELECT (SELECT COUNT(*)::int FROM blueprint.crew_members WHERE crew_id = ${placement.crewId}) AS count,
             (SELECT role FROM blueprint.crew_members WHERE crew_id = ${placement.crewId} AND user_id = ${userId}) AS role
    `,
      );
    const row = sized[0];
    if (!row?.role) return;

    await this.bus.publish(
      'crewMemberCreated',
      {
        crewId: placement.crewId,
        userId,
        role: row.role,
        crewSize: row.count,
        matchRunId: placement.matchRunId,
      },
      { idempotencyKey: `blueprint.placed:${placement.crewId}:${userId}:${blueprint.id}` },
    );
  }
}

function toOpener(row: OpenerRow): CardOpener {
  return {
    kind: row.kind,
    firstOpened: row.first_opened.toISOString(),
    lastOpened: row.last_opened.toISOString(),
    openCount: row.open_count,
  };
}

function toBlueprintRecord(row: BlueprintRow): BlueprintRecord {
  return {
    id: row.id,
    userId: row.user_id,
    engineVersion: row.engine_version,
    profile: row.profile,
    cardAssetUrl: row.card_asset_url,
    visibility: row.visibility,
    createdAt: row.created_at.toISOString(),
  };
}

function toMentorMatch(row: MentorMatchRow): MentorMatch {
  return {
    studentId: row.student_id,
    mentorId: row.mentor_id,
    fitScore: row.fit_score,
    status: row.status as MentorMatch['status'],
  };
}
