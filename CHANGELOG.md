# Changelog

All notable changes to this project will be documented here.

The project intends to follow Semantic Versioning once packages are published.

## [Unreleased]

### Tests

- Run PostgreSQL integration coverage on versions 16 and 18 in independent
  CI jobs, and document the exact Node, Drizzle ORM, PostgreSQL, and packed-CLI
  validation matrix. No runtime behavior or broader version-range claim changes.

### Documentation

- Clarify that explicit transaction-control SQL can defeat rollback in both
  replay and upstream Drizzle, leaving changes without a migration-history
  row. Add PostgreSQL integration coverage against both runners; reset the
  disposable target before retrying a failed replay.

### Fixed

- report all local candidates for database timestamp mismatches when multiple
  migrations share identical SQL hashes, instead of attributing the row to the
  last journal entry; unique-match details, error severity, and migration state
  classification are unchanged
- compute the database migration high-watermark without spreading every row
  into a function call, preventing an analyzer crash on very large histories
  while preserving duplicate-timestamp errors and skipped-migration detection
- Preserve raw SQL breakpoint chunks during replay, matching Drizzle instead of
  trimming BOM/nonbreaking-space prefixes into false successes. Empty chunks
  also retain their upstream positions in failure statement indexes.

- Reject fractional and unsafe journal timestamps with `JOURNAL_ENTRY_INVALID`
  before database inspection or replay, instead of reporting a healthy
  repository that PostgreSQL cannot store or the analyzer cannot compare
  reliably. Nonnegative safe integer timestamps remain accepted.

- reject PostgreSQL migration rows with a null `created_at` instead of
  coercing them to timestamp zero; `status` exits 2 when the migration
  high-watermark cannot be reliably determined

- Replay now bounds statements on PostgreSQL as well as the client, cancelling
  long-running statements rather than leaving them executing after a timeout
  is reported. The failing migration rolls back, later migrations are not
  attempted, and the replay session lock is released on connection close.
  Connection URL parameters and startup options cannot disable the replay
  statement timeout or override its per-query read timeout.

- refuse overlapping clean replay against the same migration table before
  inspection or DDL, preventing two runs from both accepting an empty target
  and applying non-idempotent SQL twice. The per-target session advisory lock
  is released on success or failure; contention is an operational error
  (exit `2`). Read-only `repo` and `status` behavior is unchanged.
- reject migration SQL changed between repository inspection and replay before
  executing that migration or recording its stale hash; retain already committed
  earlier migrations on the disposable target

- reject journal and SQL symlink targets outside the configured migrations
  directory before reading/hashing them; recheck SQL containment during replay,
  while preserving in-directory symlinks and symlinked migration roots; reject
  non-regular inputs without blocking on named pipes
- escape percent, CR, and LF in GitHub Action mask-command data so a multiline
  database URL cannot inject a second runner command

- prevent migration tags in GitHub Action finding logs from injecting workflow
  commands via newlines or legacy command syntax; preserve intentional error
  annotations and protect the summary stdout fallback
- render untrusted finding messages as literal text in GitHub Action summaries
  to prevent migration tags/identifiers from injecting Markdown links, images,
  HTML or misleading formatting; JSON findings and annotations are unchanged
- isolate each composite Action invocation's temporary report so an invalid
  mode or operational failure cannot reuse a previous run's passing summary
  or `ok=true` output in the same job
- keep unsupported GitHub Action mode values out of diagnostics so untrusted
  inputs cannot inject workflow commands or expose accidentally supplied secrets
- redact PostgreSQL userinfo and query secrets even when an invalid host or port
  prevents URL parsing; keep connection validation in the database driver

- redact short URL userinfo passwords when diagnostics normalize percent-encoded
  username spelling, without replacing unrelated short text
- redact standalone userinfo/query passwords when diagnostics independently
  change the casing of percent escapes, while matching punctuation literally

- redact query-string passwords in their original percent-encoded spelling,
  including lowercase/mixed-case escapes and form-encoded spaces

- sanitize CLI usage errors before Commander writes them, including credentials
  in malformed options, unexpected arguments, and `DATABASE_URL`
- redact short userinfo passwords, malformed/encoded credential components,
  every repeated `password`/`pass` query value, and complete quoted/escaped
  password fragments (also without a supplied URL); replace overlapping secrets
  longest-first
- Run PostgreSQL status inspection in a server-enforced read-only transaction,
  rejecting database writes invoked through metadata views or policies.
- Refuse status/replay inspection when row-level security would filter migration
  history instead of treating hidden rows as absent or an empty replay target.
  This fails closed without bypassing RLS policies.
- Keep inspection and its transaction-local RLS guard on one backend behind
  transaction-pooling proxies, then end inspection before replay setup.
