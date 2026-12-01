import { Client } from 'pg';

import type { DatabaseSnapshot } from './types.js';

export interface PostgresReadOptions {
  connectionString: string;
  schema?: string;
  table?: string;
  timeoutMs?: number;
}

export function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

export async function readPostgresMigrationState(options: PostgresReadOptions): Promise<DatabaseSnapshot> {
  const schema = options.schema ?? 'drizzle';
  const table = options.table ?? '__drizzle_migrations';
  const timeoutMs = options.timeoutMs ?? 10_000;

  const client = new Client({
    connectionString: options.connectionString,
    connectionTimeoutMillis: timeoutMs,
    query_timeout: timeoutMs,
    statement_timeout: timeoutMs,
    application_name: 'drizzle-doctor',
  });

  await client.connect();

  try {
    // Pin a single backend even behind a transaction-pooling proxy. Also
    // prevent SELECT from invoking writing views or row-security policies.
    await client.query('begin read only');
    // Fail rather than accept an incomplete history when RLS would filter
    // rows. This does not bypass policies or grant any additional access.
    await client.query('set local row_security = off');

    // information_schema hides tables this role cannot access. Discover them
    // through the catalog so the read fails rather than reporting false absence.
    const existence = await client.query<{ exists: boolean }>(
      `select exists (
        select 1
        from pg_catalog.pg_class as relation
        join pg_catalog.pg_namespace as namespace on namespace.oid = relation.relnamespace
        where namespace.nspname = $1 and relation.relname = $2
      ) as exists`,
      [schema, table],
    );

    const tableExists = Boolean(existence.rows[0]?.exists);
    if (!tableExists) {
      await client.query('commit');
      return { schema, table, tableExists: false, rows: [] };
    }

    const qualified = `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
    const result = await client.query<{ id: number; hash: string; created_at: string | number | null }>(
      `select id, hash, created_at from ${qualified} order by created_at asc, id asc`,
    );

    const rows = result.rows.map((row) => {
      const createdAt = Number(row.created_at);
      // SQL NULL is not a timestamp; Number(null) would silently invent zero.
      if (row.created_at === null || !Number.isSafeInteger(createdAt)) {
        throw new Error(`Invalid created_at value in ${schema}.${table}: ${String(row.created_at)}`);
      }
      return {
        id: Number(row.id),
        hash: String(row.hash),
        createdAt,
      };
    });

    await client.query('commit');
    return { schema, table, tableExists: true, rows };
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
