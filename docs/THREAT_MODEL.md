# Threat model

`drizzle-doctor` reads source-controlled migration files and, in `status` mode, migration metadata from a PostgreSQL database. The project deliberately keeps this boundary small.

## Assets to protect

- database credentials
- production data
- private repository contents
- migration metadata that may reveal internal schema evolution
- CI integrity

## Trust boundaries

### Local migration repository

Migration SQL and journal files are treated as input data for `repo` and `status` checks. The current commands do not execute migration SQL.

Journal and referenced SQL paths must resolve to regular files inside the migrations directory. Inspection rejects paths that resolve outside it, and reads regular files without blocking on special files such as FIFOs.

### PostgreSQL status connection

`status` uses the supplied connection only to discover/read the configured Drizzle migration table. It must not apply migrations or modify application data.

For production use, prefer a database role that can read the migration metadata but cannot modify schema/data.

Table discovery uses PostgreSQL's system catalog rather than the
privilege-filtered `information_schema.tables` view. An existing migration
table without `SELECT` permission must fail inspection (CLI exit `2`), not
produce a missing-table finding or a successful pending-only report.

### Reports and logs

Reports may contain:

- migration tags/timestamps
- hashes
- schema/table names
- sanitized database errors

They must not contain the database URL or credentials.

## Threats and controls

### Accidental production mutation

Control: the status adapter runs metadata queries in a server-enforced
`READ ONLY` transaction. A `SELECT` alone is insufficient: metadata views or
row-security functions can invoke ordinary database writes. Those writes are
rejected during inspection. Least-privilege credentials remain required as
defense in depth; PostgreSQL read-only mode is not a sandbox for untrusted
servers or extensions with external side effects. Mutation belongs outside
the status product contract.

### Credential leakage

Control: connection strings are accepted through arguments/environment but never copied into structured/text reports. Driver errors are sanitized before display (`src/sanitize.ts`): the connection string, its `user:password@` prefix, percent-encoded password forms, and `password=` fragments are redacted, and the original error is never printed. Tests assert the invariant end-to-end (`tests/sanitize.test.ts`, `tests/cli.test.ts`). Tests and bug templates warn against posting real credentials. Documented guidance prefers `DATABASE_URL` over `--database-url` to keep credentials out of shell history and process listings.

Commander parser errors are sanitized before being written, as well as the
final caught diagnostic. Credential inputs are captured before argument parsing
from `DATABASE_URL`, both `--database-url` forms, and PostgreSQL URLs accidentally
pasted into arguments. Usage failures keep stdout empty and retain exit code 2.

The sanitizer covers raw/decoded/percent-encoded userinfo, including short
passwords in identifiable `user:password@` context. Malformed percent escapes in
one component do not bypass other redaction. Short standalone userinfo passwords
are intentionally not replaced globally, to preserve unrelated diagnostic text.
If PostgreSQL URL parsing fails on an invalid host or port, a redaction-only
authority/query extractor still protects the credentials; it does not validate
or authorize the connection.
Query passwords retain their original encoded spelling as well as decoded and
normalized forms, including lowercase/mixed-case percent escapes and `+` spaces.
Every repeated `password`/`pass` query value is redacted, longest-first across
query and userinfo secrets to avoid leaking overlapping suffixes. Partial
`password=`/`pass=` fragments also cover quoted/escaped values and truncated
quotes, even when no connection string was captured. Unit and subprocess regressions live in `tests/sanitize.test.ts` and
`tests/secret-regression.test.ts`.

### Malicious SQL in a repository

Current `repo`/`status` modes hash/read SQL; they do not execute it. The
separate `replay` command changes this threat boundary and therefore must use
an isolated disposable database.

Journal tags are accepted only as root-level file names (no POSIX or Windows
path separators). This prevents malformed repository metadata from making an
audit read, hash, or replay a file outside the configured migrations directory.
Journal and SQL paths are also resolved before reading: their symlink targets
must remain inside the resolved migrations directory. In-directory symlinks
and a symlink supplied as the migrations directory remain supported. Replay
rechecks SQL-file containment when rereading each migration. Escapes are
reported with the existing unreadable-file findings, without exposing the
external target path.

These checks do not sandbox SQL or prevent all concurrent directory-replacement
races during a run. Replay detects SQL content changes before executing each
migration, but still requires a trusted migration history and an isolated
disposable database.

### Terminal control injection

Migration tags, filenames, schema/table identifiers, and database errors are
untrusted display text. Text reports escape C0/C1 control characters and Unicode
line separators so they cannot execute terminal commands or forge report lines.
Formatter-owned newlines remain intact. JSON reports retain the original data
values (with JSON encoding); consumers must apply their own display-context
escaping rather than printing decoded values directly to a terminal.

### SQL identifier injection

Custom migration schema/table names are identifier-quoted before query construction. Values used for metadata lookups are parameterized.

### Compromised dependencies / CI

Controls include Dependabot, CodeQL, least-privilege workflow permissions, and normal review/CI gates. Published GitHub Action/release workflows should pin third-party action revisions according to the project's release security policy before stable distribution.

Database URL masking escapes percent, CR, and LF before emitting workflow-command
data; quoting alone cannot prevent a multiline input from forging a command.

