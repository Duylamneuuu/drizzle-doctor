# AI Handoff — Start Here

This document is the canonical entry point for coding agents working on `drizzle-doctor`.

Last reviewed: 2026-12-01.

## Maintenance follow-up — 2026-12-01

Merged #93 patches the four development dependency advisories; both full and
production-only audits report zero vulnerabilities. #56 is closed as superseded.
Merged #96 enforces read-only, complete PostgreSQL history inspection and rejects
inaccessible replay history before SQL; #65/#80/#85 are closed as superseded.
Merged #97 consolidates credential diagnostics, #99's mixed percent-escape fixes,
and invalid-authority redaction. Its fresh 209-test suite passed with disposable
PostgreSQL 16 and no skips; #58/#60/#83/#88/#92/#94/#99 are closed as superseded.

Merged #98 hardens Action reporting/isolation and multiline mask-command data;
its 229-test integrated suite and all eight checks passed. #69/#73/#74/#90 are
closed as superseded. Merged #102 preserves the #66/#70 regressions and rejects
escaping/special files and SQL changed before replay; #66/#70 are closed. All
244 tests passed without skips on its integrated head. Internal symlinks remain
supported; this is not a complete filesystem-race sandbox.

Replay safety integration #103 adds bounded client/server queries and a target
session lock while retaining catalog/RLS preflight and contained SQL hashing.
Replay requires a direct/session-pooled connection; transaction pooling is
unsupported for its session lock. Status inspection remains transaction-pool
compatible. Unit regressions retain lifecycle ordering and verify every replay
query carries its deadline, including rollback.

Timestamp hardening: #59 landed null database timestamp rejection without
changing rows; #81 rejects fractional/unsafe parsed local journal timestamps
before database access. Zero and safe-integer boundaries remain supported.
Current stable `drizzle-orm@0.45.4` was rechecked on 2026-12-01.

