# Prioritized Improvements

This file captures concrete ways to improve `drizzle-doctor` without inflating scope. It is intentionally prioritized around correctness, safety and distribution quality.

Use it together with `docs/MILESTONES.md`. If an item conflicts with the active milestone, the milestone wins.

## Priority meanings

- **P0** — do before the first meaningful prerelease or before claiming reliability
- **P1** — high-value improvement once P0 gates are satisfied
- **P2** — useful later; implement when evidence or maintenance needs justify it
- **Research** — investigate first; do not implement from assumptions

---

# P0 — correctness and release blockers

## P0.1 Expand the fixture matrix ✅ (completed in M1)

Delivered by M1.1: `tests/m1-matrix.test.ts` and `tests/cli.test.ts` assert exact finding codes, severities, summary counters, and exit behavior for every modeled repository and database state. Fixtures are deterministic and live under `tests`.

## P0.2 Add an upstream semantics verification test/process ✅ (completed in M1)

Delivered by M1.2: `tests/upstream-semantics.test.ts` pins `drizzle-orm@0.45.2` and asserts hash/timestamp equivalence against the real package. `docs/COMPATIBILITY.md` records the verified sources, the finding-to-upstream mapping, the M1.4 false-positive review, and the upgrade checklist.

## P0.3 Commit a lockfile and switch CI to reproducible installs ✅

`package-lock.json` is committed and both CI jobs install with `npm ci` (M2.1). The locked graph is exercised on the Node 20/22 matrix.

## P0.4 Smoke-test the packed package ✅

The unit suite replaces the old dry-run-only step: `tests/packaging.test.ts` builds the CLI, verifies the shebang and bin entry, asserts the tarball contains only intended files, and resolves the library export. A dedicated `package-smoke` CI job then installs the produced tarball into a temporary consumer directory and runs the installed `drizzle-doctor` binary against a real fixture (`--help`, `--version`, `repo --json`).

All three subprocess tests have a bounded 30-second test timeout, including
the `npm pack --dry-run` content check. The default five-second timeout can
expire under concurrent CLI/build load even when the artifact is valid;
artifact assertions remain unchanged and the packaging suite must not be
excluded from validation.

## P0.5 Remove version duplication ✅ (completed in M1)

The CLI reads `--version` from `package.json` at runtime via `createRequire` (no new dependency); `tests/cli.test.ts` asserts `--version` matches package metadata.

## P0.6 Review database URL handling ✅

`DATABASE_URL` remains the recommended path and `--database-url` help text now explains the shell-history/process-list exposure instead of implying it is equally safe. The `--database-url` flag stays for CI workflows that need it; a safer indirect source can be considered later if real workflows ask for it.

Do not invent a complex secret manager integration.

Why: credential safety includes how secrets reach the process, not only report redaction.

## P0.7 Test error sanitization explicitly ✅

`src/sanitize.ts` redacts the connection string, its `user:password@` prefix, percent-encoded password forms, and `password=` fragments from any error thrown while reading database state; `status` wraps driver errors before they reach stderr (the original error is preserved only as `cause`). `tests/sanitize.test.ts` covers adversarial driver messages and `tests/cli.test.ts` asserts a real connection failure never echoes the URL or password.

## P0.8 Define the machine-readable output contract ✅

Delivered by M2.4: `docs/OUTPUT_CONTRACT.md` documents exit codes, command
identity, report top-level fields, finding fields, summary fields,
nullable/optional field rules, and the exit-code↔`ok` relationship. Reports
now carry a `formatVersion: 1` field with a documented evolution policy
(additive changes keep the version; breaking shape changes bump it), and
`tests/output-contract.test.ts` pins the documented shape.

Why: JSON becomes API very quickly once CI users consume it.

---

# P1 — high-value engineering improvements

## P1.1 Add database row ambiguity tests ✅

Delivered: `tests/analyze.test.ts` now covers duplicate timestamp with a
matching local hash, duplicate timestamp with no matching local hash, multiple
database-only rows (raising the high-watermark), hash match at a different
timestamp, and database rows returned out of order (order-independence
asserted).

Why: real migration tables can contain manually modified or historically odd states.

## P1.2 Make diagnostics more actionable without becoming prescriptive ✅

