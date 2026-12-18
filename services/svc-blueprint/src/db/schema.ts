import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgSchema, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, tstz, updatedAt } from '@intafaced/db';

export const blueprint = pgSchema('blueprint');

export const visibilityEnum = blueprint.enum('blueprint_visibility', ['private', 'crew', 'public']);
export const crewRoleEnum = blueprint.enum('crew_role', ['anchor', 'scout', 'builder', 'catalyst']);
export const mentorStatusEnum = blueprint.enum('mentor_match_status', ['shortlisted', 'accepted', 'declined', 'ended']);

export const blueprints = blueprint.table(
  'blueprints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    engineVersion: text('engine_version').notNull(),
    profile: jsonb('profile').notNull(),
    cardAssetUrl: text('card_asset_url'),
    visibility: visibilityEnum('visibility').notNull().default('private'),
    mentorAvailable: boolean('mentor_available').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('blueprints_user_idx').on(t.userId), index('blueprints_mentor_idx').on(t.mentorAvailable)],
);

export const crews = blueprint.table(
  'crews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    formedAt: tstz('formed_at').notNull().defaultNow(),
    season: integer('season').notNull().default(1),
    xp: bigint('xp', { mode: 'bigint' }).notNull().default(0n),
    lobbyId: uuid('lobby_id'),
    capacity: integer('capacity').notNull().default(6),
  },
  (t) => [uniqueIndex('crews_name_season_idx').on(t.name, t.season), index('crews_season_idx').on(t.season)],
);

export const crewMembers = blueprint.table(
  'crew_members',
  {
    crewId: uuid('crew_id')
      .notNull()
      .references(() => crews.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    role: crewRoleEnum('role').notNull(),
    joinedAt: createdAt(),
  },
  (t) => [
    uniqueIndex('crew_members_pk').on(t.crewId, t.userId),
    uniqueIndex('crew_members_user_idx').on(t.userId),
    index('crew_members_crew_idx').on(t.crewId),
  ],
);

export const matchRuns = blueprint.table(
  'match_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    candidates: jsonb('candidates').notNull().default([]),
    scores: jsonb('scores').notNull().default({}),
    placedCrewId: uuid('placed_crew_id').references(() => crews.id, { onDelete: 'set null' }),
    ts: tstz('ts').notNull().defaultNow(),
  },
  (t) => [index('match_runs_user_idx').on(t.userId, t.ts)],
);

export const mentorMatches = blueprint.table(
  'mentor_matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    studentId: uuid('student_id').notNull(),
    mentorId: uuid('mentor_id').notNull(),
    fitScore: integer('fit_score').notNull(),
    status: mentorStatusEnum('status').notNull().default('shortlisted'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('mentor_matches_pair_idx').on(t.studentId, t.mentorId),
    index('mentor_matches_student_idx').on(t.studentId, t.status),
    index('mentor_matches_mentor_idx').on(t.mentorId),
  ],
);

export const cardShares = blueprint.table(
  'card_shares',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: uuid('owner_user_id').notNull(),
    size: text('size').notNull(),
    createdAt: createdAt(),
    revokedAt: tstz('revoked_at'),
  },
  (t) => [
    check('card_shares_size_chk', sql`${t.size} IN ('portrait', 'landscape')`),
    uniqueIndex('card_shares_owner_size_active_idx')
      .on(t.ownerUserId, t.size)
      .where(sql`${t.revokedAt} IS NULL`),
    index('card_shares_owner_idx').on(t.ownerUserId, t.createdAt.desc()),
  ],
);

export const cardOpens = blueprint.table(
  'card_opens',
  {
    shareId: uuid('share_id')
      .notNull()
      .references(() => cardShares.id, { onDelete: 'cascade' }),
    viewerUserId: uuid('viewer_user_id').notNull(),
    firstOpened: tstz('first_opened').notNull().defaultNow(),
    lastOpened: tstz('last_opened').notNull().defaultNow(),
    openCount: integer('open_count').notNull().default(1),
  },
  (t) => [
    primaryKey({ name: 'card_opens_pk', columns: [t.shareId, t.viewerUserId] }),
    check('card_opens_count_chk', sql`${t.openCount} >= 1`),
    index('card_opens_viewer_idx').on(t.viewerUserId),
  ],
);

export const schema = { blueprints, crews, crewMembers, matchRuns, mentorMatches, cardShares, cardOpens };
