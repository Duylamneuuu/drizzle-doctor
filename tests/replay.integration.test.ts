// M3 end-to-end replay coverage against a real PostgreSQL database. The
// suite is skipped unless TEST_DATABASE_URL is set (CI's postgres-integration
// job, or a local disposable instance).
//
// Migration SQL executes verbatim with the session's default search_path,
// matching the upstream Drizzle migrator (see docs/COMPATIBILITY.md): only
// the Drizzle migration table is created in the configured schema, and any
// other objects land wherever the SQL points them. Fixtures therefore use
// schema-qualified object names (as drizzle-kit generates for custom
// schemas) so assertions are deterministic.
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { quoteIdentifier, readPostgresMigrationState } from '../src/postgres.js';
import { replayMigrations } from '../src/replay.js';
import { inspectMigrationRepository } from '../src/repository.js';

const connectionString = process.env.TEST_DATABASE_URL;
const suite = connectionString ? describe : describe.skip;
const schema = 'drizzle_doctor_replay';
// Unqualified test objects may land in public (verbatim execution); keep it
// clean between runs.
const leftoverPublicTables = ['accounts', 'items', 'custom_t', 'ok_table', 'broken_table', 'never_created', 'never_table', 'first_table', 'early'];

const tempDirs: string[] = [];

async function repoFixture(entries: unknown[], sqlFiles: Record<string, string>): Promise<{ dir: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'drizzle-doctor-replay-'));
  tempDirs.push(root);
  const migrationsDir = path.join(root, 'drizzle');
  await mkdir(path.join(migrationsDir, 'meta'), { recursive: true });
  await writeFile(path.join(migrationsDir, 'meta', '_journal.json'), JSON.stringify({ entries }, null, 2));
  for (const [file, contents] of Object.entries(sqlFiles)) {
    await writeFile(path.join(migrationsDir, file), contents);
  }
  return { dir: migrationsDir };
}

async function resetTarget(client: Client): Promise<void> {
  await client.query(`drop schema if exists "${schema}" cascade`);
  await client.query(`create schema if not exists "${schema}"`);
  for (const table of leftoverPublicTables) {
    await client.query(`drop table if exists public."${table}" cascade`);
  }
}

function migration(entries: Array<{ idx: number; when: number; tag: string }>, sql: Record<string, string>) {
  return repoFixture(
    entries.map((entry) => ({ ...entry, breakpoints: true })),
    sql,
  );
}

/** Qualification helper so fixture SQL matches drizzle-kit custom-schema output. */
function q(name: string): string {
  return `"${schema}"."${name}"`;
}

