const { AsyncLocalStorage } = require('node:async_hooks');
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL before starting CRIB.');

let pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? true : false,
});
const transactionContext = new AsyncLocalStorage();

async function q(text, params = []) {
  const client = transactionContext.getStore() || pool;
  const result = await client.query(text, params);
  const rows = result.rows;
  Object.defineProperties(rows, {
    changes: { value: result.rowCount },
    lastInsertRowid: { value: rows[0]?.id },
  });
  return rows;
}

async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await transactionContext.run(client, work);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function close() {
  await pool.end();
}

function setPoolForTests(testPool) {
  pool = testPool;
}

module.exports = { q, withTransaction, close, setPoolForTests };
