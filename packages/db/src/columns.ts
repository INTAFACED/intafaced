import { customType, numeric, timestamp, uuid } from 'drizzle-orm/pg-core';

export const pk = () => uuid('id').primaryKey().defaultRandom();

export const createdAt = () => timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
export const updatedAt = () => timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
export const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const amount = (name: string) => numeric(name, { precision: 38, scale: 18 });

export const citext = customType<{ data: string; driverData: string }>({
  dataType: () => 'citext',
});

export const bps = (name: string) => numeric(name, { precision: 8, scale: 0 });