suite('replayMigrations', () => {
  let client: Client;

  beforeEach(async () => {
    client = new Client({ connectionString });
    await client.connect();
    await resetTarget(client);
  });

  afterEach(async () => {
    // In particular, release locks even when a contention assertion fails.
    await client?.end();
  });

  afterAll(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
    if (!connectionString) return;
    const cleanup = new Client({ connectionString });
    await cleanup.connect();
    try {
      await cleanup.query(`drop schema if exists "${schema}" cascade`);
      for (const table of leftoverPublicTables) {
        await cleanup.query(`drop table if exists public."${table}" cascade`);
      }
    } finally {
      await cleanup.end();
    }
  });

  it.each([false, true])('rechecks containment for an escaping SQL symlink (same content: %s)', async (sameContent) => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }],
      { '0000_first.sql': 'select 1;' },
    );
    const inspection = await inspectMigrationRepository(dir);
    expect(inspection.findings).toEqual([]);
    const sqlPath = inspection.migrations[0]!.sqlPath;
    const outsidePath = path.join(path.dirname(dir), 'outside.sql');
    await writeFile(outsidePath, sameContent ? 'select 1;' : `create table ${q('never_table')}(id integer);`);
    await rm(sqlPath);
    await symlink(outsidePath, sqlPath);

    await expect(replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    })).rejects.toThrow('File resolves outside the configured migrations directory.');

    const snapshot = await readPostgresMigrationState({
      connectionString: connectionString!, schema, table: '__drizzle_migrations',
    });
    expect(snapshot.rows).toEqual([]);
    const target = await client.query<{ target: string | null }>(
      'select to_regclass($1) as target', [`${schema}.never_table`],
    );
    expect(target.rows[0]?.target).toBeNull();

  });

  it.each([
    ['BOM-prefixed SQL', '\uFEFFselect 1;', 1],
    ['nonbreaking-space-prefixed SQL', '\u00A0select 1;', 1],
    ['BOM-only SQL', '\uFEFF', 1],
    ['BOM after an empty chunk', '--> statement-breakpoint\n\uFEFFselect 1;', 2],
  ] as const)('matches upstream rejection of %s without trimming chunks', async (_label, sql, statement) => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_raw' }],
      { '0000_raw.sql': sql },
    );
    const inspection = await inspectMigrationRepository(dir);
    expect(inspection.findings).toEqual([]);

    // Exercise the real pinned migrator, not a hand-written approximation.
    await expect(migrate(drizzle(client), {
      migrationsFolder: dir,
      migrationsSchema: schema,
    })).rejects.toMatchObject({ cause: { code: '42601' } });
    await resetTarget(client);

    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    });
    expect(result).toMatchObject({
      applied: 0,
      firstFailure: { tag: '0000_raw', statement, statementCount: statement, code: '42601' },
    });
    const snapshot = await readPostgresMigrationState({ connectionString: connectionString!, schema });
    expect(snapshot.rows).toEqual([]);
  });

  it('matches upstream success for empty and ASCII-whitespace chunks', async () => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_whitespace' }],
      { '0000_whitespace.sql': '--> statement-breakpoint \tselect 1;\n--> statement-breakpoint\n \t\n--> statement-breakpoint' },
    );
    const inspection = await inspectMigrationRepository(dir);
    await migrate(drizzle(client), { migrationsFolder: dir, migrationsSchema: schema });
    const upstream = await readPostgresMigrationState({ connectionString: connectionString!, schema });
    await resetTarget(client);

    const result = await replayMigrations({
      connectionString: connectionString!, schema, table: '__drizzle_migrations', migrations: inspection.migrations,
    });
    expect(result).toMatchObject({ applied: 1 });
    expect(result.firstFailure).toBeUndefined();
    const replay = await readPostgresMigrationState({ connectionString: connectionString!, schema });
    expect(replay.rows).toEqual(upstream.rows);
  });

  it.each([false, true])('replays healthy history through internal SQL symlinks: %s', async (useSymlinks) => {
    const { dir } = await migration(
      [
        { idx: 0, when: 1000, tag: '0000_first' },
        { idx: 1, when: 2000, tag: '0001_second' },
      ],
      {
        '0000_first.sql': `create table ${q('accounts')}(id serial primary key, name text);`,
        '0001_second.sql': `insert into ${q('accounts')} (name) values ('alice');`,
      },
    );
    if (useSymlinks) {
      await mkdir(path.join(dir, 'sql'));
      for (const file of ['0000_first.sql', '0001_second.sql']) {
        const sourcePath = path.join(dir, file);
        const targetPath = path.join(dir, 'sql', file);
        await rename(sourcePath, targetPath);
        await symlink(targetPath, sourcePath);
      }
    }
    const inspection = await inspectMigrationRepository(dir);

    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    });

    expect(result).toEqual({ schema, table: '__drizzle_migrations', total: 2, applied: 2 });
    expect(inspection.findings).toEqual([]);

    // The replayed database matches the local history: same rows, same hashes.
    const snapshot = await readPostgresMigrationState({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
    });
    expect(snapshot.rows).toHaveLength(2);
    expect(snapshot.rows.map((row) => row.createdAt)).toEqual([1000, 2000]);
    expect(snapshot.rows.map((row) => row.hash)).toEqual(inspection.migrations.map((item) => item.hash));

    const accounts = await client.query(`select name from ${q('accounts')}`);
    expect(accounts.rows).toEqual([{ name: 'alice' }]);

    // The successful run released its session lock: retry reaches the usual
    // non-empty-target refusal rather than an operational contention error.
    const retry = await replayMigrations({
      connectionString: connectionString!, schema, table: '__drizzle_migrations', migrations: inspection.migrations,
    });
    expect(retry.blocked).toBe('TARGET_NOT_EMPTY');
  });

  it.each(['file', 'internal symlink'])('rejects changed SQL via %s before execution or recording its old hash', async (replacement) => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }],
      { '0000_first.sql': `create table ${q('first_table')}(id int);` },
    );
    const inspected = await inspectMigrationRepository(dir);
    const sqlPath = path.join(dir, '0000_first.sql');
    let replacementPath = sqlPath;
    if (replacement === 'internal symlink') {
      await mkdir(path.join(dir, 'sql'));
      replacementPath = path.join(dir, 'sql', 'replacement.sql');
      await rm(sqlPath);
      await symlink(replacementPath, sqlPath);
    }
    await writeFile(replacementPath, `create table ${q('never_table')}(id int);`);

    await expect(replayMigrations({
      connectionString: connectionString!, schema, table: '__drizzle_migrations', migrations: inspected.migrations,
    })).rejects.toThrow('Migration 0000_first changed since repository inspection.');

    const snapshot = await readPostgresMigrationState({ connectionString: connectionString!, schema });
    expect(snapshot.rows).toEqual([]);
    const objects = await client.query<{ original: string | null; changed: string | null }>(
      'select to_regclass($1)::text as original, to_regclass($2)::text as changed',
      [`${schema}.first_table`, `${schema}.never_table`],
    );
    expect(objects.rows[0]).toEqual({ original: null, changed: null });

  });

  it('stops at a changed later migration while retaining correctly hashed earlier work', async () => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }, { idx: 1, when: 2000, tag: '0001_second' }],
      {
        '0000_first.sql': `create table ${q('first_table')}(id int);`,
        '0001_second.sql': `create table ${q('never_table')}(id int);`,
      },
    );
    const inspected = await inspectMigrationRepository(dir);
    await writeFile(path.join(dir, '0001_second.sql'), `insert into ${q('first_table')} values (42);`);

    await expect(replayMigrations({
      connectionString: connectionString!, schema, table: '__drizzle_migrations', migrations: inspected.migrations,
    })).rejects.toThrow('Migration 0001_second changed since repository inspection.');

    const snapshot = await readPostgresMigrationState({ connectionString: connectionString!, schema });
    expect(snapshot.rows).toEqual([{ id: 1, hash: inspected.migrations[0]!.hash, createdAt: 1000 }]);
    const rows = await client.query(`select * from ${q('first_table')}`);
    expect(rows.rows).toEqual([]);

  });

  it.each([false, true])('refuses inaccessible history before migration side effects (populated: %s)', async (populated) => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');
    const role = 'drizzle_doctor_replay_visibility';
    const restrictedUrl = new URL(connectionString);
    restrictedUrl.username = role;
    restrictedUrl.password = 'doctor_replay_visibility_test';
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_probe' }],
      { '0000_probe.sql': `select nextval('${q('side_effect_probe')}');` },
    );
    const inspection = await inspectMigrationRepository(dir);
    await client.query(`create table ${q('__drizzle_migrations')}
      (id serial primary key, hash text not null, created_at bigint)`);
    if (populated) {
      await client.query(`insert into ${q('__drizzle_migrations')} (hash, created_at) values ('existing', 1000)`);
    }
    // Sequence advancement survives rollback, unlike ordinary table writes.
    await client.query(`create sequence ${q('side_effect_probe')}`);
    await client.query(`create role ${role} login password 'doctor_replay_visibility_test'`);
    try {
      const database = await client.query<{ name: string }>('select current_database() as name');
      await client.query(`grant create on database ${quoteIdentifier(database.rows[0]!.name)} to ${role}`);
      await client.query(`grant usage, create on schema "${schema}" to ${role}`);
      await client.query(`grant usage on sequence ${q('side_effect_probe')} to ${role}`);
      // Deliberately grant no privileges on the existing history table.
      const outcome = await replayMigrations({
        connectionString: restrictedUrl.toString(), schema,
        table: '__drizzle_migrations', migrations: inspection.migrations,
      }).then((result) => ({ result }), (error: unknown) => ({ error }));
      const probe = await client.query<{ is_called: boolean }>(`select is_called from ${q('side_effect_probe')}`);
      expect(probe.rows[0]?.is_called).toBe(false);
      expect(outcome).toMatchObject({ error: { code: '42501' } });
      const history = await client.query(`select hash from ${q('__drizzle_migrations')}`);
      expect(history.rows).toEqual(populated ? [{ hash: 'existing' }] : []);
    } finally {
      await client.query(`drop owned by ${role}`);
      await client.query(`drop role ${role}`);
    }
  });

  it('supports custom migration schema and table names', async () => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }],
      { '0000_first.sql': `create table ${q('custom_t')}(id int);` },
    );
    const inspection = await inspectMigrationRepository(dir);

    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: 'custom_migration_log',
      migrations: inspection.migrations,
    });

    expect(result.applied).toBe(1);
    const snapshot = await readPostgresMigrationState({
      connectionString: connectionString!,
      schema,
      table: 'custom_migration_log',
    });
    expect(snapshot.rows).toHaveLength(1);
  });

  it('respects journal order (a later migration may depend on an earlier one)', async () => {
    const { dir } = await migration(
      [
        { idx: 0, when: 1000, tag: '0000_create' },
        { idx: 1, when: 2000, tag: '0001_depend' },
      ],
      {
        '0000_create.sql': `create table ${q('items')}(id serial primary key, label text);`,
        '0001_depend.sql': `insert into ${q('items')} (label) values ('depends-on-create');`,
      },
    );
    const inspection = await inspectMigrationRepository(dir);

    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    });

    expect(result.applied).toBe(2);
  });

  it('splits statements on breakpoints and reports the failing statement index', async () => {
    const { dir } = await migration(
      [
        { idx: 0, when: 1000, tag: '0000_ok' },
        { idx: 1, when: 2000, tag: '0001_broken' },
      ],
      {
        '0000_ok.sql': `create table ${q('ok_table')}(id int);`,
        // chunk 1 succeeds, chunk 3 fails, chunk 4 must never run.
        '0001_broken.sql': [
          `create table ${q('broken_table')}(id int);`,
          '--> statement-breakpoint',
          `insert into ${q('broken_table')} values (1);`,
          '--> statement-breakpoint',
          `select * from ${q('missing_rel')};`,
          '--> statement-breakpoint',
          `create table ${q('never_created')}(id int);`,
        ].join('\n'),
      },
    );
    const inspection = await inspectMigrationRepository(dir);

    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    });

    expect(result.applied).toBe(1);
    expect(result.firstFailure).toMatchObject({
      tag: '0001_broken',
      statement: 3,
      statementCount: 4,
      code: '42P01', // undefined_table
    });

    // Returning a migration failure also releases the session lock.
    const retry = await replayMigrations({
      connectionString: connectionString!, schema, table: '__drizzle_migrations', migrations: inspection.migrations,
    });
    expect(retry.blocked).toBe('TARGET_NOT_EMPTY');

    // Migration 0000 committed (per-migration transaction); 0001 rolled back,
    // so the post-failure chunk never ran.
    const neverExists = await client.query(
      `select exists (select 1 from information_schema.tables where table_schema = $1 and table_name = $2)`,
      [schema, 'never_created'],
    );
    expect(neverExists.rows[0]?.exists).toBe(false);
  });

  it.each(['replay', 'upstream'] as const)('%s cannot roll back SQL committed by the migration itself', async (mode) => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_explicit_commit' }],
      {
        '0000_explicit_commit.sql': [
          `create table ${q('explicitly_committed')}(id int);`,
          'commit;',
          `insert into ${q('missing_table')} values (1);`,
          `create table ${q('after_failure')}(id int);`,
        ].join('\n--> statement-breakpoint\n'),
      },
    );
    const inspection = await inspectMigrationRepository(dir);
    expect(inspection.findings).toEqual([]);

    if (mode === 'replay') {
      const result = await replayMigrations({
        connectionString: connectionString!,
        schema,
        table: '__drizzle_migrations',
        migrations: inspection.migrations,
      });
      expect(result.applied).toBe(0);
      expect(result.firstFailure).toMatchObject({
        tag: '0000_explicit_commit',
        statement: 3,
        statementCount: 4,
        code: '42P01',
      });
    } else {
      await expect(migrate(drizzle(client), {
        migrationsFolder: dir,
        migrationsSchema: schema,
      })).rejects.toMatchObject({ cause: { code: '42P01' } });
    }

    // Both runners forward transaction-control SQL verbatim. Their rollback
    // attempts cannot undo the migration's COMMIT, even with no history row.
    const tables = await client.query<{ table_name: string }>(
      'select table_name from information_schema.tables where table_schema = $1 order by table_name',
      [schema],
    );
    expect(tables.rows.map((row) => row.table_name)).toEqual([
      '__drizzle_migrations', 'explicitly_committed',
    ]);
    const history = await client.query(`select * from ${q('__drizzle_migrations')}`);
    expect(history.rows).toEqual([]);
  });

  it('rolls back the failing migration but keeps earlier committed migrations', async () => {
    const { dir } = await migration(
      [
        { idx: 0, when: 1000, tag: '0000_first' },
        { idx: 1, when: 2000, tag: '0001_bad_syntax' },
        { idx: 2, when: 3000, tag: '0002_never' },
      ],
      {
        '0000_first.sql': `create table ${q('first_table')}(id int);`,
        '0001_bad_syntax.sql': 'this is not valid sql;',
        '0002_never.sql': `create table ${q('never_table')}(id int);`,
      },
    );
    const inspection = await inspectMigrationRepository(dir);

    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    });

    expect(result.applied).toBe(1);
    expect(result.firstFailure?.tag).toBe('0001_bad_syntax');
    expect(result.firstFailure?.statement).toBe(1);

    // 0000 is committed; 0002 never ran.
    const count = await client.query(`select count(*)::int as n from "${schema}"."__drizzle_migrations"`);
    expect(count.rows[0]?.n).toBe(1);
    const neverExists = await client.query(
      `select exists (select 1 from information_schema.tables where table_schema = $1 and table_name = $2)`,
      [schema, 'never_table'],
    );
    expect(neverExists.rows[0]?.exists).toBe(false);
  });

  it('executes unqualified migration SQL verbatim (lands in the session search_path, like Drizzle)', async () => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }],
      { '0000_first.sql': 'create table plain_table(id int);' },
    );
    const inspection = await inspectMigrationRepository(dir);

    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    });

    expect(result.applied).toBe(1);
    // The unqualified table was created in public (default search_path),
    // exactly as the upstream migrator would.
    const exists = await client.query(
      `select exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'plain_table')`,
    );
    expect(exists.rows[0]?.exists).toBe(true);
    await client.query('drop table if exists public.plain_table cascade');
  });

  it('refuses overlapping replay of the same target before either run records a migration', async () => {
    await client.query(`create table ${q('__drizzle_migrations')} (
      id serial primary key, hash text not null, created_at bigint
    )`);
    await client.query(`create table ${q('effects')} (id int)`);

    // Hold both migrations at a database-side gate. This reproduces the
    // empty-table race without relying on sleep durations or query timing.
    const gateNamespace = 1863202768;
    const session = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
    const pid = session.rows[0]!.pid;
    await client.query('select pg_advisory_lock($1, $2)', [gateNamespace, pid]);
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }],
      { '0000_first.sql': `select pg_advisory_xact_lock(${gateNamespace}, ${pid}); insert into ${q('effects')} values (1);` },
    );
    const inspection = await inspectMigrationRepository(dir);
    const options = {
      connectionString: connectionString!, schema, table: '__drizzle_migrations', migrations: inspection.migrations,
    };
    const waitingAtGate = async () => {
      const result = await client.query<{ n: number }>(
        `select count(*)::int as n from pg_locks
         where locktype = 'advisory' and classid = $1 and objid = $2 and not granted`,
        [gateNamespace, pid],
      );
      return result.rows[0]!.n;
    };

    const first = replayMigrations(options);
    // Handle unexpected early rejection immediately; outcomes below still
    // assert the original result after releasing the gate.
    void first.catch(() => undefined);
    let second: ReturnType<typeof replayMigrations> | undefined;
    let secondFinished = false;
    let outcomes: PromiseSettledResult<Awaited<typeof first>>[] = [];
    try {
      await vi.waitFor(async () => expect(await waitingAtGate()).toBe(1), { timeout: 5_000 });
      second = replayMigrations(options);
      void second.then(
        () => { secondFinished = true; },
        () => { secondFinished = true; },
      );
      await vi.waitFor(async () => {
        expect(secondFinished || (await waitingAtGate()) === 2).toBe(true);
      }, { timeout: 5_000 });
    } finally {
      await client.query('select pg_advisory_unlock($1, $2)', [gateNamespace, pid]);
      outcomes = await Promise.allSettled(second ? [first, second] : [first]);
    }

    expect(outcomes[0]).toMatchObject({ status: 'fulfilled', value: { applied: 1 } });
    expect(outcomes[1]).toMatchObject({
      status: 'rejected', reason: { message: 'Another replay is already running against this migration table.' },
    });
    const effects = await client.query(`select count(*)::int as n from ${q('effects')}`);
    expect(effects.rows[0]?.n).toBe(1);
    const history = await client.query(`select count(*)::int as n from ${q('__drizzle_migrations')}`);
    expect(history.rows[0]?.n).toBe(1);
  });

  it.each(['__drizzle_migrations', 'history_'.repeat(10)])('locks PostgreSQL identifier aliases before creating target %s', async (table) => {
    // Hold the lock under the actual (possibly truncated) PostgreSQL name,
    // then replay with the original input. No schema/table may be created.
    const key = await client.query<{ key: number }>(
      `select hashtext(format('%I.%I', $1::name, $2::name)) as key`, [schema, table],
    );
    await client.query("select pg_advisory_lock(hashtext('drizzle-doctor/replay'), $1)", [key.rows[0]!.key]);
    try {
      await expect(replayMigrations({ connectionString: connectionString!, schema, table, migrations: [] }))
        .rejects.toThrow('Another replay is already running against this migration table.');
      const tables = await client.query('select table_name from information_schema.tables where table_schema = $1', [schema]);
      expect(tables.rows).toEqual([]);

      // A different metadata table has an independent lock.
      const other = await replayMigrations({ connectionString: connectionString!, schema, table: 'other_history', migrations: [] });
      expect(other.applied).toBe(0);
      expect(other.blocked).toBeUndefined();
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('drizzle-doctor/replay'), $1)", [key.rows[0]!.key]);
    }
  });

  it('releases the replay lock after an operational failure', async () => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }],
      { '0000_first.sql': 'select 1;' },
    );
    const inspection = await inspectMigrationRepository(dir);
    const options = {
      connectionString: connectionString!, schema, table: '__drizzle_migrations', migrations: inspection.migrations,
    };
    await expect(replayMigrations({
      ...options,
      migrations: [{ ...inspection.migrations[0]!, sqlPath: path.join(dir, 'missing.sql') }],
    })).rejects.toThrow();
    expect(await replayMigrations(options)).toMatchObject({ applied: 1 });
  });

  it.each([
    ['ordinary URL', {}],
    ['disabled server timeout', { statement_timeout: '0' }],
    ['conflicting URL deadlines', {
      statement_timeout: '0',
      query_timeout: '1',
      connect_timeout: '0',
      connectionTimeoutMillis: '0',
      options: '-c statement_timeout=0',
    }],
  ])('cancels timed-out statements and rolls back with %s', async (_label, parameters) => {
    const replayUrl = new URL(connectionString!);
    for (const [key, value] of Object.entries(parameters)) replayUrl.searchParams.set(key, value);
    const { dir } = await migration(
      [
        { idx: 0, when: 1000, tag: '0000_slow' },
        { idx: 1, when: 2000, tag: '0001_never' },
      ],
      {
        '0000_slow.sql': `select pg_sleep(0.05);
create table ${q('slow_table')}(id int);
--> statement-breakpoint
select pg_sleep(5);`,
        '0001_never.sql': `create table ${q('never_table')}(id int);`,
      },
    );
    const inspection = await inspectMigrationRepository(dir);
    const result = await replayMigrations({
      connectionString: replayUrl.toString(),
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
      timeoutMs: 250,
    });

    expect(result.applied).toBe(0);
    expect(result.firstFailure?.tag).toBe('0000_slow');
    expect(result.firstFailure?.statement).toBe(2);
    // A client-side read timeout alone leaves pg_sleep running after replay
    // returns. Check server activity rather than relying on a timing threshold.
    const active = await client.query(`
      select pid from pg_stat_activity
      where application_name = 'drizzle-doctor-replay' and datname = current_database()
        and state = 'active' and query = 'select pg_sleep(5);'
    `);
    expect(active.rows).toEqual([]);
    const tables = await client.query(
      `select table_name from information_schema.tables
       where table_schema = $1 and table_name in ('slow_table', 'never_table')`,
      [schema],
    );
    expect(tables.rows).toEqual([]);
    const count = await client.query(`select count(*)::int as n from "${schema}"."__drizzle_migrations"`);
    expect(count.rows[0]?.n).toBe(0);
    // A timed-out replay must release its session lock, not just stop SQL.
    await expect(replayMigrations({
      connectionString: replayUrl.toString(),
      schema,
      table: '__drizzle_migrations',
      migrations: [],
    })).resolves.toMatchObject({ applied: 0, total: 0 });
  });

  it('refuses a target whose migration table already has rows', async () => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }],
      { '0000_first.sql': `create table ${q('early')}(id int);` },
    );
    await client.query(`
      create table "${schema}"."__drizzle_migrations" (
        id serial primary key, hash text not null, created_at bigint
      )
    `);
    await client.query(`insert into "${schema}"."__drizzle_migrations" (hash, created_at) values ('h', 1000)`);

    const inspection = await inspectMigrationRepository(dir);
    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    });

    expect(result.applied).toBe(0);
    expect(result.blocked).toBe('TARGET_NOT_EMPTY');
    expect(result.blockedRowCount).toBe(1);

    // Nothing was applied on top of the existing row.
    const count = await client.query(`select count(*)::int as n from "${schema}"."__drizzle_migrations"`);
    expect(count.rows[0]?.n).toBe(1);
    const earlyExists = await client.query(
      `select exists (select 1 from information_schema.tables where table_schema = $1 and table_name = $2)`,
      [schema, 'early'],
    );
    expect(earlyExists.rows[0]?.exists).toBe(false);
  });

  it('accepts an empty migration table as clean and never echoes the connection string', async () => {
    const { dir } = await migration(
      [{ idx: 0, when: 1000, tag: '0000_first' }],
      { '0000_first.sql': 'select 1;' },
    );
    await client.query(`
      create table "${schema}"."__drizzle_migrations" (
        id serial primary key, hash text not null, created_at bigint
      )
    `);
    const inspection = await inspectMigrationRepository(dir);

    const result = await replayMigrations({
      connectionString: connectionString!,
      schema,
      table: '__drizzle_migrations',
      migrations: inspection.migrations,
    });

    expect(result.applied).toBe(1);
    expect(result.firstFailure).toBeUndefined();
    // Sanitization invariant: failure messages never carry the credential material.
    expect(JSON.stringify(result)).not.toContain(connectionString);
  });

  it.each([false, true])('fails before executing SQL when migration metadata is hidden (populated: %s)', async (populated) => {
    const role = `drizzle_doctor_replay_${randomUUID().replaceAll('-', '')}`;
    await client.query(`create role ${role}`);
    try {
      const database = await client.query<{ name: string }>('select current_database() as name');
      await client.query(`grant create on database ${quoteIdentifier(database.rows[0]!.name)} to ${role}`);
      await client.query(`grant usage, create on schema "${schema}" to ${role}`);
      await client.query(`create table ${q('__drizzle_migrations')} (id serial primary key, hash text not null, created_at bigint)`);
      if (populated) {
        await client.query(`insert into ${q('__drizzle_migrations')} (hash, created_at) values ('existing', 1000)`);
      }
      await client.query(`create sequence ${q('replay_probe')}`);
      await client.query(`grant usage on sequence ${q('replay_probe')} to ${role}`);
      const { dir } = await migration(
        [{ idx: 0, when: 2000, tag: '0000_probe' }],
        // Sequence changes survive rollback: detect execution even if the
        // bookkeeping INSERT later fails and rolls back the transaction.
        { '0000_probe.sql': `select nextval('${q('replay_probe')}');` },
      );
      const inspection = await inspectMigrationRepository(dir);
      const restrictedUrl = new URL(connectionString!);
      const existingOptions = restrictedUrl.searchParams.get('options') ?? '';
      restrictedUrl.searchParams.set('options', `${existingOptions} -c role=${role}`.trim());
      const restricted = new Client({ connectionString: restrictedUrl.toString() });
      await restricted.connect();
      try {
        const visible = await restricted.query(
          'select 1 from information_schema.tables where table_schema = $1 and table_name = $2',
          [schema, '__drizzle_migrations'],
        );
        expect(visible.rows).toEqual([]);
      } finally {
        await restricted.end();
      }

      await expect(replayMigrations({
        connectionString: restrictedUrl.toString(),
        schema,
        table: '__drizzle_migrations',
        migrations: inspection.migrations,
      })).rejects.toMatchObject({ code: '42501' });

      const probe = await client.query(`select is_called from ${q('replay_probe')}`);
      expect(probe.rows).toEqual([{ is_called: false }]);
      const count = await client.query(`select count(*)::int as n from ${q('__drizzle_migrations')}`);
      expect(count.rows).toEqual([{ n: populated ? 1 : 0 }]);

      if (populated) {
        await client.query(`grant select on ${q('__drizzle_migrations')} to ${role}`);
        const blocked = await replayMigrations({
          connectionString: restrictedUrl.toString(),
          schema,
          table: '__drizzle_migrations',
          migrations: inspection.migrations,
        });
        expect(blocked).toMatchObject({ applied: 0, blocked: 'TARGET_NOT_EMPTY', blockedRowCount: 1 });
        const stillUntouched = await client.query(`select is_called from ${q('replay_probe')}`);
        expect(stillUntouched.rows).toEqual([{ is_called: false }]);
      }
    } finally {
      await client.query(`drop owned by ${role}`);
      await client.query(`drop role ${role}`);
    }
  });
});