Delivered (2026-09-11): every finding the tool emits now carries a short
stable `hint` (what to inspect next, not a repair prescription), pinned by
`tests/finding-hints.test.ts`. Previously only replay findings and most
(but not all) repository/analyzer findings had hints; the four hint-less
codes (`REPO_JOURNAL_INVALID_SHAPE`, `JOURNAL_DUPLICATE_INDEX`,
`JOURNAL_DUPLICATE_TAG`, `MIGRATIONS_DIR_UNREADABLE`) gained one. The
`DATABASE_MIGRATIONS_TABLE_MISSING` hint also carries the P1.4 limitation
(a missing table does not prove the database itself is empty). Hint
contents remain provisional per `docs/OUTPUT_CONTRACT.md`; no finding code,
severity, or report shape changed.

For each finding, review whether its message answers:

1. what state was observed?
2. why does it matter?
3. what should the developer inspect next?

Avoid automatic repair instructions that imply there is one universally safe fix.

Potential improvement: expose a short stable `hint` plus structured details rather than increasingly long messages.

## P1.3 Add CLI snapshot/behavior tests ✅

Delivered (2026-09-14):

Test user-facing command behavior, not only internal functions
(delivered incrementally in `tests/cli.test.ts`; no snapshot files — semantics
asserted instead of frozen whitespace):

- default command vs `repo` ✅ (bare invocation shows usage on stderr, exit
  `2`; `repo` never runs implicitly)
- `status` ✅ (missing-URL, connection-failure, and D11 no-leak paths)
- `--help` ✅
- `--version` ✅ (matches `package.json`)
- malformed input ✅ (unknown command/option, unreadable journal/SQL,
  malformed journal via `tests/m1-matrix.test.ts`)
- text/JSON output ✅ (parity, exit-code/`ok` relationship, contract shape in
  `tests/output-contract.test.ts`)
- exit codes 0/1/2 ✅ (all three pinned, including the bare-invocation
  regression test)

## P1.4 Clarify missing-table semantics ✅

