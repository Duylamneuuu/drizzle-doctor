# Drizzle Compatibility Notes

This file records which upstream Drizzle behavior was verified, when, and how
each `drizzle-doctor` finding relates to that behavior. It exists because the
tool models Drizzle migration semantics that can change upstream.

## Verified upstream version

- Package: `drizzle-orm@0.45.4` (pinned as an exact devDependency for the
  compatibility tests in `tests/upstream-semantics.test.ts`)
- Verified: 2026-09-02 against `0.45.2`; `0.45.4` re-verified 2026-10-09 (see
  "Upstream watch (2026-10-09)"); both npm-published builds
- Source references (at verification time):
  - `readMigrationFiles`, migration file reading/hash logic:
    https://github.com/drizzle-team/drizzle-orm/blob/main/drizzle-orm/src/migrator.ts
  - PostgreSQL migrator, high-watermark logic and migration table DDL:
    https://github.com/drizzle-team/drizzle-orm/blob/main/drizzle-orm/src/pg-core/dialect.ts

## Compatibility validation matrix

The CI workflow (`.github/workflows/ci.yml`) exercises these combinations.
Successful checks on the relevant commit are the evidence; this is not a
claim that every version between the listed versions has been tested.

| Surface | Versions | Evidence |
| --- | --- | --- |
| Node.js | 20, 22, 24 | Typecheck, full non-database test suite, build |
| Drizzle ORM | 0.45.4 (current pin); 0.45.2 (historical baseline) | `tests/upstream-semantics.test.ts`; source review recorded below |
| PostgreSQL | 16, 18, each on Node.js 22 | `tests/postgres.integration.test.ts` and `tests/replay.integration.test.ts` in separate CI service containers |
| Packed CLI | Node.js 22, 24 | Tarball installation and CLI smoke test in a fresh consumer project |

The PostgreSQL jobs run the full test suite with `TEST_DATABASE_URL`, covering
read-only migration-state inspection and opt-in disposable replay (including
failure/rollback paths). Each server major has an independent job, so a
failure does not cancel validation of the other major. PostgreSQL 17 and
other server majors are not covered by this matrix. Drizzle v1 prereleases
remain outside the modeled migration format; see the upstream watch below.

