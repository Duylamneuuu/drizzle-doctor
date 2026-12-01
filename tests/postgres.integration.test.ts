import { Client } from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { analyzeDatabaseState } from '../src/analyze.js';
import { readPostgresMigrationState } from '../src/postgres.js';
import type { LocalMigration } from '../src/types.js';

const connectionString = process.env.TEST_DATABASE_URL;
const suite = connectionString ? describe : describe.skip;
const schema = 'drizzle_doctor_test';

function local(idx: number, when: number, tag: string, hash: string): LocalMigration {
  return { idx, when, tag, breakpoints: true, sqlPath: `/tmp/${tag}.sql`, hash };
}

suite('readPostgresMigrationState', () => {
  beforeEach(async () => {
    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(`drop schema if exists "${schema}" cascade`);
      await client.query(`create schema "${schema}"`);
      await client.query(`
        create table "${schema}"."__drizzle_migrations" (
          id serial primary key,
          hash text not null,
          created_at bigint
        )
      `);
      await client.query(
        `insert into "${schema}"."__drizzle_migrations" (hash, created_at) values ($1, $2), ($3, $4)`,
        ['hash-a', 1000, 'hash-b', 2000],
      );
    } finally {
      await client.end();
    }
  });

  afterAll(async () => {
    if (!connectionString) return;
    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(`drop schema if exists "${schema}" cascade`);
    } finally {
      await client.end();
    }
  });

  it('reads the Drizzle migration table without changing it', async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const snapshot = await readPostgresMigrationState({
      connectionString,
      schema,
      table: '__drizzle_migrations',
    });

    expect(snapshot.tableExists).toBe(true);
    expect(snapshot.rows).toEqual([
      { id: 1, hash: 'hash-a', createdAt: 1000 },
      { id: 2, hash: 'hash-b', createdAt: 2000 },
    ]);
  });

  it.each([null, '9007199254740992'])('rejects invalid created_at %s without changing the row', async (createdAt) => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(
        `insert into "${schema}"."__drizzle_migrations" (hash, created_at) values ($1, $2)`,
        ['hash-invalid', createdAt],
      );

      await expect(readPostgresMigrationState({ connectionString, schema })).rejects.toThrow(
        `Invalid created_at value in ${schema}.__drizzle_migrations: ${String(createdAt)}`,
      );
      const result = await client.query(
        `select hash, created_at from "${schema}"."__drizzle_migrations" order by id`,
      );
      expect(result.rows).toEqual([
        { hash: 'hash-a', created_at: '1000' },
        { hash: 'hash-b', created_at: '2000' },
        { hash: 'hash-invalid', created_at: createdAt },
      ]);
    } finally {
      await client.end();
    }
  });

  it('preserves a legitimate zero timestamp', async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(
        `insert into "${schema}"."__drizzle_migrations" (hash, created_at) values ($1, $2)`,
        ['hash-zero', 0],
      );
    } finally {
      await client.end();
    }

    const snapshot = await readPostgresMigrationState({ connectionString, schema });
    expect(snapshot.rows[0]).toEqual({ id: 3, hash: 'hash-zero', createdAt: 0 });
  });

  it('reads a custom-named migration table', async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(`
        create table "${schema}"."custom_migration_log" (
          id serial primary key,
          hash text not null,
          created_at bigint
        )
      `);
      await client.query(
        `insert into "${schema}"."custom_migration_log" (hash, created_at) values ($1, $2)`,
        ['hash-custom', 3000],
      );
    } finally {
      await client.end();
    }

    const snapshot = await readPostgresMigrationState({
      connectionString,
      schema,
      table: 'custom_migration_log',
    });

    expect(snapshot.tableExists).toBe(true);
    expect(snapshot.rows).toEqual([{ id: 1, hash: 'hash-custom', createdAt: 3000 }]);
  });

  it('does not mistake an inaccessible migration table for a missing table', async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const role = 'drizzle_doctor_visibility_reader';
    // Synthetic credentials for this disposable integration database only.
    const restrictedUrl = new URL(connectionString);
    restrictedUrl.username = role;
    restrictedUrl.password = 'doctor_visibility_test';
    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(`CREATE ROLE ${role} LOGIN PASSWORD 'doctor_visibility_test'`);
      try {
        await client.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
        const options = { connectionString: restrictedUrl.toString(), schema };

        await expect(readPostgresMigrationState(options)).rejects.toMatchObject({ code: '42501' });

        const missing = await readPostgresMigrationState({ ...options, table: 'missing_migrations' });
        expect(missing).toEqual({ schema, table: 'missing_migrations', tableExists: false, rows: [] });

        await client.query(`GRANT SELECT ON ${schema}.__drizzle_migrations TO ${role}`);
        const snapshot = await readPostgresMigrationState(options);
        expect(snapshot.tableExists).toBe(true);
        expect(snapshot.rows).toHaveLength(2);
      } finally {
        await client.query(`DROP OWNED BY ${role}`);
        await client.query(`DROP ROLE ${role}`);
      }
    } finally {
      await client.end();
    }
  });

  it('runs metadata reads in a server-enforced read-only transaction', async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(`
        create view "${schema}"."transaction_mode" as
        select 1 as id, current_setting('transaction_read_only') as hash,
               1000::bigint as created_at
      `);
    } finally {
      await client.end();
    }

    const snapshot = await readPostgresMigrationState({
      connectionString, schema, table: 'transaction_mode',
    });

    expect(snapshot.rows).toEqual([{ id: 1, hash: 'on', createdAt: 1000 }]);
  });

  it('rejects database-side writes invoked by a metadata SELECT', async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const client = new Client({ connectionString });
    await client.connect();
    try {
      await client.query(`
        create function "${schema}"."write_during_read"() returns text
        language plpgsql as $$
        begin
          update "${schema}"."__drizzle_migrations" set hash = 'changed-by-select';
          return 'hash-a';
        end
        $$
      `);
      await client.query(`
        create view "${schema}"."side_effecting_log" as
        select 1 as id, "${schema}"."write_during_read"() as hash,
               1000::bigint as created_at
      `);

      await expect(readPostgresMigrationState({
        connectionString, schema, table: 'side_effecting_log',
      })).rejects.toMatchObject({ code: '25006' });

      const result = await client.query<{ hash: string }>(
        `select hash from "${schema}"."__drizzle_migrations" order by id`,
      );
      expect(result.rows).toEqual([{ hash: 'hash-a' }, { hash: 'hash-b' }]);
    } finally {
      await client.end();
    }
  });

  it('still reports an absent migration table', async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const snapshot = await readPostgresMigrationState({
      connectionString, schema, table: 'missing_log',
    });

    expect(snapshot).toEqual({ schema, table: 'missing_log', tableExists: false, rows: [] });
  });

  it('flags a skip hazard against real database rows', async () => {
    if (!connectionString) throw new Error('TEST_DATABASE_URL is required for this test');

    const snapshot = await readPostgresMigrationState({
      connectionString,
      schema,
      table: '__drizzle_migrations',
    });

    const analysis = analyzeDatabaseState(
      [
        // present in the DB (timestamp + hash match rows above)
        local(0, 1000, '0000_first', 'hash-a'),
        // present in the DB
        local(1, 2000, '0001_second', 'hash-b'),
        // missing from the DB and old => Drizzle would skip it
        local(2, 1500, '0002_late', 'hash-c'),
      ],
      snapshot,
    );

    expect(analysis.summary.applied).toBe(2);
    expect(analysis.summary.skippedHazards).toBe(1);
    expect(analysis.findings.some((f) => f.code === 'WOULD_BE_SKIPPED_BY_DRIZZLE')).toBe(true);
  });
});
