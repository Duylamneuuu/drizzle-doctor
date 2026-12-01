# Machine-readable output contract

This document defines the machine-readable (`--json`) output of the `repo`,
`status`, and `replay` commands. It is the contract that CI and other
automation should rely on, so it is pinned by tests
(`tests/output-contract.test.ts`, `tests/cli.test.ts`).

The human-readable text report is intentionally not part of this contract;
only the JSON shape, exit codes, and finding codes are stable machine
surfaces.

## Text rendering

Human-readable reports escape C0/C1 control characters and Unicode line
separators in data as literal `\n`, `\r`, `\t`, or `\uXXXX` sequences. Only
formatter-owned newlines delimit report lines. This prevents terminal escape
execution and forged result lines from untrusted tags, paths, identifiers, or
error messages. JSON values and the machine-readable contract are unchanged;
JSON consumers must escape decoded data for their own display context.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | The command completed and found **no error-level findings** (`ok: true`). |
| `1` | The command completed and found **at least one error-level finding** (`ok: false`). |
| `2` | The command **could not complete**: invalid arguments, missing database URL, connection failure, or another operational error. No report is emitted on stdout. |

Unreadable local migration input (a journal or SQL file that exists but cannot
be read, or a migration directory that cannot be listed) is reported as an
error finding (`REPO_JOURNAL_UNREADABLE`, `MIGRATION_SQL_UNREADABLE`,
`MIGRATIONS_DIR_UNREADABLE`) with a normal report and exit `1`, because the
tool can still describe what it observed. Only failures that prevent any
report from being produced use exit `2`.

Relationship to `ok`:

- exit `0` ⇔ report `ok: true`
- exit `1` ⇔ report `ok: false` (error-level finding present)
- exit `2` ⇔ no report at all (stderr carries a sanitized message)

Warning- and info-level findings do not affect `ok` or the exit code.

## Report shape

The JSON report is a single object on stdout. Top-level fields:

