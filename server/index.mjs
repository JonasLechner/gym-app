import { createApp } from './app.mjs';
import { createPostgres } from './db/postgres.mjs';
import { createGoogleSignIn } from './google.mjs';

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
};
const origin = required('APP_ORIGIN');
const redirectUri = new URL('/api/auth/google/callback', origin).href;
if (process.env.GOOGLE_REDIRECT_URI && process.env.GOOGLE_REDIRECT_URI !== redirectUri) {
  throw new Error('GOOGLE_REDIRECT_URI must match APP_ORIGIN and the Google callback path.');
}
const google = createGoogleSignIn({
  clientId: required('GOOGLE_CLIENT_ID'),
  clientSecret: required('GOOGLE_CLIENT_SECRET'),
  redirectUri,
});
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
const host = process.env.HOST ?? '127.0.0.1';
// Never log callback URLs, credentials, cookies, or provider error responses.
const logError = (error) =>
  console.error(
    'LiftNotes backend error:',
    /^[0-9A-Z]{5}$/.test(error?.code ?? '') ? error.code : 'internal',
  );
const db = createPostgres(required('DATABASE_URL'), logError);
const app = createApp({ origin, db, google, onError: logError });
await db.query('SELECT 1 FROM liftnotes.sync_mutation_receipts LIMIT 1');
const server = app.listen(port, host, () =>
  console.log(`LiftNotes API listening on ${host}:${port}`),
);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => void db.close()));
}
