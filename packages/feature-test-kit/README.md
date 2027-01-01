# feature-test-kit

What only the tests of a feature need. It is a `devDependency`, so nothing that runs loads it.

`startPostgres('payout-desk')` starts a Postgres of its own on a free port, without Docker, on Windows, a Mac and Linux. On Linux it first links the libraries that `embedded-postgres` needs, because install scripts are blocked there. Where the tests run as root on Linux, as in some cloud sessions, Postgres runs as the user `nobody`, because it refuses root. `stop()` ends it the way Postgres itself does, so no helper process stays behind. Ctrl+C does the same, also while the database is still starting. A run that was killed, or that needs more than five seconds after Ctrl+C, leaves its server and a folder, and the next one of the same feature clears both away. When another process takes the chosen port first, it starts on the next port; when the server doesn't start for any other reason, the error says what it wrote.

**Known limit:** on a machine under very heavy load, five seconds can be too short for Ctrl+C while the database is still being made or started. Then a helper process (`initdb`) can stay behind. Seen once on Linux at a load of 30; alone the same tests pass.

```ts
import { startPostgres } from '@intafaced/feature-test-kit';

const postgres = await startPostgres('payout-desk');
const url = await postgres.database('payout_desk_test');
// ...
await postgres.stop();
```

`pretendFrontDoor()` signs in pretend people as the real front door does, with a key made anew each time: `says('anna')` are the headers of Anna's request. `aheadAndBehindUtc(feature, run)` runs a test of days with this process and its database ahead of UTC and once more behind it.

## When a test is slow or hangs

```
POSTGRES_REPORTS=1 pnpm test
```

Then Postgres says on stderr, in lines that begin with `POSTGRES`, which statement took more than three seconds, who waited more than two for a lock, and what a deadlock was about. A feature that always wants that says it itself: `startPostgres('payout-desk', { reports: true })`.