| Field | Present in | Type | Meaning |
| --- | --- | --- | --- |
| `formatVersion` | all | `number` | Shape version of this report (currently `1`). See [Evolution policy](#evolution-policy). |
| `command` | all | `"repo" \| "status" \| "replay"` | Command identity. |
| `ok` | all | `boolean` | `true` when there are no error-level findings. |
| `generatedAt` | all | `string` (ISO-8601) | Time the report was generated. Not deterministic. |
| `metadata` | all | `object` | Compatibility metadata (tool version, backend, migration location). See [`metadata`](#metadata). |
| `repository` | all | `object` | Local repository audit summary. |
| `database` | `status` only | `object` | Database migration-table snapshot. |
| `summary` | `status` only | `object` | Local-vs-database comparison counters. |
| `replay` | `replay` only | `object` | Clean-replay outcome. |
| `findings` | all | `array` | Ordered list of finding objects. |

### `metadata`

Compatibility metadata so CI consumers can correlate reports over time
(P1.5). Carries no host, URL, or credential material — schema/table names
are Drizzle metadata-location identifiers, not secrets (D11).

| Field | Type | Meaning |
| --- | --- | --- |
| `toolVersion` | `string` | `drizzle-doctor` package version that produced the report (read from `package.json` at runtime). |
| `backend` | `"postgres"` | Database backend the report was produced against. |
| `migrationsSchema` | `string` (optional) | Configured Drizzle migration schema. Present on `status` (from the resolved database snapshot) and `replay` (from the replay target); omitted on `repo`, which never connects and must not imply defaults the user did not choose. |
| `migrationsTable` | `string` (optional) | Configured Drizzle migration table. Same presence rules as `migrationsSchema`. |
| `reportFormatVersion` | `number` | Mirrors the top-level `formatVersion` for self-describing consumers. |

### `repository`

| Field | Type | Meaning |
| --- | --- | --- |
| `migrationsDir` | `string` | Resolved migrations directory. |
| `journalPath` | `string` | Resolved `meta/_journal.json` path. |
| `migrationCount` | `number` | Number of valid local migrations read from the journal. |
| `orphanSqlFiles` | `string[]` | Root `.sql` files not referenced by the journal. |

### `database` (status only)

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | `string` | Configured migration schema. |
| `table` | `string` | Configured migration table. |
| `tableExists` | `boolean` | Whether the migration table was found. |
| `rowCount` | `number` | Number of migration rows read. |
| `maxCreatedAt` | `number \| null` | Database migration high-watermark; `null` when the table is missing or empty. |

### `summary` (status only)

| Field | Type | Meaning |
| --- | --- | --- |
| `local` | `number` | Local migrations read. |
| `database` | `number` | Database migration rows read. |
| `applied` | `number` | Local migrations matched by timestamp and hash. |
| `pending` | `number` | Local migrations newer than the database high-watermark. |
| `skippedHazards` | `number` | Local migrations missing in the DB at/below the high-watermark. |
| `hashMismatches` | `number` | Local migrations whose hash differs from the row at the same timestamp. |
| `databaseOnly` | `number` | Database rows with no matching local migration. |

### `replay` (replay only)

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | `string` | Configured migration schema. |
| `table` | `string` | Configured migration table. |
| `total` | `number` | Local migrations the replay attempted to apply. |
| `applied` | `number` | Migrations successfully applied before the run stopped. |
| `blocked` | `string` (optional) | `"TARGET_NOT_EMPTY"` when the target already had migration rows and nothing was applied. |
| `blockedRowCount` | `number` (optional) | Migration rows already present when the run was blocked. |
| `firstFailure` | `object` (optional) | The first failing migration; present only on failure. |

### `firstFailure` (replay only, optional)

| Field | Type | Meaning |
| --- | --- | --- |
| `tag` | `string` | Tag of the failing migration. |
| `statement` | `number` | 1-based index of the failing Drizzle breakpoint chunk, counting empty chunks. |
| `statementCount` | `number` | Total breakpoint chunks in the failing migration, including empty chunks. |
| `code` | `string` (optional) | PostgreSQL SQLSTATE when the driver provided one. |
| `message` | `string` | Sanitized database error message (credential-safe). |

### `findings`

Each finding object has exactly these fields; optional fields are **omitted**
(never emitted as `null`) when absent:

| Field | Type | Meaning |
| --- | --- | --- |
| `code` | `string` | Stable machine identifier (see `docs/FINDINGS.md`). |
| `severity` | `"error" \| "warning" \| "info"` | Severity level. |
| `message` | `string` | What was observed. |
| `hint` | `string` (optional) | What to inspect next. |
| `details` | `object` (optional) | Structured context (ids, timestamps, hashes, tags). |

For `DATABASE_TIMESTAMP_MISMATCH`, unique hash matches retain `tag` and
`localCreatedAt` in `details`. Ambiguous hash matches instead supply a
`localMatches` candidate array; consumers must not assume a singular migration
identity. See [finding semantics](FINDINGS.md#timestamp-mismatch-identity).

## Optional fields

- `database` and `summary` appear only in `status` reports.
- `replay` appears only in `replay` reports.
- `blocked`, `blockedRowCount`, and `firstFailure` appear only when the replay
  outcome needs them; a successful replay omits all three.
- `hint` and `details` appear only when a finding has them.
- `maxCreatedAt` is `null` when there is no database high-watermark.

## Field stability

Stable (treat as API once released):

- exit codes and their meaning
- `formatVersion` and the evolution policy below
- `command`, `ok`
- `metadata.toolVersion`, `metadata.backend`, and the presence/absence rules
  for `metadata.migrationsSchema`/`metadata.migrationsTable` (the exact
  schema/table *values* follow the user's flags/defaults, not the contract)
- finding `code`, `severity`, and the semantics of `message`
- the presence/absence rules for optional sections

Provisional (may change additively before/after release):

- `generatedAt` timing
- exact `hint`/`details` contents
- `firstFailure.code` (SQLSTATE) presence
- any future additive fields

## Evolution policy

- Additive changes (new optional fields, new finding codes) keep the current
  `formatVersion`.
- Breaking shape changes (renaming/removing fields, changing types, changing
  the meaning of `ok` or an exit code) bump `formatVersion` and require
  migration notes in the changelog.
- `formatVersion` identifies the report shape, not the tool version. Consumers
  should reject reports whose `formatVersion` they do not understand.
- Finding codes are a separate API surface governed by `docs/FINDINGS.md`.

## Example

Healthy `repo` report:

```json
{
  "formatVersion": 1,
  "command": "repo",
  "ok": true,
  "generatedAt": "2026-09-04T02:00:00.000Z",
  "metadata": {
    "toolVersion": "0.1.0-alpha.2",
    "backend": "postgres",
    "reportFormatVersion": 1
  },
  "repository": {
    "migrationsDir": "/tmp/drizzle",
    "journalPath": "/tmp/drizzle/meta/_journal.json",
    "migrationCount": 1,
    "orphanSqlFiles": []
  },
  "findings": []
}
```
