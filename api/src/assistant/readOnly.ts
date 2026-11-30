// Toda consulta del asistente corre en una transacción READ ONLY con timeout.
//
// La garantía de "solo lectura" no depende del prompt ni del modelo: Postgres rechaza cualquier
// INSERT/UPDATE/DELETE dentro de una transacción READ ONLY ("cannot execute ... in a read-only
// transaction"), y el ROLLBACK final descarta todo igual. El timeout evita que una consulta pesada
// trabe la base de prod mientras hay ventas en vivo.
import type { PoolClient } from 'pg';
import { pool } from '../db.js';

export type ReadOnlyDb = Pick<PoolClient, 'query'>;

const STATEMENT_TIMEOUT_MS = 5000;

export async function withReadOnly<T>(fn: (db: ReadOnlyDb) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    return await fn(client);
  } finally {
    await client.query('ROLLBACK').catch(() => { /* conexión inservible: se libera igual */ });
    client.release();
  }
}