Text report hardening (#79) escapes C0/C1 controls and Unicode line separators
inside data before joining formatter-owned lines; JSON values are unchanged.

Replay chunk correction (#87) preserves every raw SQL breakpoint chunk, including
BOM/nonbreaking-space prefixes and empty chunks. Differential PostgreSQL tests
match the real Drizzle migrator's failures and statement positions; trimming must
not turn an upstream SQL failure into a replay success.

High-watermark calculation (#72) scans database rows without a variadic call,
avoiding the JavaScript argument-limit crash on very large histories. The
250,000-row regression preserves duplicate-timestamp and skip-hazard errors,
including empty-table and negative-database-timestamp behavior.

Ambiguous SQL-hash diagnostics (#64) retain all matching local migrations in
journal order rather than falsely attributing a database timestamp mismatch to
one arbitrary entry. Unique-match details, timestamp-first identity, summary
counts, finding codes, and error severities are unchanged.

Replay regression coverage (#82/#86) proves unreadable histories execute no
migration SQL, using sequence state that survives rollback, and compares explicit
transaction-control failures against the real stable Drizzle migrator. Neither
runner can undo SQL explicitly committed by a migration: reset the entire
disposable target before retrying. Restricted-role tests use unique role names.

SQL hash variants (#61) match the real stable reader for eight encoding/content
cases, including UTF-8 replacement decoding. Kit 0.31.11 generated-history
coverage (#57) compares journal metadata, hashes, and breakpoints with ORM 0.45.4.
Fresh generation on 2026-12-01 reproduced both committed SQL files byte-for-byte;
these fixtures establish reader compatibility, not successful database execution.

PostgreSQL CI (#62) now exercises 16 and 18 independently on Node 22, with no
claim about untested intermediate majors. Node CI (#71) covers 20/22/24 and
packed consumers on 22/24, retaining the Node 20 support floor. The current
matrix is consolidated in `docs/COMPATIBILITY.md`.

Validation timeout fixes (#63/#67) retain every artifact assertion and the
30-second inspection performance guard; their bounded outer allowances account
for package subprocesses and scale-fixture creation rather than hiding defects.
The pg 8.23.1 patch (#76) retains Node 20 and incorporates upstream TLS-host
validation and connection-lifecycle corrections. Published package source was
reviewed rather than treating a dependency compatibility badge as proof.
Vitest 5 deferral (#78) is bounded to `^5.0.0`; later majors need actual engine
review rather than blanket assumptions. Current Vitest 5.1.2 and Commander
15.1.0 both exclude Node 20, so #105/#106 must not land merely on green checks.
The Node type patch (#100) stays within the existing 26.x development-type
dependency; it does not change supported runtime versions or introduce new API
usage. Release-readiness review (#101) distinguishes historical preparation from
current authorization. The highest-priority remaining task is the maintainer's
release-scope/public-export decision in #5; M2 remains open. No new feature or
release is needed merely to keep automation active.
Keep #95 as the landing/backlog tracker. The public library API decision remains
open before publication. No
publication, release/tag, or milestone completion is authorized; #5 remains
maintainer-gated.

## Historical Kit compatibility evidence (2026-10-13)

- M5.1 stable-line compatibility evidence now includes a frozen PostgreSQL
  history generated by Kit 0.31.11 with ORM 0.45.4; see the explicit matrix in
  `docs/COMPATIBILITY.md` and `tests/fixtures/drizzle-kit-0.31.11/README.md`.
- Local typecheck, build, all 115 non-database tests, and package dry run pass.
  The 11 database integration tests require the PostgreSQL CI service and were
  skipped locally; no database adapter or replay behavior changed.
- No v1 support or policy suppression was added. M5 demand-gated work remains
  gated; npm publication still requires maintainer approval (issue #5).

## 1. Mission

`drizzle-doctor` is an open-source developer tool that diagnoses Drizzle migration integrity before deployment.

The product promise is intentionally narrow:

- deterministic core behavior
- read-only inspection by default
- useful locally and in CI
- no AI/model dependency at runtime
- no hosted SaaS required
- findings should explain what is wrong and why it matters

The most important failure mode today is a Drizzle migration that exists locally but can fall behind the database migration timestamp high-watermark and therefore be skipped.

Do not turn this project into a general schema-diff tool, hosted database dashboard, or automatic production repair system.

## 2. Read order for any agent

Before editing code, read these files in order:

1. `docs/AI_HANDOFF.md` — current mission, state, execution rules
2. `AGENTS.md` — repository-wide agent constraints
3. `README.md` — public product contract and CLI UX
4. `docs/MILESTONES.md` — detailed implementation sequence and acceptance gates
5. `docs/IMPROVEMENTS.md` — prioritized quality/technical improvements
6. `docs/DECISIONS.md` — locked decisions and questions that must not be guessed
7. `docs/ARCHITECTURE.md` — module boundaries and invariants
8. `docs/COMPATIBILITY.md` — verified upstream Drizzle semantics and upgrade checklist
9. `docs/FINDINGS.md` — finding codes and semantics
10. `docs/THREAT_MODEL.md` — security boundaries
11. `docs/AUTOMATION.md` — cloud/automation policy
12. `docs/ROADMAP.md` — high-level public direction
13. relevant source files and tests for the task

If documents disagree, use this precedence:

1. safety/security invariants
2. tests that encode intentional current behavior
3. `README.md` public contract
4. `docs/AI_HANDOFF.md`, `AGENTS.md`, and locked decisions
5. architecture/findings docs
6. roadmap/improvement ideas

Do not silently change an invariant to make a task easier. Document the conflict and choose the safer interpretation.

## 3. Current implementation state

The repository already contains the v0.1 core:

- TypeScript CLI
- local Drizzle journal/SQL audit
- Drizzle-compatible SHA-256 hashing of SQL file contents
- read-only PostgreSQL migration-state reader
- local-vs-database analyzer
- detection of pending/applied/divergent states
- high-watermark skip-hazard detection
- text and JSON output
- deterministic exit codes
- unit tests and PostgreSQL integration CI
- Node 20, 22, and 24 CI coverage
- CodeQL, Dependabot, security/contribution docs

The repository also contains the completed M1 validation milestone:

- M1.1 fixture suite asserting exact finding codes, severities, counters, and exit behavior for every modeled state
- M1.2 upstream semantics verified against the pinned `drizzle-orm@0.45.2` with hash/timestamp equivalence tests
- M1.4 false-positive review and upgrade checklist in `docs/COMPATIBILITY.md`
- CLI exit-code contract enforced for invalid invocations

The repository is still pre-alpha. GitHub Pre-release tag `v0.1.0-alpha.2`
points to verified commit `c6a6211` for source/Action consumption. Do not
assume npm publication, a stable public API, or production-scale compatibility
testing has happened. Do not create a moving `@v1` Action tag.

## 4. Current priority

### Current release gate — 2026-12-01

The reviewed safety, replay, compatibility, validation-timeout, and compatible
dependency work is now integrated on main. The full suite has 300 tests; local
disposable PostgreSQL 16 and CI PostgreSQL 16/18 validation have no skips. CI
retains Node 20/22 and adds Node 24, with packed consumers on 22/24. Full and
production-only dependency audits report zero vulnerabilities. These are mainline
verification results, not a released package or approval to move an Action tag.

M2 remains open under #5. The registry still returns E404 for `drizzle-doctor`;
that is not proof of name ownership or permission to publish. The maintainer must
authorize any npm publication or new release/tag and confirm release scope.
There is a documentation inconsistency to resolve: Q1 in `docs/DECISIONS.md`
places the public-library API decision before stable release, while #5's first
prerelease checklist and earlier handoff wording place it before publication.
Do not silently choose the weaker interpretation or change exports; request the
maintainer's disposition in #5. Commander 15 still excludes Node 20; its major
upgrade remains blocked, and Vitest 5 is deferred by the bounded policy above.

### Historical weekly gate review — 2026-11-06

This snapshot predates the merged fixes recorded in the 2026-12-01 maintenance
follow-up above; use that follow-up for the current landing queue. The report
below retains the evidence and decision at review time.

**2026-11-06 decision — DO NOT RELEASE.** See
[the report](reviews/2026-11-06.md). Main is still `cbfaf07`; no work merged
since the 2026-10-16 review. M2 is not gated only on npm publication: known
unlanded safety corrections prevent a release-ready declaration; development
dependency advisories and the Q1 library-API checklist also need explicit
disposition. M5 remains
incomplete; do not start M6 or invent suppression/adapters without user demand.

Highest-value next task: maintainer review and sequential landing of existing
fixes under #95, then combined-head CI/integration/package validation. Review
#96 (PostgreSQL), #97 plus its stacked follow-up #99 (credentials), #98 (Action),
and #93 (development dependency patches); preserve independent follow-ups such
as #59, #66, #70, #79, and #87. These are proposals, not merged behavior or
approval. Do not duplicate the queue or close superseded PRs before replacements
land. Keep release tracking in #5. npm publication credentials are unavailable
in this environment. No release/tag/version change is justified now.

M4 Action source + GitHub tag `v0.1.0-alpha.2` exist; consumers pin
`@v0.1.0-alpha.2`. A moving `@v1` tag must not be created while still pre-alpha.
Earlier dated handoffs below are historical, not current release clearance.

M2 progress as of 2026-09-04 (see `docs/MILESTONES.md` for detailed status):

- M2.1 delivered: committed lockfile + `npm ci` in CI and sandbox setup
- M2.2 delivered: `tests/packaging.test.ts` (shebang, tarball contents, library export) + `package-smoke` CI job installing the tarball into a consumer project
- M2.3 delivered: CLI hardening checklist fully marked in `docs/MILESTONES.md`; credential sanitization added (`src/sanitize.ts`, P0.7/D11)
- M2.4 delivered: machine-readable output contract defined in `docs/OUTPUT_CONTRACT.md` (exit codes, finding fields, command-level JSON shape, stable vs provisional fields, evolution policy); reports now carry `formatVersion: 1`; shape pinned by `tests/output-contract.test.ts` (P0.8/Q2)
- M2.5 prepared (2026-09-04; hardening release updated 2026-09-16): name availability checked (`drizzle-doctor` free on npm), current version `0.1.0-alpha.2` (package.json + lockfile), `CHANGELOG.md` prerelease sections written, `npm pack --dry-run` clean (43 files: dist/README/LICENSE/package.json), tarball smoke verified by CI `package-smoke` and local CLI runs, provenance (`npm publish --provenance` via GitHub OIDC) recommended but not decided. The npm publish itself remains maintainer-gated (D14/AGENTS.md); no npm publication was performed.

That September preparation assessment is historical, not a current release-ready
declaration. Use the current release gate above and #5 for unresolved checklist
items and maintainer authorization.

Open Dependabot PRs as of 2026-09-04: @types/node 26.4.0 merged (#8). commander 15 still blocked (declares `engines: node >=22.12.0`; do not merge while Node 20 is supported, D9 — commander 14 receives security updates until May 2027, so there is no security pressure). typescript 7.0.2 reviewed as compatible (engines `node >=16.20.0`, CI green on Node 20/22, devDependency only) but left open for the maintainer's toolchain-major decision. Both status notes are recorded on the PRs themselves (#7, #10).

Maintenance run 2026-09-04: no CI failures in repository history (all 60 main + 42 PR runs green); CodeQL green on latest main; local `npm run typecheck`, `npm test` (58 passed), `npm run build`, and `npm pack --dry-run` all pass; no credential leakage found. P1.1 database-row ambiguity tests merged (PR #17).

Weekly maintainer/release review 2026-09-04: no release published — publication is maintainer-gated (D14, `AGENTS.md`, `docs/AUTOMATION.md`) and the automation environment holds no npm publish credentials. All safe preparation is complete (see M2.5 above). Upstream watch: stable `drizzle-orm@0.45.2`/`drizzle-kit@0.31.10` unchanged and still match `docs/COMPATIBILITY.md`; the v1 line (1.0.0-rc.4) is a separate compatibility track (versioned migration table with `name`/`applied_at`, `getMigrationsToRun` name-based skip in the async pg path, `drizzle-kit up` folder migration) — recorded under "Upstream watch" in `docs/COMPATIBILITY.md`, tracked by R2/Q6, not modeled yet.

Maintenance run 2026-09-05: M3 (safe clean replay on disposable PostgreSQL)
implemented on the thread branch — `replay` command (`src/replay.ts`),
`REPLAY_MIGRATION_FAILED`/`REPLAY_TARGET_NOT_EMPTY` findings, `replay` report
section pinned in `docs/OUTPUT_CONTRACT.md`, unit + integration + CLI-guard
tests (all 82 tests green locally against a real PostgreSQL 16 instance;
replay integration joins the CI `postgres-integration` job). Isolation model
chosen and recorded in `docs/DECISIONS.md` Q4: explicitly supplied disposable
target + `--confirm-destructive`; `replay` never reads `DATABASE_URL`. M3 merged
2026-09-05 (PR #21, squash `ebea403`); issue #2 closed as completed. M2
publication remains the next gate before M4 (GitHub Action distribution), which
still depends on a stable enough prerelease.

Maintenance run 2026-09-06: P1.7 filesystem/path error UX delivered —
`inspectMigrationRepository` now reports a journal that exists but cannot be
read as `REPO_JOURNAL_UNREADABLE` (no longer misreported as
`REPO_JOURNAL_INVALID_JSON`) and a referenced SQL file that exists but cannot
be read as `MIGRATION_SQL_UNREADABLE` (no longer an uncaught crash with exit
2). Unreadable migration input is always a finding with a hint and exit 1;
`docs/OUTPUT_CONTRACT.md` exit-2 wording clarified accordingly. Tests added
in `tests/repository.test.ts` and `tests/cli.test.ts` using deterministic
EISDIR fixtures; `docs/FINDINGS.md`, `CHANGELOG.md`, and
`docs/IMPROVEMENTS.md` (P1.7 marked delivered) updated. P1.6 large-history
guard delivered separately (`tests/scale.test.ts`: 2000-migration fixture,
~1s local, no algorithm change needed). Local typecheck, full
unit suite, build, and `npm pack --dry-run` green; main CI and CodeQL green.

Maintenance run 2026-09-06 (daily maintainer, follow-up): PR #23 (P1.7/P1.6)
merged to main as squash `be47f3d` — all required checks green (Node 20/22,
postgres integration, package smoke, CodeQL). Local verification on the new
main head: typecheck, 78 unit tests passed (11 skipped — DB integration
needs `TEST_DATABASE_URL`), build, and `npm audit --omit=dev` (0
vulnerabilities) all green; no credential leakage found (only 127.0.0.1 test
fixtures); all 56 PR-event CI runs in repository history green; CodeQL green
on latest main. Dependabot: commander 15 (#7) and typescript 7.0.2 (#10)
remain open with maintainer-deferred decisions recorded on the PRs; no change
this run. Issues: #5 and #18 are duplicate "release: prepare first npm
prerelease" tracking issues (both open; #18 carries the current M2 status) —
recommend closing #5 as the duplicate; the automation environment has no
issue-close capability, so this is a maintainer action. Issue #3 (GitHub
Action distribution, M4) remains queued behind the M2 publish decision.
No release published (maintainer-gated).

Maintenance run 2026-09-10: PR #27 (@types/node 26.4.0 → 26.4.1) merged as
squash `ec7b892`; main CI and CodeQL green on the new head. Thread branch
rebased onto `ec7b892`; local typecheck, 87 unit tests passed (11 skipped —
DB integration needs `TEST_DATABASE_URL`), build, and `npm pack --dry-run`
all green. PR #26 (M4 Action) has all checks green but is still in draft
state, so the GitHub API rejects merges (405); review comment left
documenting readiness pending a maintainer un-draft. PR #28 (vitest 4 → 5):
new finding — `npm view vitest@5.0.0 engines` declares
`node: ^22.12.0 || ^24.0.0 || >=26.0.0`, conflicting with locked D9 (Node 20
floor); must not merge while Node 20 is supported — review comment left
recommending closure (same category as commander 15, PR #7). PR #7 (commander
15) remains blocked on D9 (engines `node >=22.12.0`); PR #10 (typescript 7)
has no engines conflict (devDependency only, `node >=16.20.0`) but stays held
open per the maintainer's recorded toolchain-major deferral. M2 stays 🚧
solely for the maintainer-authorized publish step (D14); no release
published (maintainer-gated).

Maintenance run 2026-09-12: PR #30 (P1.2 actionable hints on all findings +
P1.4 missing-table limitation doc) merged as `5f7c25c`; PR #26 (M4 GitHub
Action distribution, first increment) un-drafted, rebased onto the new main,
and merged as `7d80ebf` — all 8 CI checks green on the merge head (CodeQL,
CI Node 20/22 + postgres-integration + package-smoke, Action smoke
repo/status modes). Post-merge main CI/CodeQL/Action-smoke runs green on
`7d80ebf`. M4 marked 🚧 (first increment) in `docs/MILESTONES.md`; P1.12/P1.13
marked delivered in `docs/IMPROVEMENTS.md`. Local note: `npm run typecheck`
clean and `npm run build` clean on the merge head; full `npm test` in this
sandbox shows all non-packaging tests green but `tests/packaging.test.ts`
(3 tests) times out at the default 5s vitest timeout — the sandbox runs
single-CPU and three suites each spawn `npm run build`/`npm pack`
concurrently, while the same file passes standalone (~11s) and all
packaging assertions pass in CI's `package-smoke` job; environment/resource
artifact, not a product regression. No release/tag published
(maintainer-gated, D14). Open Dependabot PRs unchanged: #7 (commander 15)
and #28 (vitest 5) blocked on locked D9 (Node 20 floor); #10 (typescript 7)
held per maintainer toolchain-major deferral. Open issues #3 (M4; first
increment now merged, release/tag still gated), #5/#18 (duplicate npm
prerelease trackers, maintainer-gated publish + open Q1 library-API
decision) need maintainer updates/closes — no issue-mutation capability in
the automation toolset.

Maintenance run 2026-09-13: P1.14 secret-pattern regression tests delivered
— new `tests/secret-regression.test.ts` (8 tests, dummy credential
`dd-p1-14-dummy-s3cret-pw` against an unreachable loopback target) asserts
no credential material in text/JSON stdout or stderr across the expected
CLI failure surface (`status` × `--database-url`/`DATABASE_URL` ×
text/JSON; `replay` × text/JSON; successful `repo --json` with a
credential-bearing environment; keyword/value-form redaction; direct
`readPostgresMigrationState`/`replayMigrations` connection-failure
messages). Live probing confirmed operational (exit 2) failures emit an
empty stdout, so `--json` cannot smuggle credentials through a report body.
P1.14 marked ✅ in `docs/IMPROVEMENTS.md`. Local verification:
`npm run typecheck` clean, `npm run build` clean, 102 unit tests passed
(11 skipped — DB integration needs `TEST_DATABASE_URL`,
`tests/packaging.test.ts` excluded — known single-CPU sandbox timeout
artifact, unchanged). Latest main CI/CodeQL runs green on `17c9599`. Open
Dependabot PRs #7 (commander 15) and #28 (vitest 5) stay blocked on locked
D9; #10 (typescript 7) stays held per maintainer deferral — none merged.
No release/tag published (maintainer-gated, D14).

Maintenance run 2026-09-14: PR #32 (P1.14, 8 secret-regression tests)
un-drafted, verified locally (typecheck clean, 8/8 new tests green), and
squash-merged as `827cffa` — post-merge main CI (run 85) and CodeQL (run 76)
green on the merge head. New work on the thread branch: CLI usage-error
hardening (M2.3/P1.3) — a bare invocation with no subcommand now reliably
shows usage on stderr with exit `2` instead of leaking commander's
`(outputHelp)` placeholder into stderr (previously only the
`commander.helpDisplayed` path was mapped while the bare-invocation
`commander.help` path fell through to a generic writer), pinned by a new
`tests/cli.test.ts` regression test asserting exit 2, empty stdout, usage
on stderr, and no placeholder text. `docs/MILESTONES.md` (M2.3 row),
`docs/IMPROVEMENTS.md` (P1.3 marked ✅ with per-row delivery mapping), and
`CHANGELOG.md` (Unreleased entry) updated. Local verification on the thread
head: `npm run typecheck` clean, `npx vitest run --exclude
tests/packaging.test.ts` 103 passed / 11 skipped (DB integration needs
`TEST_DATABASE_URL`; packaging excluded — same known single-CPU sandbox
timeout artifact), `npm run build` clean, `npm pack --dry-run` clean (43
files, `drizzle-doctor-0.1.0-alpha.1.tgz`). No finding code, severity,
report shape, or other exit changed (D7/D8 intact). No release/tag
published (maintainer-gated, D14). Upstream watch: `npm view` still shows
`drizzle-orm` stable `latest` at `0.45.2` (rc line at `1.0.0-rc.5-5935859`
under the `rc5` tag), matching `docs/COMPATIBILITY.md` — no drift, no doc
update needed.

Maintenance run 2026-09-14 (follow-up): PR #33 (M2.3/P1.3 CLI usage-error
hardening) un-drafted and squash-merged as `6866892` — post-merge main CI
(run 87), Action smoke (run 7), and CodeQL (run 78) green on the merge head.
Thread branch reset to the merge head; local validation on it: `npm run
typecheck` clean, `npx vitest run tests/cli.test.ts` 18/18 green, full unit
run `npx vitest run --exclude tests/packaging.test.ts` 103 passed / 11
skipped (DB integration needs `TEST_DATABASE_URL`; packaging excluded — same
known single-CPU sandbox timeout artifact), `npm run build` clean, `npm pack
--dry-run` clean (43 files). Upstream recheck: `drizzle-orm` stable `latest`
still `0.45.2`, pinned devDependency unchanged; v1 rc line active under rc
tags only — no compatibility drift. New fix this segment: README's
Machine-readable output section said `--json` applies to "`repo` or `status`"
only and its field table used "`repo`/`status`"-era "both" scoping — stale
since the M3 `replay` command landed. Updated the README wording and table to
all three commands (`command` = `"repo" | "status" | "replay"`, plus the
`replay`-only section row) so the README matches `docs/OUTPUT_CONTRACT.md`
and actual report shapes; docs-only, no product code touched, no finding
codes/severities/exits changed (D7/D8 intact). Release/tag still
maintainer-gated (D14; issues #3/#5/#18 untouched), Dependabot majors #7/#10
still deferred.

Maintenance run 2026-09-15: P1.5 compatibility metadata delivered on the
thread branch — every JSON report now carries a `metadata` object
(`toolVersion` from runtime `package.json`, `backend: "postgres"`,
`reportFormatVersion` mirroring `formatVersion`) plus
`migrationsSchema`/`migrationsTable` on `status`/`replay` from the resolved
snapshot/target only (omitted on `repo`, which never connects; no hosts,
URLs, or credentials — D11). Purely additive per the OUTPUT_CONTRACT
evolution policy, so `formatVersion` stays `1` (M5.2 "schema/version metadata
if needed" now satisfied). Changed: `src/types.ts` (`ReportMetadata`,
required `DoctorReport.metadata`, library-exported), `src/report.ts`
(builders emit metadata), tests (`tests/report-metadata.test.ts` new, 5
tests; key-list assertions in `tests/output-contract.test.ts` +
`tests/replay.test.ts`; `metadata` added to the `tests/action-summary.test.ts`
fixture), docs (`docs/OUTPUT_CONTRACT.md` `metadata` section + example +
stable-field row, `README.md` field table, `CHANGELOG.md` Unreleased entry,
P1.5 marked ✅ in `docs/IMPROVEMENTS.md`). Local verification:
`npm run typecheck` clean, full `npm test` with `TEST_DATABASE_URL`
**122/122 green across 18 files** (incl. integration), `npm run build`
clean, `npm pack --dry-run` clean (43 files), live CLI smoke confirms
`metadata` on `repo --json` (no location keys) and `status --json` (resolved
schema/table). No finding code, severity, exit, or text format changed
(D7/D8 intact). Upstream watch: `drizzle-orm` stable `latest` still
`0.45.2`, `drizzle-kit` `0.31.10` — no drift. PR #28 (vitest 5) stays blocked
on locked D9 (Node 20 floor); release/tag still maintainer-gated (D14).

Maintenance run 2026-09-16: maintainer published GitHub Pre-release
`v0.1.0-alpha.1` at commit `3d82576`. npm was **not** published. Docs
closeout (this line): ACTION.md / README recipes pin
`Duylamneuuu/drizzle-doctor@v0.1.0-alpha.1`; P2.1 copy-paste recipes;
CHANGELOG `[0.1.0-alpha.1]` expanded to the tagged tree; M2/M4 status
notes updated. Do not create `@v1`. Do not publish to npm.

Maintenance run 2026-09-16 (hardening follow-up): maintainer published GitHub
Pre-release `v0.1.0-alpha.2` at verified commit `c6a6211`. It rejects path-like
journal tags, preserves original journal positions after malformed metadata,
and prevents composite Action input interpolation into Bash source. npm remains
unpublished; no moving `@v1` tag was created. M4 is complete and issue #3 can
be closed.

Weekly maintainer/release review 2026-09-18: main CI and CodeQL are green on
`47f71d0`; its changes since `v0.1.0-alpha.2` are documentation/upstream-watch
updates plus the dev-only `@types/node` 26.5.1 update, so they do not justify a
new release. `npm audit --omit=dev` reports zero vulnerabilities; GitHub
Dependabot alerts are disabled and Code Scanning alert access is unavailable to
the repository integration, so neither is evidence of a clean alert queue.
The only open issue is #5 (the maintainer-gated npm prerelease tracker) and the
only open PR is #10 (TypeScript 7, a dev-only major held for a maintainer
toolchain decision; its existing CI is green). The current `npm test` exposed
that packaging tests can legitimately run a production build for slightly more
than Vitest's default 5 seconds on a slow runner, despite their child-process
timeout being 120 seconds; their two build assertions now use a 30-second test
timeout without reducing any package checks. Local verification after that
correction: typecheck, 114 tests passed (11 PostgreSQL tests skipped without
`TEST_DATABASE_URL`), build, clean 43-file pack surface, and consumer install
smoke. Stable Drizzle remains `drizzle-orm@0.45.2` / `drizzle-kit@0.31.10`;
the v1 rc.5 layout/table and hash-membership migration behavior remain out of
scope as recorded in `docs/COMPATIBILITY.md`. M2 stays active solely for the
maintainer-authorized npm publication decision (D14); no npm release or tag was
created. The next evidence-backed work remains M5/R2 compatibility research,
not a new backend adapter.

Maintenance run 2026-10-09: scheduled automation runs had been ending `failed`
since 2026-09-19 without any agent output (a startup failure outside this
repository; model, schedule and prompt settings live on the automation
platform), so `main` had no merges between 2026-09-18 and 2026-10-09. Automation 3
is now also the watchdog (`docs/AUTOMATION.md`, "Automation watchdog"). Merged
#53, #45, #48 (tsx) and #49 (@types/node); closed #50 (vitest 5 needs Node
>=22.12, D9). The `drizzle-orm` pin moved to 0.45.4 after a tarball diff showed
no migrator or dialect change (`docs/COMPATIBILITY.md`, "Upstream watch
(2026-10-09)"). Check that the next scheduled runs produce agent output.

Do not jump directly to broad adapter support or feature expansion. The active sequence is:

1. M1 — validate v0.1 behavior and fixtures ✅
2. M2 — prerelease/package hardening
3. M3 — safe clean-replay capability ✅
4. M4 — GitHub Action distribution ✅ (`v0.1.0-alpha.2`; npm and `@v1` remain separate maintainer gates)
5. M5 — compatibility/policy hardening
6. M6+ — adapters only when justified by evidence

See `docs/MILESTONES.md` for gates and exact completion criteria.

Maintenance validation 2026-10-14: the P1.6 2,000-migration scale test timed
out under Vitest's default 5-second limit, which includes fixture creation,
before its intended 30-second inspection guard could run. The test now has
an explicit 60-second outer timeout; the migration count, correctness
assertions, and inspection-only performance guard are unchanged. Full local
validation passed (typecheck, 114 tests; 11 PostgreSQL integration tests
skipped without `TEST_DATABASE_URL`, build, and `npm pack --dry-run`). The
scale test took 6 seconds in that passing full-suite run. PostgreSQL and
Node 20/22 coverage remain required CI gates. Those credential-redaction
and fail-safe PostgreSQL fixes have since been superseded or landed; see the
current maintenance follow-up above. npm publication remains maintainer-gated.

### Replay runtime safety integration (2026-11-07)

The current maintenance branch combines #68 (server-side statement cancellation)
and #84 (session-level overlap prevention). Both affect replay's dedicated
connection lifecycle. Keep the source PRs open until this integration is
reviewed and landed; do not merge them independently on top of it.

The integration retains both regression suites and adds a timeout/lock-release
check. Local verification on disposable PostgreSQL 16 passed typecheck, all 130
tests (none skipped), build, package dry-run (43 intended files), and diff
checks. Fresh registry/tarball inspection confirmed stable `drizzle-orm@0.45.4`;
its migrator and PostgreSQL dialect match the installed pin byte-for-byte.
The timeout regression failed before the fix with a still-active backend.

Replay acquires a nonblocking target lock before inspection/DDL, holds it across
per-migration commits, and configures PostgreSQL statement timeouts
alongside client timeouts. These coordinate cooperating replays, not external
writers or SQL that changes session settings/releases locks. The target must
still be explicitly disposable. No finding/JSON/Node support change.

Maintainer landing of safety fixes tracked by #95 remains the priority; npm
publication (#5), release tags, and moving Action tags remain gated.

## 5. Existing GitHub tasks

Open issue tracking the next release gate:

- first npm prerelease preparation (#5) — milestone M2 (GitHub tag exists;
  npm still gated)

GitHub Action packaging issue #3 is closed as completed: milestone M4 was
delivered by the Action source and immutable tag `v0.1.0-alpha.2`. A moving
`@v1` tag and npm publication remain separate maintainer-gated decisions.

The M1 validation issue (#1) is closed as completed; the M3 replay issue (#2)
is closed as completed via PR #21.

Issue #18 (created 2026-09-04) was a duplicate M2-checklist tracker of #5 and
was closed as a duplicate on 2026-09-16. Keep subsequent prerelease progress
and maintainer decisions in #5.

When an issue is assigned, treat the issue as the task scope. When no issue is assigned, choose the first unblocked item in `docs/MILESTONES.md` and prefer creating/updating an issue rather than performing a large untracked change.

## 6. Autonomous execution loop

An agent may work autonomously inside the product contract. Use this loop:

### Step A — understand

- read the required docs
- inspect the current implementation and tests
- inspect the relevant issue/PR if one exists
- identify the smallest coherent deliverable

### Step B — verify assumptions

If the task depends on Drizzle migration semantics, check current upstream Drizzle source before changing behavior.

Do not rely on old blog posts or assumptions when upstream source can answer the question.

### Step C — implement

- keep comparison policy in the pure analyzer where possible
- keep database-specific behavior in thin adapters
- preserve read-only defaults
- avoid new dependencies unless there is a clear user benefit
- keep Node 20+ compatibility unless a deliberate breaking change is approved

### Step D — test

At minimum, ensure:

```bash
npm run typecheck
npm test
npm run build
```

For package-facing changes also run:

```bash
npm pack --dry-run
```

For PostgreSQL behavior, add/run integration coverage.

### Step E — self-review

Before declaring completion, ask:

- Does this change weaken read-only behavior?
- Could it expose a database URL or secret?
- Did a finding code or JSON shape change?
- Could this produce a false sense of safety?
- Does it still work without AI or hosted services?
- Is the behavior tested, not just documented?
- Did scope expand beyond the issue?

### Step F — document

Update the smallest relevant set of:

- tests
- `README.md`
- `docs/FINDINGS.md`
- `docs/ARCHITECTURE.md`
- `docs/THREAT_MODEL.md`
- `docs/DECISIONS.md` when a product/compatibility decision changes
- `CHANGELOG.md`
- milestone status

Do not edit every document mechanically.

### Step G — handoff

A completed task should leave:

- code/tests/docs committed
- CI green or a clearly documented external blocker
- no credentials or generated local artifacts committed
- a concise summary of what changed
- exact commands/tests run
- remaining risks or follow-up work

## 7. Definition of done

A milestone item is not done because code exists. It is done only when all of these are true:

- behavior is implemented
- tests cover success and important failure paths
- CI passes on supported environments
- user-facing behavior is documented when relevant
- security implications are reviewed
- no known P0/P1 regression remains
- acceptance criteria in `docs/MILESTONES.md` are met

### Credential diagnostics regression coverage

CLI parser diagnostics are sanitized before Commander writes them, not only
when connection errors are caught. `tests/sanitize.test.ts` covers short and
malformed userinfo, quoted/escaped fragments, and repeated/overlapping query
passwords, including original mixed/lowercase percent escapes and `+` spaces.
PR #97 also incorporates #99's mixed percent-escape matching and a redaction-only
fallback for invalid PostgreSQL URL hosts/ports. Six invalid-authority cases
failed before that fallback and passed afterward.
Ten query-encoding regressions failed before the follow-up fix in PR #97;
the full suite then passed 178 tests with disposable PostgreSQL 16.
`tests/secret-regression.test.ts` covers usage errors and status/replay
failure paths. Keep the text/JSON connection-failure cases as separate tests
(one CLI subprocess each) without weakening assertions or increasing timeouts.

## 8. Stop and ask for maintainer approval

Do not autonomously perform any of the following unless the task explicitly authorizes it:

- publish to npm
- create a public release/tag intended as a release
- auto-repair or apply production migrations
- run destructive replay against a user-supplied database without explicit disposable-target safeguards
- weaken finding severity to make CI pass
- remove Node 20 support
- rename released finding codes or break documented JSON output
- add telemetry or send repository/database contents to a third party
- introduce paid/hosted runtime requirements
- broaden the project into unrelated schema-management features

If a task requires one of these, prepare the implementation or migration plan where safe, then stop for approval.

## 9. Decision principles

When several implementations are possible, prefer in this order:

1. correctness
2. safety
3. deterministic behavior
4. compatibility with actual Drizzle semantics
5. clear diagnostics
6. low operational complexity
7. low dependency count
8. performance
9. feature breadth

For this project, a smaller trustworthy tool is better than a larger tool that can silently report the wrong migration state.

## 10. What not to optimize for

Do not optimize for:

- commit count
- GitHub activity
- release frequency
- number of supported databases
- number of finding codes
- AI-generated features
- marketing claims before validation

Optimize for reproducible evidence that the tool catches migration-history problems correctly.

### Replay timeout URL-override follow-up (2026-11-07, PR #103)

Independent review reproduced a gap in the original connection-safety
integration: pg connection-string parameters override Client defaults, so
`statement_timeout=0` could leave SQL running after a client read timeout.
Replay now sets the server timeout on the connected session before target
inspection and supplies the read timeout explicitly on every query (including
rollback). Connection and SSL settings remain parsed by pg; its handshake
deadline uses the explicit Client option, not URL parameters.

The timeout regression now covers ordinary URLs, a disabled server timeout,
and conflicting URL deadlines/startup options. It verifies a shorter query
succeeds before the long query fails, server activity stops, the migration
rolls back, later migrations are skipped, and the target lock is released.
The two new cases failed on the previous PR head. Local verification passed
typecheck, all 132 tests across 18 files (none skipped) on disposable PostgreSQL
16, build, package dry-run (43 intended files), and diff checks. Keep maintainer
review and landing gates in place; do not treat green CI as approval.
## Maintenance — 2026-11-03: PostgreSQL safety integration

- Main and the individual safety PRs were green, but combining #65 (catalog
  discovery), #80 (read-only status), and #85 (fail-closed RLS inspection)
  exposed three failing transaction-lifecycle tests coupled to the old query.
- Consolidated those fixes and their regression tests on the maintenance
  branch. Both adapters now require catalog discovery in lifecycle assertions;
  no safety assertions were removed.
- Independent review found replay still mistook privilege-hidden history for
  an empty target. Two new regressions reproduced sequence advancement before
  history insertion failed, with both empty and populated inaccessible tables.
  Replay now uses catalog discovery too and rejects before setup/migration SQL.
- Local verification on Node 22 with a newly initialized disposable PostgreSQL
  16 cluster: typecheck, all **144 tests** (none skipped), build, package dry-run,
  and diff checks passed. The baseline passed all **125 tests** with PostgreSQL.
- PR #96 landed on 2026-12-01 after fresh independent review, all 144 tests
  (none skipped), and eight green checks; #65/#80/#85 are closed as superseded.
  Credential/Action/file/replay safety work remains tracked in issue #95.
- Highest-priority follow-up: integrate the overlapping credential-redaction
  fixes, then Action/file/replay safeguards. Do not start broad
  M5 features while those existing safety patches await landing.
- Registry check confirmed the current stable Drizzle release is still
  `0.45.4`; its published PostgreSQL migrator retains the modeled timestamp/hash
  behavior. No migration-comparison semantics changed. npm publication, release
  tags, Node support changes, and production writes remain gated.