The official PostgreSQL image changed its default data-directory layout in
18. These disposable CI service containers use image-managed storage, not a
host-mounted data directory, so no cross-version volume reuse is involved.
See the [official image documentation](https://hub.docker.com/_/postgres).

Identical SQL at distinct journal timestamps produces identical hashes in the
stable reader; tags/timestamps are not part of the hash. Re-verified against the
current npm stable `drizzle-orm@0.45.4` on 2026-10-14 and pinned by
`tests/upstream-semantics.test.ts`. Hash-only timestamp mismatch diagnostics must
therefore list all local candidates rather than infer a unique migration identity.

Node 24 is an [LTS release](https://nodejs.org/en/about/previous-releases).
Its CI coverage supplements, rather than replaces, the supported Node 20
and 22 checks. The package's Node `>=20` requirement is unchanged. Passing
unit tests on a Node version does not establish PostgreSQL integration
coverage on that runtime or compatibility with other Drizzle versions.

## Verified semantics

### Journal layout (`readMigrationFiles`)

- The journal lives at `<migrationsFolder>/meta/_journal.json` and must parse
  as JSON with an `entries` array.
- Each entry contributes one migration with:
  - `folderMillis` from `entry.when`
  - `bps` from `entry.breakpoints`
  - `tag` used as the SQL file name (`<tag>.sql`)
- Extra journal fields (`version`, `dialect`, ...) are ignored by Drizzle.
  `drizzle-doctor` follows suit.

`drizzle-doctor` requires `when` to be a nonnegative JavaScript safe integer.
This is deliberate fail-fast validation: Drizzle passes `entry.when` through
as `folderMillis` and inserts it into a PostgreSQL `bigint` column. Fractions
cannot be stored there, and integers outside JavaScript's safe range cannot
be compared reliably by this tool (the PostgreSQL reader enforces the same
safe-integer boundary). Invalid values emit `JOURNAL_ENTRY_INVALID` before
`status` connects or `replay` executes SQL. Rechecked against the current
npm stable `drizzle-orm@0.45.4` on 2026-12-01, in `migrator.js` and
`pg-core/dialect.js`; upstream itself does not validate this field.

### Hashing

- The SQL file is read as text (`readFileSync(...).toString()`) and hashed as
  `sha256(fileContents).digest('hex')` over the whole file, including
  statement-breakpoint markers and trailing newline.
- `drizzle-doctor` reproduces this exactly (`src/repository.ts`); the
  equivalence is asserted in `tests/upstream-semantics.test.ts`.
- Hash-variant research (2026-10-14) in
  `tests/upstream-hash-variants.test.ts` compares the pinned upstream reader
  with LF/CRLF, optional final newlines, UTF-8 BOMs, non-ASCII text, empty
  files, and malformed UTF-8. Line endings, BOMs, and final newlines are not
  normalized: changing them changes the hash. Invalid UTF-8 bytes are decoded
  to replacement characters before hashing, matching upstream; this is a hash
  of decoded text, not a raw-byte hash for malformed input. These tests read
  files only and do not establish whether the SQL can execute successfully.

### Statement breakpoints

- Drizzle splits migration SQL on the literal `--> statement-breakpoint`
  separator before execution. Breakpoints affect execution (used by the
  replay feature), not status comparison; `repo`/`status` hash the
  unsplit file, matching Drizzle's own hash input.

### PostgreSQL migration table

- Defaults: schema `drizzle`, table `__drizzle_migrations`.
- DDL (created by the migrator if missing):

  ```sql
  create table if not exists "schema"."table" (
    id serial primary key,
    hash text not null,
    created_at bigint
  );
  ```

- Rows are written as `(hash, created_at)` with `created_at = folderMillis`.
- The column is nullable in the upstream DDL, but `NULL` is not a valid
  migration timestamp. PostgreSQL sorts nulls first for upstream's
  `order by created_at desc limit 1`, and Drizzle coerces that selected value
  with `Number(...)`. `status` deliberately refuses null timestamps instead
  of normalizing them to zero or claiming a reliable high-watermark. Like
  timestamps outside JavaScript's safe-integer range, this is a command
  failure (exit 2), not a migration finding. PostgreSQL integration tests
  cover null rejection, safe-integer rejection, and valid zero timestamps.

### High-watermark apply decision

- The migrator reads `select id, hash, created_at from ... order by created_at desc limit 1`
  (the single latest row by `created_at`).
- A local migration is applied only when
  `Number(latest.created_at) < folderMillis`. Everything at or behind the
  latest recorded `created_at` is skipped, including migrations that were
  never applied.
- Matching against `hash` happens only at insert time; existing rows are not
  consulted by content.

## Finding-to-upstream mapping

| Finding | Upstream behavior it models |
| --- | --- |
| `WOULD_BE_SKIPPED_BY_DRIZZLE` | Direct model of the apply condition: missing local migration with `when <= max(created_at)` |
| `MIGRATION_HASH_MISMATCH` | A row at the same `created_at` with a different hash; Drizzle will not re-apply it |
| `DATABASE_TIMESTAMP_MISMATCH` | A row whose hash matches a local file but whose `created_at` differs; means the journal timestamp was rewritten after apply |
| `DATABASE_MIGRATION_NOT_IN_REPO` | Row content not present locally; Drizzle cannot associate it |
| `DATABASE_DUPLICATE_TIMESTAMP` | Multiple rows with the same `created_at`; the `limit 1` select returns one of them, so the high-watermark becomes ambiguous |
| `DATABASE_MIGRATIONS_TABLE_MISSING` | First deploy state; Drizzle would create the table and apply everything |
| Journal findings (`JOURNAL_*`, `MIGRATION_SQL_MISSING`) | Structural preconditions `readMigrationFiles` relies on; Drizzle itself fails loudly only where it throws |

## False-positive review (M1.4)

For every error-level finding: can a legitimate workflow produce it, and does
it deserve error severity?

| Finding | Legitimate workflow? | Severity verdict |
| --- | --- | --- |
| `WOULD_BE_SKIPPED_BY_DRIZZLE` | Yes: a migration accidentally generated with an old timestamp, or merged out of order. Drizzle genuinely skips it. | Keep error — the state silently diverges on next deploy |
| `MIGRATION_HASH_MISMATCH` | Yes: editing an applied migration "in place". Drizzle never re-applies it, so DB and repo disagree forever. | Keep error |
| `DATABASE_TIMESTAMP_MISMATCH` | Yes: restoring a backup or hand-fixing a row. Ambiguous history. | Keep error — hint points at journal rewrite as the likely cause |
| `DATABASE_MIGRATION_NOT_IN_REPO` | Yes: deleted local history or a divergent restore. Requires conscious handling. | Keep error — invisible divergence otherwise |
| `DATABASE_DUPLICATE_TIMESTAMP` | No clean way to produce it with a real migrator; manual/restore artifacts. | Keep error |
| `JOURNAL_DUPLICATE_*` / `JOURNAL_TIMESTAMP_ORDER` | Manual journal edits only. | Keep error — they break the high-watermark contract |
| `MIGRATION_SQL_MISSING` | Broken checkout/folder. | Keep error — deploy would fail at `readMigrationFiles` |
| `JOURNAL_INDEX_SEQUENCE` | Warning, not error: Drizzle ignores `idx`; non-contiguous indices do not change behavior | warning is correct |

## Replay semantics (M3)

The `replay` command (`src/replay.ts`) models the upstream PostgreSQL migrator
for execution, with the deliberate diagnostic deviations below. Verified against the
same pinned `drizzle-orm` sources listed above (`0.45.2`; unchanged in `0.45.4`).

### Matches upstream

- creates the migration schema and table if missing, using the same DDL as
  `PgDialect.migrate` (`CREATE SCHEMA IF NOT EXISTS`, `CREATE TABLE IF NOT
  EXISTS ... (id serial primary key, hash text not null, created_at bigint)`)
- splits each migration's SQL on the literal `--> statement-breakpoint`
  separator, exactly like `readMigrationFiles`, preserving every raw chunk
  (including leading/trailing whitespace and empty chunks). Do not trim:
  JavaScript removes BOM/nonbreaking-space characters that PostgreSQL rejects,
  which can turn an upstream failure into a false replay success. Re-verified
  2026-10-15 against the npm-published `drizzle-orm@0.45.4` sources
  (`migrator.js`, `pg-core/dialect.js`) and differential PostgreSQL tests using
  the real migrator in `tests/replay.integration.test.ts`.
- executes chunks verbatim with the session's default `search_path` — the
  migrator does not set `search_path`, so unqualified objects land wherever
  the session points (typically `public`); replay does the same
- inserts a `(hash, created_at)` row after each applied migration, matching
  the migrator's bookkeeping
- skips nothing on a clean target: every local migration is replayed

### Deliberate deviations (diagnostic, safe because the target is disposable)

1. **Per-migration transactions.** The upstream migrator wraps the whole batch
   in one transaction and attempts to roll it back on failure. replay instead
   commits each migration individually so the first failing migration is
   precisely identified and the disposable database retains applied state up
   to the failure. Per-statement results are identical for ordinary DDL/DML
   histories; session/temp-state and transaction-dependent SQL can differ.
2. **Strict-clean target.** replay refuses to start when the migration table
   already contains rows. A clean replay from zero is only meaningful on a
   fresh table; skipping already-applied migrations could silently validate a
   history that never applied end-to-end. Reset the disposable target and
   re-run to continue after a failure.
3. **Exclusive replay session.** Before inspecting or creating the target,
   replay acquires a non-blocking, session-level PostgreSQL advisory lock
   keyed by the configured schema/table identifiers. It retains the lock
   across migration commits until its dedicated connection closes. A competing
   replay fails operationally (exit `2`) before DDL or migration execution,
   rather than letting both runs pass the empty-table check. This coordinates
   `drizzle-doctor` replays only, not upstream migrators or external writers.
   Identifier truncation/quoting is reflected in the key; hash collisions can
   conservatively refuse an unrelated target, never allow duplicate replay.
   This is cooperative coordination, not an isolation/security boundary:
   migration SQL that explicitly releases session advisory locks (for example,
   `pg_advisory_unlock_all()`) can bypass it. Such session-control SQL must
   not be used when relying on replay exclusion.

4. **Bounded statements.** Replay sets a PostgreSQL statement timeout alongside
   the client-side query timeout (30 seconds by default, configurable through
   the library), so a client read timeout does not intentionally leave an
   unbounded server statement. The server limit is set on the connected
   session before target inspection; each query supplies its read timeout
   explicitly. Connection URL parameters (including startup options) cannot
   override these limits, and connection/SSL parsing is left to pg unchanged.
   This is a per-statement safeguard, not an upstream migration semantic or
   total replay deadline; trusted SQL can override session settings.

### Transaction-control SQL is not contained

Both replay and the stable upstream migrator forward SQL chunks verbatim;
neither parses or forbids transaction-control commands in migration SQL.
An explicit `COMMIT` can end the runner's transaction before a later chunk
fails. Its rollback attempt cannot undo those committed changes, and the
migration can leave objects behind without a migration-history row. An empty
history table is therefore not proof of an untouched database, even after a
failed replay. Reset the entire disposable target before retrying.

Verified against the installed npm-published `drizzle-orm@0.45.4` source
(`pg-core/dialect.js`, `PgDialect.migrate`, and
`node-postgres/session.js`, `NodePgSession.transaction`): the migrator sends
each chunk via `tx.execute(sql.raw(stmt))`, and the session attempts `rollback`
on failure. `tests/replay.integration.test.ts` executes the explicit-commit
failure case against both replay and the real upstream migrator. This is a
documented execution limitation, not a reason to rewrite user SQL or broaden
the replay target beyond an explicitly disposable database.

### File integrity during replay

Re-verified 2026-11-06 against the current stable npm tarball,
`drizzle-orm@0.45.4`: `migrator.js` and `pg-core/dialect.js` match the installed
pin byte-for-byte. No timestamp/hash or transaction semantics were changed.

Upstream `readMigrationFiles` derives executable SQL and its SHA-256 hash from
the same file read. Doctor inspects the repository before connecting, then
reads each file again for replay. It verifies the hash of the exact SQL string
it will execute against the inspected hash before starting that migration.
A mismatch is an operational failure (CLI exit `2`), not a SQL failure finding:
the changed migration is neither executed nor recorded with a stale hash.
The migration schema/table may already have been created, and earlier
per-migration commits remain. Reset the disposable target and rerun with an
unchanged migration history.

### Replay finding mapping

| Finding | Meaning |
| --- | --- |
| `REPLAY_MIGRATION_FAILED` | A migration failed to apply; the run stopped at the first failure (tag, breakpoint-chunk index, SQLSTATE, sanitized message). |
| `REPLAY_TARGET_NOT_EMPTY` | The target's migration table already has rows; nothing was applied. |

## Raising the pinned upstream version

When a Drizzle release changes migration behavior:

1. bump the exact `drizzle-orm` devDependency and update this document's
   version/date/URLs in the same change
2. run `npm test` — `tests/upstream-semantics.test.ts` compares hashes and
   timestamps against the real package
3. re-read the migrator sources listed above and update the "Verified
   semantics" section and the finding mapping if anything moved
4. update `docs/ARCHITECTURE.md` if the modeled behavior changed
5. treat any behavioral delta as a deliberate, documented product decision

## Upstream watch (2026-09-04)

Re-checked against the npm registry and `drizzle-orm` sources on 2026-09-04.

### Stable line — unchanged — no action needed

- `drizzle-orm@0.45.2` is still the latest **stable** release (`dist-tag
  latest`, published 2026-03-27); `drizzle-kit@0.31.10` is the latest stable
  kit and still generates the journal-based folder format this tool models.
- `readMigrationFiles` on `drizzle-orm` `main` (checked 2026-09-04) is
  unchanged: `meta/_journal.json`, `entry.when` → `folderMillis`,
  `entry.breakpoints` → `bps`, whole-file SHA-256. All "Verified semantics"
  above remain accurate for the stable line; no code or test change was
  needed this week.

### v1 release-candidate line — a separate compatibility track

`drizzle-orm@1.0.0-rc.4` / `drizzle-kit@1.0.0-rc.4` (checked 2026-09-04)
changes several modeled assumptions. Do not extend `status`/`repo` semantics
to v1 tables or folders until a deliberate v1 compatibility decision is made
(research queue item R2 tracks this):

- Journal-based `readMigrationFiles` still exists in rc.4, but `drizzle-kit
  up` migrates v1 projects to a new folder layout (per-migration folders,
  no `journal.json`): https://orm.drizzle.team/docs/upgrade-v1
- The PostgreSQL migration table is versioned. A new database gets
  `id serial primary key, hash text NOT NULL, created_at bigint, name text,
  applied_at timestamp with time zone DEFAULT now()`; existing v0 tables are
  upgraded (`upgradeIfNeeded`, `drizzle-orm/src/up-migrations/pg.ts`).
  `created_at` is still the journal millis at insert time.
- The apply decision moved out of the single-row high-watermark select. The
  rc.4 async PostgreSQL path reads all rows and filters local migrations in
  `getMigrationsToRun` (`drizzle-orm/src/migrator.utils.ts`) by `name` set
  membership (with `folderMillis`→name fallback formatting via
  `formatToMillis`); there is no `order by created_at desc limit 1` watermark
  in that path.
- Upstream issue https://github.com/drizzle-team/drizzle-orm/issues/5769
  (open, updated 2026-08-26) still reports silent skips caused by
  high-watermark behavior in the v1 line; the rc.4 source inspected here
  differs from that report, so the v1 line is still moving — re-verify
  before modeling it.

## Upstream watch (2026-09-15)

Re-checked against the npm registry and the published `drizzle-orm` rc build
on 2026-09-15 (inspected tarball `drizzle-orm@1.0.0-rc.5-5935859`,
dist-tag `rc5`).

### Stable line — unchanged — no action needed

- `drizzle-orm@0.45.2` is still the latest **stable** release (`dist-tag
  latest`); `drizzle-kit@0.31.10` is still the latest stable kit. All
  "Verified semantics" above remain accurate for the stable line; no code
  or test change was needed.

### v1 release-candidate line — diverged further, still out of scope (R2)

`drizzle-orm@1.0.0-rc.5` changes one modeled assumption relative to the
rc.4 notes above; everything else is confirmed unchanged. Do not extend
`status`/`repo` semantics to v1 tables or folders until a deliberate v1
compatibility decision is made (research queue item R2 tracks this):

- `readMigrationFiles` now **hard-rejects** the legacy layout: when
  `<migrationsFolder>/meta/_journal.json` exists it throws
  `Error("We detected that you have old drizzle-kit migration folders.
  You must upgrade drizzle-kit and run \"drizzle-kit up\"")`
  (`migrator.js` in the published rc.5 build). In rc.4 the journal-based
  reader still existed; in rc.5 legacy folders must be migrated via
  `drizzle-kit up` to the per-migration-folder layout before the v1
  migrator will run at all.
- The versioned PostgreSQL migration table is unchanged from rc.4:
  `upgradeIfNeeded` (`up-migrations/pg.js` in the published build) adds
  `name text` and `applied_at timestamp with time zone DEFAULT now()` via
  `ADD COLUMN IF NOT EXISTS` and backfills both columns for existing rows.
  `created_at` is still the journal millis at insert time.
- The apply decision is unchanged from rc.4: `getMigrationsToRun`
  (`migrator.utils.js` in the published build) filters local migrations by
  `name` set membership (`formatToMillis` fallback still present); there
  is still no `order by created_at desc limit 1` watermark in that path.

## Upstream watch (2026-10-09)

Compared the npm tarballs of `drizzle-orm@0.45.2` (previous pin), `0.45.3` and
`0.45.4` (dist-tag `latest`, published 2026-10-08) with `diff -r`.

### Stable line — pin moved to 0.45.4 — semantics unchanged

- Files that differ between 0.45.2 and 0.45.4: the new `netlify-db/` driver,
  `postgres-js/session.*` (0.45.4: an explicit `.prepare(name)` now uses
  prepared queries), `version.*` and `package.json`. Nothing under
  `migrator.*`, `pg-core/` (including `dialect`) or any hashing/journal code
  changed, so every item under "Verified semantics" above still holds.
- The `package.json` pin, the lockfile and `tests/upstream-semantics.test.ts`
  moved to `0.45.4`; the equivalence tests pass unchanged.
- Not re-checked in this pass: `drizzle-kit` and the v1 release-candidate line.

## Upstream watch (2026-10-16)

Registry stable tags are `drizzle-orm@0.45.4` and `drizzle-kit@0.31.11`.
The npm ORM tarball's `migrator.js` and `pg-core/dialect.js` compare
byte-identical to the pinned installed 0.45.4 files. Reinspection confirms the
journal, raw SQL hash, breakpoint splitting, PostgreSQL migration table,
`created_at = folderMillis`, and strict high-watermark semantics documented
above. No stable model change is required.

Comparing Kit 0.31.10 and 0.31.11: `api.js` and `utils.js` are byte-identical;
the migration-relevant CLI delta adds a `drizzle-kit check` warning for
non-increasing journal timestamps, explaining that the earlier applied
migration can cause a later entry to be skipped. This is a diagnostic change,
not a new journal format or ORM apply algorithm. It corroborates, rather than
weakens, `WOULD_BE_SKIPPED_BY_DRIZZLE`. See the versioned
[0.31.10 CLI](https://unpkg.com/drizzle-kit@0.31.10/bin.cjs) and
[0.31.11 CLI](https://unpkg.com/drizzle-kit@0.31.11/bin.cjs).

The registry still separates `rc` (`1.0.0-rc.4`) and `rc5`
(`1.0.0-rc.5-5935859`) from stable. A bounded reinspection of RC5's reader and
selection helper reconfirms the legacy-journal rejection and migration-name
selection described above; it is not full v1 compatibility proof. Kit 0.31.11
generated-history tests were pending in PR #57 at the October review; they
have since landed, as recorded in the generated-history evidence below. No
tested-support range is expanded by this source review alone. See the [weekly review](reviews/2026-10-16.md)
for scope, sources, and release blockers.

## Generated-history evidence (2026-10-13)

The latest stable Kit version at this review was `0.31.11`; ORM remained
`0.45.4`. Compared the npm-published `drizzle-kit@0.31.10` and `0.31.11`
tarballs: `api.mjs` is byte-identical. The only `bin.cjs` changes are the
version string and a `check` warning when journal timestamps do not strictly
increase. Generation/journal serialization is unchanged. This warning
reinforces, rather than replaces, `JOURNAL_TIMESTAMP_ORDER` and
`WOULD_BE_SKIPPED_BY_DRIZZLE`; no finding severity or migrator model changed.
Published sources: https://www.npmjs.com/package/drizzle-kit/v/0.31.11 and
https://www.npmjs.com/package/drizzle-kit/v/0.31.10 (`bin.cjs`, `api.mjs`).

A purpose-built two-step PostgreSQL schema was generated using Kit 0.31.11
and ORM 0.45.4 without database access. It exercises an enum, two tables, a
foreign key, an index, statement breakpoints, and a later column addition.
The exact SQL/journal bytes and reproduction steps live in
`tests/fixtures/drizzle-kit-0.31.11/`. `tests/upstream-semantics.test.ts`
asserts a clean repository audit and compares every hash, timestamp, and
breakpoint flag against the pinned ORM's `readMigrationFiles`.

### Compatibility evidence matrix (M5.1)

| Scope | Versions | Evidence / boundary |
| --- | --- | --- |
| ORM journal reader and PostgreSQL watermark model | 0.45.2–0.45.4 | Published-source review above; equivalence tests pin 0.45.4. |
| Kit PostgreSQL generated journal | 0.31.10–0.31.11 | 0.31.10 review above; 0.31.11 frozen generated fixture and unchanged generator source. Not a claim about every Kit feature/dialect. |
| Drizzle v1 release candidates | Unsupported | Separate folder/name-based semantics; not validated by the stable journal fixtures. |

Current Node/PostgreSQL combinations are listed in the compatibility validation
matrix above. The Kit fixture is reader/hash evidence, not additional database
execution coverage; it was generated on Node 22.23.3.

Kit is not added as a dependency or downloaded during tests. This review does
not expand backend support, enable policy suppression, or complete the
usage-gated portions of M5.

## Replay connection affinity

Replay requires a direct PostgreSQL connection or a session-pooling endpoint.
Transaction-pooling endpoints are unsupported: session advisory locks cannot
reliably span replay transactions and may be left on a pooled backend. This
restriction does not apply to read-only `status` inspection, whose explicit
transaction pins its queries and transaction-local RLS guard to one backend.
See the [PgBouncer feature matrix](https://www.pgbouncer.org/features.html).
