/**
 * Postgres pool singleton. Created on first use so importing this module never
 * needs DATABASE_URL; calling getPool() without it throws MissingConfigError.
 */
import pg from 'pg';
import { requireEnv } from '@/lib/config/env';

// Survive Next.js dev hot reloads without leaking pools.
const globalForDb = globalThis as unknown as { __concertPrepPool?: pg.Pool };

export function getPool(): pg.Pool {
  if (!globalForDb.__concertPrepPool) {
    const { DATABASE_URL } = requireEnv(['DATABASE_URL']);
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10, idleTimeoutMillis: 30_000 });
    pool.on('error', (err) => console.error('[db] idle client error', err));
    globalForDb.__concertPrepPool = pool;
  }
  return globalForDb.__concertPrepPool;
}

export async function closePool(): Promise<void> {
  await globalForDb.__concertPrepPool?.end();
  globalForDb.__concertPrepPool = undefined;
}

/** Run `fn` inside a transaction on a dedicated client. */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
