import type postgres from 'postgres';
import { z } from 'zod';
import { transaction } from '@intafaced/db';

export type Sql = postgres.Sql;

export interface BlueprintProfileEventInput {
  readonly userId: string;
  readonly blueprintId: string;
  readonly occurredAt?: Date | string;
}

const ProfileCreateRow = z.object({
  blueprint_id: z.string().nullable(),
  blueprint_event_at: z.date().nullable(),
  event_at: z.date(),
  is_older: z.boolean(),
});

const ProfileDeleteRow = z.object({
  blueprint_id: z.string().nullable(),
  blueprint_event_at: z.date().nullable(),
  event_at: z.date(),
});

const LifecycleRow = z.object({
  created_at: z.date().nullable(),
  deleted_at: z.date().nullable(),
});

const BlueprintIdRow = z.object({
  blueprint_id: z.string().nullable(),
});

function normalizeOccurredAt(value: Date | string | undefined): string | null {
  if (value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`Invalid blueprint lifecycle timestamp: ${String(value)}`);
  }
  return typeof value === 'string' ? value : parsed.toISOString();
}

export async function applyBlueprintCreated(sql: Sql, input: BlueprintProfileEventInput): Promise<{ updated: boolean }> {
  const suppliedAt = normalizeOccurredAt(input.occurredAt);
  return transaction(
    sql,
    async (tx) => {
      const profileRows = ProfileCreateRow.array().parse(
        await tx`
          WITH ts AS (SELECT COALESCE(${suppliedAt}::timestamptz, clock_timestamp()) AS event_at)
          SELECT p.blueprint_id,
                 p.blueprint_event_at,
                 ts.event_at,
                 (p.blueprint_event_at IS NOT NULL AND ts.event_at < p.blueprint_event_at) AS is_older
            FROM profiles p
           CROSS JOIN ts
           WHERE p.user_id = ${input.userId}
             FOR UPDATE OF p
        `,
      );
      const profile = profileRows[0];
      if (!profile) return { updated: false };

      const existingRows = LifecycleRow.array().parse(
        await tx`
          SELECT created_at, deleted_at
            FROM blueprint_lifecycle
           WHERE user_id = ${input.userId}
             AND blueprint_id = ${input.blueprintId}
             FOR UPDATE
        `,
      );
      const existing = existingRows[0];
      const wasAlreadyCreated = existing?.created_at !== null && existing?.created_at !== undefined;
      const isTombstoned = existing?.deleted_at !== null && existing?.deleted_at !== undefined;

      await tx`
        INSERT INTO blueprint_lifecycle (user_id, blueprint_id, created_at, updated_at)
        VALUES (${input.userId}, ${input.blueprintId}, ${profile.event_at}, now())
        ON CONFLICT (user_id, blueprint_id) DO UPDATE
          SET created_at = COALESCE(blueprint_lifecycle.created_at, EXCLUDED.created_at),
              updated_at = now()
      `;

      if (isTombstoned) return { updated: false };
      if (profile.blueprint_id === input.blueprintId) return { updated: false };
      if (wasAlreadyCreated) return { updated: false };
      if (profile.is_older) return { updated: false };

      await tx`
        UPDATE profiles
           SET blueprint_id = ${input.blueprintId},
               blueprint_event_at = ${profile.event_at}
         WHERE user_id = ${input.userId}
      `;
      return { updated: true };
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );
}

export async function applyBlueprintDeleted(sql: Sql, input: BlueprintProfileEventInput): Promise<{ cleared: boolean }> {
  const suppliedAt = normalizeOccurredAt(input.occurredAt);
  return transaction(
    sql,
    async (tx) => {
      const profileRows = ProfileDeleteRow.array().parse(
        await tx`
          WITH ts AS (SELECT COALESCE(${suppliedAt}::timestamptz, clock_timestamp()) AS event_at)
          SELECT p.blueprint_id, p.blueprint_event_at, ts.event_at
            FROM profiles p
           CROSS JOIN ts
           WHERE p.user_id = ${input.userId}
             FOR UPDATE OF p
        `,
      );
      const profile = profileRows[0];
      if (!profile) return { cleared: false };

      await tx`
        INSERT INTO blueprint_lifecycle (user_id, blueprint_id, deleted_at, updated_at)
        VALUES (${input.userId}, ${input.blueprintId}, ${profile.event_at}, now())
        ON CONFLICT (user_id, blueprint_id) DO UPDATE
          SET deleted_at = COALESCE(blueprint_lifecycle.deleted_at, EXCLUDED.deleted_at),
              updated_at = now()
      `;

      if (profile.blueprint_id === input.blueprintId) {
        await tx`
          UPDATE profiles
             SET blueprint_id = NULL,
                 blueprint_event_at = GREATEST(COALESCE(blueprint_event_at, ${profile.event_at}::timestamptz), ${profile.event_at}::timestamptz)
           WHERE user_id = ${input.userId}
        `;
        return { cleared: true };
      }

      if (profile.blueprint_id === null) {
        await tx`
          UPDATE profiles
             SET blueprint_event_at = GREATEST(COALESCE(blueprint_event_at, ${profile.event_at}::timestamptz), ${profile.event_at}::timestamptz)
           WHERE user_id = ${input.userId}
        `;
      }

      return { cleared: false };
    },
    { isolation: 'read committed', maxAttempts: 5 },
  );
}

export async function readBlueprintId(sql: Sql, userId: string): Promise<string | null> {
  const rows = BlueprintIdRow.array().parse(
    await sql`
      SELECT blueprint_id FROM profiles WHERE user_id = ${userId}
    `,
  );
  return rows[0]?.blueprint_id ?? null;
}
