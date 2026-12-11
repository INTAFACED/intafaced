import { PostgreSqlContainer } from '@testcontainers/postgresql';

export const TEST_POSTGRES_DATA = '/var/lib/postgresql/data';
export const TEST_POSTGRES_FLAGS = ['fsync=off', 'synchronous_commit=off', 'full_page_writes=off'] as const;

export function testPostgres(image = 'postgres:16-alpine'): PostgreSqlContainer {
  return new PostgreSqlContainer(image)
    .withTmpFs({ [TEST_POSTGRES_DATA]: 'rw' })
    .withCommand(['postgres', ...TEST_POSTGRES_FLAGS.flatMap((flag) => ['-c', flag])]);
}