Delivered (2026-09-11) alongside P1.2: verified against the pinned upstream
`PgDialect.migrate` (`node_modules/drizzle-orm/pg-core/dialect.js` — `CREATE
SCHEMA/TABLE IF NOT EXISTS`, then a single-row high-watermark select, then
apply-everything when the table was just created), matching the existing
`docs/COMPATIBILITY.md` model ("First deploy state; Drizzle would create the
table and apply everything"). The `DATABASE_MIGRATIONS_TABLE_MISSING` hint
now states the limitation explicitly: a missing table reports only that no
Drizzle migration metadata table was found at the configured location — it
does not prove the database itself is empty or safe. Pinned by
`tests/finding-hints.test.ts`; severity stays `info` and all local
migrations are still counted as pending.

A missing migration table is currently informational and all local migrations are considered pending.

Validate this against actual Drizzle first-run behavior and document the limitation: a missing table does not prove the database itself is empty or safe; it only means no Drizzle migration metadata table was found at the configured location.

## P1.5 Add compatibility metadata to diagnostics ✅

Delivered (2026-09-15): every report now carries a `metadata` object —
`toolVersion` (runtime `package.json` version), `backend: "postgres"`, and
`reportFormatVersion` (mirroring `formatVersion`) on all commands, plus
`migrationsSchema`/`migrationsTable` on `status` (from the resolved database
snapshot) and `replay` (from the replay target). `repo` carries no
schema/table keys so it never implies defaults the user did not choose. No
host, URL, or credential material is included (D11). The addition is purely
additive per the `docs/OUTPUT_CONTRACT.md` evolution policy, so
`formatVersion` stays `1`. Pinned by `tests/report-metadata.test.ts`;
`docs/OUTPUT_CONTRACT.md`, `README.md`, and `CHANGELOG.md` document the new
field.

## P1.6 Improve large-history behavior ✅

Delivered (2026-09-06): `tests/scale.test.ts` inspects a synthetic journal of
2000 migrations and asserts no findings, correct migration count, and a
generous linear-time bound (guarding against accidental quadratic behavior).
Measurement: the 2000-migration fixture completes in ~1s locally; no algorithm
change was needed.

Analyzer follow-up (2026-10-14): `tests/analyze.test.ts` also covers a
250,000-row database snapshot. The high-watermark is computed iteratively
while indexing rows, avoiding JavaScript's function-argument limit without
weakening duplicate-timestamp or skip-hazard findings. Empty-table and
negative-timestamp cases pin the existing maximum/null semantics.

Current histories are normally small, so do not prematurely optimize. Still, add one scale test with a large synthetic journal to catch accidental quadratic behavior or huge output growth.

Measure before changing algorithms ✅ (measured; no change needed).

## P1.7 Normalize filesystem/path error UX ✅

Delivered (2026-09-06): `inspectMigrationRepository` now distinguishes a
missing journal (`REPO_JOURNAL_MISSING`) from a journal that exists but cannot
be read (`REPO_JOURNAL_UNREADABLE`) instead of misreporting read failures as
invalid JSON, and a referenced SQL file that exists but cannot be read is a
finding (`MIGRATION_SQL_UNREADABLE`, exit `1`) rather than an uncaught
operational crash (exit `2`). All filesystem read paths produce concise
findings with hints; no internal stack traces reach stderr.

Improve messages for:

- migration directory missing ✅ (journal-missing finding, exit `1`)
- journal missing ✅ (`REPO_JOURNAL_MISSING`)
- journal not readable ✅ (`REPO_JOURNAL_UNREADABLE`)
- referenced SQL unreadable ✅ (`MIGRATION_SQL_UNREADABLE`)
- permission errors ✅ (covered by the unreadable findings above and `MIGRATIONS_DIR_UNREADABLE`)

Output should be concise and should not dump internal stack traces by default ✅.

## P1.8 Add an explicit debug mode only if needed

If external bug reports become hard to diagnose, consider `--debug` or a sanitized diagnostic bundle.

Requirements:

- opt-in
- no secrets
- no full migration SQL unless explicitly requested by the user
- document exactly what is collected

Do not add telemetry.

---

# P1 — architecture hardening

## P1.9 Separate public types from internal implementation details

Before publishing the library export as a supported API, decide whether programmatic imports are actually a product goal.

Options:

- CLI-only package for the first prerelease
- deliberately supported small library API

If keeping library exports:

- export only stable useful types/functions
- document them
- test package-level imports

Why: accidental exports become compatibility obligations.

## P1.10 Introduce backend capability boundaries before adding adapters

Before SQLite/MySQL support, define the minimum interface around:

- migration state loading
- backend identity
- analyzer semantics

Do not build an abstraction framework prematurely. Extract only what a second real adapter demonstrates is shared.

## P1.11 Treat finding codes as a registry ✅

Delivered (2026-09-08): `FINDING_CODES` (all 22 codes) and
`FINDING_SEVERITIES` in `src/types.ts` are the machine-readable single source
of truth (also exported from the library entry), pinned by
`tests/findings-registry.test.ts` against the `docs/FINDINGS.md` table
(codes + severities) and against every code literal the implementation emits
(`src/repository.ts`, `src/analyze.ts`, `src/report.ts`). A rename, silent
severity change, undocumented new code, or doc drift now fails loudly instead
of drifting. `docs/FINDINGS.md` records the registry as the compatibility
source of truth.

Continue documenting each finding in `docs/FINDINGS.md` with:

- code
- severity
- command(s)
- trigger
- interpretation
- structured detail fields where stable

Add tests preventing accidental duplicate finding codes or silent rename once releases begin.

---

# P1 — security and CI hardening

## P1.12 Pin release-critical GitHub Actions more strictly ✅

Delivered (2026-09-12, PR #26): the reusable `action.yml` composite pins
`actions/setup-node` to an immutable commit SHA and `docs/ACTION.md`
documents the pin-update process (resolved SHAs recorded there). The normal
test workflow keeps the project's chosen maintenance policy; the
release/security-sensitive Action surface is strictly pinned.

## P1.13 Add least-privilege PostgreSQL examples ✅

Delivered (2026-09-12, PR #26): `docs/ACTION.md` documents a least-privilege
`GRANT` recipe for `status` checks (`CONNECT` + schema `USAGE` + table
`SELECT`), verified live against PostgreSQL 16 with the exact adapter
queries (write attempt correctly denied). Scoped to the migration metadata
needed — not claimed as one-size-fits-all.

## P1.14 Add secret-pattern regression tests ✅

Delivered (2026-09-13): `tests/secret-regression.test.ts` uses dummy
credentials only (`dd-p1-14-dummy-s3cret-pw` against an unreachable
loopback target) and asserts they never appear in text/JSON stdout or
stderr on any expected CLI failure path: `status` ×
`--database-url`/`DATABASE_URL`-env × text/JSON, `replay` × text/JSON,
successful `repo --json` with a credential-bearing environment present,
plus keyword/value-form redaction and direct
`readPostgresMigrationState`/`replayMigrations` connection-failure
assertions. Live probing confirmed the operational (exit 2) failures
carry no report body on stdout, so `--json` could not smuggle
credentials through a report either. Existing
`tests/sanitize.test.ts` (redactor unit) and `tests/cli.test.ts` (two
flag-based text-mode paths) remain the adjacent coverage.

Use dummy credentials in tests and assert they never appear in text/JSON/stderr outputs for expected failure paths.

This is more useful than adding a generic redaction library prematurely.

---

# P2 — developer experience and adoption

## P2.1 Add copy-paste recipes ✅

Delivered (2026-09-16): concise copy-paste examples for:

- local repo audit ✅ (`README.md`)
- local PostgreSQL status audit ✅ (`README.md`; `DATABASE_URL` preferred)
- GitHub Actions repo-only audit ✅ (`README.md`, `docs/ACTION.md`; pin
  `Duylamneuuu/drizzle-doctor@v0.1.0-alpha.2`)
- GitHub Actions status audit ✅ (same; read-only secret input)

Replay stays optional/advanced in README with disposable-DB safety language
and is **not** part of the Action. npm is unpublished, so local recipes use
the source checkout / tag; Action recipes pin the real GitHub Pre-release
tag. A moving `@v1` tag is not documented as existing.

## P2.2 Create a minimal reproduction helper

If bug reports become difficult, build a helper or documented process that creates a sanitized migration-history reproduction without application data.

This should prefer journal metadata and minimal SQL fixtures over dumping a full repository.

## P2.3 Add structured remediation references

Later, findings may link to stable documentation anchors explaining investigation steps.

Keep report output short; move deep explanations into docs.

## P2.4 Consider configuration only when flags become unwieldy

Do not add a config file now just because developer tools often have one.

A config file becomes justified when users repeatedly need a set of policies/options that are awkward to express in CI and CLI flags.

## P2.5 Documentation site only if navigation becomes a real problem

README + Markdown docs are currently sufficient. A docs framework adds dependencies and maintenance.

Add one only when discoverability is demonstrably limiting usage.

---

# Research queue

These require evidence before implementation.

## R1 — Drizzle backend semantic differences

Research PostgreSQL, SQLite, D1, libSQL and MySQL migration implementations separately. Determine whether timestamp/high-watermark behavior is shared or backend-specific.

Output: a comparison note, not code first.

## R2 — generated journal compatibility over time

Research meaningful `_journal.json` shape changes across supported Drizzle Kit versions.

Evidence (2026-09-04): the stable line (kit 0.31.10 / orm 0.45.2) still
generates and reads the journal format this tool models. The v1 line
(orm/kit 1.0.0-rc.4) introduces a new folder layout without `journal.json`
(via `drizzle-kit up`) plus a versioned migration table (`name`,
`applied_at` added; `created_at` retained). Details and sources:
`docs/COMPATIBILITY.md` → "Upstream watch".

Output: compatibility matrix and fixtures.

## R3 — migration hash edge cases

Verify behavior for:

- line-ending changes
- final newline changes
- encoding assumptions
- statement-breakpoint comments

The tool should match Drizzle exactly, even when a difference seems semantically irrelevant to SQL.

## R4 — provider-specific PostgreSQL behavior

Only investigate Neon/Supabase/etc. when generic PostgreSQL access or permissions produce a concrete difference relevant to migration metadata inspection.

---

# Explicitly rejected improvements for now

Do not implement these unless the product direction changes:

- automatic production migration repair
- AI-generated migration decisions
- required cloud dashboard
- telemetry by default
- schema diffing unrelated to Drizzle migration history
- generic SQL linter
- migration generation
- blanket ignore-all-errors flag
- broad adapter collection with no users

# How an autonomous agent should consume this file

If no task is assigned:

1. check the active milestone in `docs/MILESTONES.md`
2. take the first unfinished P0 item that helps that milestone
3. confirm there is not already an issue/PR for it
4. implement the smallest testable change
5. update docs only where behavior changed
6. leave CI green

Do not work through this file mechanically from top to bottom when an item has become obsolete; verify current repository state first.