- `status` and `replay` now fail with an operational error when the configured
  PostgreSQL migration table exists but the connection role cannot read it.
  Replay refuses before setup or migration SQL, avoiding nontransactional
  sequence side effects even when history insertion would later fail.

### Security

- update development-only Vitest to 4.1.12 and Vite to 8.2.4 to address
  mock-registration code injection, mock redirect traversal, and development
  server/editor endpoint advisories; retain the existing major versions and
  Node 20 support, with no runtime dependency or migration behavior changes
- update transitive development-only `source-map-js` to 1.2.2 to address
  indexed source-map section offsets causing event-loop denial of service
  (GHSA-68fv-2mgg-jv7q)

### Changed

- update the PostgreSQL driver to `pg@8.23.1` and its compatible connection/
  protocol patches, including upstream IP-address TLS certificate validation
  and connection-lifecycle fixes; Node 20 support is retained

- add Node 24 LTS to CI typecheck/test/build and packed-package consumer
  validation while retaining Node 20 and 22 coverage
- extend stable Drizzle Kit generated-journal compatibility evidence to
  0.31.11 with a frozen PostgreSQL fixture, pinned ORM reader equivalence
  assertions, and an explicit tested-version matrix; no runtime changes

- Escape terminal control characters and embedded line breaks in human-readable
  reports to prevent untrusted migration metadata from executing terminal
  escapes or forging result lines. JSON data and exit codes are unchanged.

- bump the pinned `drizzle-orm` devDependency from 0.45.2 to 0.45.4 after diffing
  the published packages (new Netlify DB driver and a `postgres-js`
  prepared-query fix only; migrator and PostgreSQL dialect unchanged) and
  re-running the upstream equivalence tests

## [0.1.0-alpha.2] - 2026-09-16

