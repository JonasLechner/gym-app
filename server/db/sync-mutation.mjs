import { createHash } from 'node:crypto';
import { SyncError } from './workout-sync-input.mjs';

export const fail = (status, message) => {
  throw new SyncError(status, message);
};
export const first = async (tx, sql, args) => (await tx.query(sql, args)).rows[0];

export async function runSyncMutation(db, userId, kind, input, duplicate, run) {
  const digest = createHash('sha256')
    .update(JSON.stringify([kind, input]))
    .digest();
  try {
    return await db.transaction(async (tx) => {
      await tx.query('SELECT id FROM liftnotes.users WHERE id = $1 FOR UPDATE', [userId]);
      const args = [userId, input.mutation_id];
      const receipt = await first(
        tx,
        `SELECT request_digest, response FROM liftnotes.sync_mutation_receipts
        WHERE user_id = $1 AND mutation_id = $2`,
        args,
      );
      if (receipt) {
        if (!digest.equals(receipt.request_digest))
          fail(409, 'Mutation ID was already used for a different request.');
        return receipt.response;
      }
      const result = await run(tx);
      await tx.query('INSERT INTO liftnotes.sync_mutation_receipts VALUES ($1, $2, $3, $4)', [
        ...args,
        digest,
        result,
      ]);
      return result;
    });
  } catch (error) {
    if (error.code === '23505') fail(409, duplicate);
    throw error;
  }
}

export async function publishChange(
  tx,
  userId,
  mutationId,
  entityType,
  entityId,
  revision,
  operation,
) {
  const { cursor } = await first(
    tx,
    `UPDATE liftnotes.users SET sync_sequence = sync_sequence + 1
    WHERE id = $1 RETURNING sync_sequence::text AS cursor`,
    [userId],
  );
  await tx.query('INSERT INTO liftnotes.sync_changes VALUES ($1, $2, $3, $4, $5, $6, $7)', [
    userId,
    cursor,
    mutationId,
    entityType,
    entityId,
    revision,
    operation,
  ]);
  return cursor;
}
