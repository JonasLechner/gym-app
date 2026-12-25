import { createHash, randomBytes, randomUUID } from 'node:crypto';

export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export const randomToken = () => randomBytes(32).toString('base64url');
export const isToken = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const digest = (token) => createHash('sha256').update(token, 'ascii').digest();
const publicAccount = ({ id, email }) => ({ id, email });

export function createAccounts(db) {
  return {
    async signIn({ subject, email }, previousToken) {
      if (
        typeof subject !== 'string' ||
        subject.length === 0 ||
        subject.length > 255 ||
        typeof email !== 'string' ||
        !email.trim() ||
        email.length > 320
      )
        throw new Error('Invalid verified identity.');
      const token = randomToken();
      const account = await db.transaction(async (tx) => {
        // Serialize first registration for the provider subject, never for the email address.
        await tx.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('liftnotes:google:' || $1, 0))",
          [subject],
        );
        const existing = (
          await tx.query(
            `SELECT user_id FROM liftnotes.auth_identities
          WHERE provider = 'google' AND provider_subject = $1`,
            [subject],
          )
        ).rows[0];
        let user;
        if (existing) {
          user = (
            await tx.query(
              `UPDATE liftnotes.users SET email = $2, email_verified_at = now()
            WHERE id = $1 RETURNING id, email`,
              [existing.user_id, email],
            )
          ).rows[0];
        } else {
          user = (
            await tx.query(
              `INSERT INTO liftnotes.users (id, email, email_verified_at)
            VALUES ($1, $2, now()) RETURNING id, email`,
              [randomUUID(), email],
            )
          ).rows[0];
          await tx.query(
            `INSERT INTO liftnotes.auth_identities (provider, provider_subject, user_id)
            VALUES ('google', $1, $2)`,
            [subject, user.id],
          );
        }
        await tx.query('SELECT liftnotes.reconcile_starter_library($1)', [user.id]);
        if (isToken(previousToken)) await revoke(tx, previousToken);
        await tx.query(
          `INSERT INTO liftnotes.sessions (id, user_id, token_digest, expires_at)
          VALUES ($1, $2, $3, now() + $4::integer * INTERVAL '1 second')`,
          [randomUUID(), user.id, digest(token), SESSION_SECONDS],
        );
        return publicAccount(user);
      });
      return { account, token };
    },
    async findSession(token) {
      if (!isToken(token)) return null;
      const { rows } = await db.query(
        `SELECT u.id, u.email FROM liftnotes.sessions s
        JOIN liftnotes.users u ON u.id = s.user_id
        WHERE s.token_digest = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
        [digest(token)],
      );
      return rows[0] ? publicAccount(rows[0]) : null;
    },
    async signOut(token) {
      if (isToken(token)) await revoke(db, token);
    },
  };
}

function revoke(db, token) {
  return db.query(
    'UPDATE liftnotes.sessions SET revoked_at = now() WHERE token_digest = $1 AND revoked_at IS NULL',
    [digest(token)],
  );
}