GitHub Pre-release
[`v0.1.0-alpha.2`](https://github.com/Duylamneuuu/drizzle-doctor/releases/tag/v0.1.0-alpha.2)
points to verified commit `c6a6211`. This hardening release supersedes alpha.1
for source and composite Action consumers. npm remains unpublished.

### Fixed

- reject journal tags containing POSIX/Windows path syntax so repository
  inspection and clean replay cannot resolve SQL outside the configured
  migrations directory; preserve original journal positions when reporting
  index-sequence findings after malformed entries
- pass every caller-controlled composite Action input through quoted
  environment variables instead of interpolating it into Bash source

### Changed

- docs: consumer Action examples pin published immutable tag
  `Duylamneuuu/drizzle-doctor@v0.1.0-alpha.2`; release metadata and maintainer
  guidance identify the hardening prerelease. npm remains unpublished; no
  moving `@v1` tag was created.

## [0.1.0-alpha.1] - 2026-09-16

GitHub Pre-release tag
[`v0.1.0-alpha.1`](https://github.com/Duylamneuuu/drizzle-doctor/releases/tag/v0.1.0-alpha.1)
(commit `3d82576`). `package.json` remains `0.1.0-alpha.1`. This is a
**GitHub source release only**; npm publish was not performed and remains
maintainer-gated (`docs/DECISIONS.md` D14, `AGENTS.md`).

The version string was chosen on 2026-09-04. The tagged tree includes work
that landed on the same version line after that original stub (M3 replay, M4
Action source, P1.* hardening). There is no separate version bump.

### Added (originally prepared 2026-09-04)

- initial TypeScript CLI skeleton
- local Drizzle journal and SQL integrity audit
- read-only PostgreSQL migration table adapter
- detection for migration hash mismatches, database-only history, and high-watermark skip hazards
- JSON and text reports with stable exit semantics
- unit and PostgreSQL integration tests
- CI, Dependabot, contribution and security documentation
- M1 validation suite: finding-by-finding fixture matrix for every modeled repository and database state
- upstream semantics verification against the pinned `drizzle-orm@0.45.2` package with hash/timestamp equivalence tests
- compatibility notes documenting verified Drizzle behavior, finding mapping, and an upgrade checklist (`docs/COMPATIBILITY.md`)
- custom migration table coverage in PostgreSQL integration tests

### Changed (originally prepared 2026-09-04)

- invalid CLI invocations (unknown command/option) now exit with code `2` instead of `1`, matching the documented error-level contract
- running `drizzle-doctor` without a subcommand now shows help with exit code `2` instead of implicitly running `repo`; top-level `-m/--json` options moved to the `repo` command
- `--version` derives from `package.json` instead of a hard-coded copy
- pinned `drizzle-orm@0.45.2` as an exact devDependency for compatibility tests; `package-lock.json` committed
- database connection errors are sanitized before display: the connection string, its password, and `password=` fragments are redacted from stderr output, so driver errors can never echo credentials (invariant D11); `--database-url` help text now points users at `DATABASE_URL` to keep credentials out of shell history and process listings
- JSON reports now include `formatVersion: 1` identifying the report shape, and the machine-readable output contract (exit codes, field shapes, stable vs provisional fields, evolution policy) is documented in `docs/OUTPUT_CONTRACT.md` and pinned by `tests/output-contract.test.ts`

### Added (on the tagged tree after the original stub)

- GitHub Action (M4): composite `action.yml` wrapping `repo`/`status`
  (read-only; replay excluded), SHA-pinned `actions/setup-node` (P1.12),
  `::add-mask::` + env-only secret handling with no `--database-url` flag in
  the process listing (D11), job summary + `::error` annotations rendered by
  the internal `src/action-summary.ts` module (pinned by
  `tests/action-summary.test.ts`), `ok` output + CLI exit-code verdict,
  operator guide `docs/ACTION.md` (versioning, pinning update process,
  tested least-privilege `GRANT` recipe — P1.13), and CI smoke coverage in
  `.github/workflows/action-smoke.yml` exercising the action in-repo in both
  modes. Consume the Action from tag `Duylamneuuu/drizzle-doctor@v0.1.0-alpha.1`;
  a moving `@v1` tag has not been created.
- finding-code registry (P1.11): `FINDING_CODES` and `FINDING_SEVERITIES` in
  `src/types.ts` (also exported from the library entry) are the single
  machine-readable source of truth for all 22 finding codes and their default
  severities. `tests/findings-registry.test.ts` pins the registry against the
  `docs/FINDINGS.md` table and against every code the implementation emits, so
  a rename, silent severity change, undocumented new code, or doc drift fails
  loudly. `docs/FINDINGS.md` records the registry as the compatibility source
  of truth.
- `replay` command (M3): applies the full local migration history from zero on
  an explicitly disposable PostgreSQL database. Requires an explicit
  `--database-url` (never reads `DATABASE_URL`) and `--confirm-destructive`,
  refuses targets whose migration table already has rows, replays in journal
  order with Drizzle breakpoint splitting, and stops at the first failing
  migration with the tag, statement index, SQLSTATE, and a sanitized error.
  New findings: `REPLAY_MIGRATION_FAILED`, `REPLAY_TARGET_NOT_EMPTY`. The
  `replay` report section and findings are pinned by
  `tests/output-contract.test.ts`, unit/integration coverage in
  `tests/replay.test.ts` and `tests/replay.integration.test.ts`, and CLI
  safety guards in `tests/cli.test.ts`.
- filesystem/path error UX (P1.7): new findings `REPO_JOURNAL_UNREADABLE`
  (journal exists but cannot be read, e.g. permissions or not a regular file)
  and `MIGRATION_SQL_UNREADABLE` (referenced SQL file exists but cannot be
  read). Previously an unreadable journal was misreported as
  `REPO_JOURNAL_INVALID_JSON`, and an unreadable SQL file crashed the CLI with
  exit `2` and no report instead of producing an error finding with exit `1`.
  Unreadable local migration input is now always a finding with a hint;
  `docs/OUTPUT_CONTRACT.md` clarifies that exit `2` is reserved for failures
  that prevent any report from being produced.
- actionable finding hints (P1.2) and missing-table limitation (P1.4): every
  finding the tool emits now carries a `hint` (what to inspect next), and the
  `DATABASE_MIGRATIONS_TABLE_MISSING` hint documents that a missing table
  reports only the absence of Drizzle migration metadata, not that the
  database itself is empty. Pinned by `tests/finding-hints.test.ts`. Hint
  contents remain provisional per `docs/OUTPUT_CONTRACT.md`; no finding code,
  severity, or report shape changed.
- CLI usage-error hardening (M2.3/P1.3): a bare invocation with no subcommand
  now reliably shows usage on stderr with exit `2` instead of leaking
  commander's `(outputHelp)` placeholder into stderr, and the behavior is
  pinned by a new `tests/cli.test.ts` regression test. Previously only some
  usage-error paths (`commander.helpDisplayed`, exit `1`) were handled while
  the bare-invocation path (`commander.help`) fell through to a generic
  message writer. No finding code, report shape, or other exit changed.
- report compatibility metadata (P1.5): every JSON report now carries a
  `metadata` object — `toolVersion` (runtime `package.json` version),
  `backend: "postgres"`, and `reportFormatVersion` (mirroring
  `formatVersion`) on all commands, plus `migrationsSchema`/`migrationsTable`
  on `status` and `replay` (from the resolved database snapshot / replay
  target; omitted on `repo`, which never connects). No host, URL, or
  credential material is included (D11). Purely additive per the
  `docs/OUTPUT_CONTRACT.md` evolution policy, so `formatVersion` stays `1`.
  Pinned by `tests/report-metadata.test.ts`; documented in
  `docs/OUTPUT_CONTRACT.md` and `README.md`.
