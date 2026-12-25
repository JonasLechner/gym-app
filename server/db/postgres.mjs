import pg from 'pg';

export function createPostgres(connectionString, onPoolError) {
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  pool.on('error', onPoolError);
  return {
    query: (sql, values) => pool.query(sql, values),
    async transaction(run) {
      const client = await pool.connect();
      let discard = false;
      try {
        await client.query('BEGIN');
        const result = await run(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          discard = true;
        }
        throw error;
      } finally {
        client.release(discard);
      }
    },
    close: () => pool.end(),
  };
}