Composite Action inputs are mapped through environment variables and quoted as
Bash array values. Caller-supplied paths/schema/table names are never
interpolated into shell source.

Finding messages include untrusted migration tags, paths and database
identifiers. Plain Action logs escape CR/LF and legacy `##[` command prefixes
so repository input cannot forge GitHub workflow commands. Summary cells encode
ASCII punctuation as character references so findings cannot inject links,
images, HTML, formatting or extra table cells, including in the stdout fallback.
This is presentation-only; JSON findings and intentional, escaped error
annotations retain their original content.

`tests/action-command-execution.test.ts` exercises the actual embedded Bash/Node
summary step with a malicious journal rendered by the built CLI, covering both
summary-file and stdout-fallback paths while preserving intentional annotations.
Unsupported Action modes are rejected with a fixed diagnostic that does not
echo the input, keeping injected workflow commands and accidentally supplied
secrets out of validation logs. Each invocation owns a fresh report; operational
failures cannot reuse a previous passing verdict. Execution tests cover these
controls together, including repeated invocations in the same runner directory.

### False reassurance

A PASS means only that implemented checks found no error-level findings. It is not proof that application schema or migration SQL is logically correct. Documentation and output should avoid presenting the tool as a full database verifier.

## Replay requirements

The `replay` command (milestone M3, `src/replay.ts`) ships and satisfies all
of these:

- execution target is explicitly supplied by the user and must be confirmed
  with `--confirm-destructive`; replay never creates or manages infrastructure
- replay never defaults to `DATABASE_URL` used for `status` — it requires an
  explicit `--database-url` and never reads the environment variable
- clear destructive warning/CLI semantics: the command is visibly distinct
  from `repo`/`status`, and the target must have an empty Drizzle migration
  table or the run is refused
- replay discovers existing metadata through PostgreSQL catalogs, including
  tables hidden from `information_schema` by missing privileges. If the table
  cannot be read, replay fails before setup DDL or migration SQL; an unreadable
  history is never treated as a fresh target. Rollback alone is not a safety
  guard because migration SQL may have nontransactional effects (e.g. sequences)
- credentials are not logged: connection failures and migration errors are
  sanitized before they reach stderr or the JSON report (invariant D11)
- overlapping replay invocations coordinate through a session advisory lock
  before inspecting/creating the migration table. Contention fails before
  mutation; connection closure releases the lock on success or failure. This
  does not exclude external writers or migration SQL that explicitly releases
  session advisory locks, so the target must still be isolated. It is not a
  security boundary against malicious migration SQL.
- failing migration/statement is reported without dumping sensitive data
  unnecessarily (tag, breakpoint-chunk index, SQLSTATE, sanitized message)
- the SQL string read for execution must match the hash from repository
  inspection; a changed file stops replay before executing that migration or
  recording a stale hash (earlier per-migration commits remain)
- test suite includes a guard against accidental use of a production-style
  status URL (`tests/cli.test.ts` asserts replay never reads `DATABASE_URL`)

Replay sets client-side query and PostgreSQL statement timeouts (30 seconds
by default, configurable through the library). Replay enforces the server
timeout on the connected session and the read timeout on each query, so URL
parameters and startup options cannot override these limits. The connection
deadline is supplied directly to the client. These are per-query/statement
limits, not a whole-run deadline. Server-side cancellation lets rollback and
session-lock cleanup proceed after a statement times out. Migration SQL is
trusted input and can change session settings or explicitly release locks;
these safeguards do not make replay a SQL sandbox.

## Security changes

Any change that adds write queries, telemetry, remote execution, automatic repair, or required hosted services changes this threat model and must update this document in the same PR.

### Row-level security and complete history

Both PostgreSQL adapters use `SET LOCAL row_security = off` inside an explicit
read-only inspection transaction. This keeps the setting and metadata queries
on one backend with transaction-pooling proxies, without leaking the setting
to later users of that backend. PostgreSQL then raises an
operational error if row-level security would filter a query, rather than
returning a partial or empty history. This setting does **not** bypass RLS:
roles that cannot see complete history must use an appropriately authorized
inspection role. In particular, replay must not execute SQL merely because
RLS hides existing migration rows. Owners not subject to forced RLS and roles
with legitimate RLS bypass privileges continue to work normally.

Inspection transactions finish before replay setup or migration SQL. An
inspection or transaction-end failure aborts the operation; cleanup attempts
rollback before closing the connection. Inspection itself is not the replay lock; the separate session advisory lock
coordinates cooperating replays only. Isolated disposable targets remain required.

Reference: [PostgreSQL 16 `row_security`](https://www.postgresql.org/docs/16/runtime-config-client.html#GUC-ROW-SECURITY).
Transaction-pooling boundary: [PgBouncer features](https://www.pgbouncer.org/features.html).

### Replay connection affinity

Replay requires a direct PostgreSQL connection or a session-pooling endpoint.
Transaction-pooling endpoints are unsupported: session advisory locks cannot
reliably span replay transactions and may be left on a pooled backend. This
restriction does not apply to read-only `status` inspection, whose explicit
transaction pins its queries and transaction-local RLS guard to one backend.
See the [PgBouncer feature matrix](https://www.pgbouncer.org/features.html).
