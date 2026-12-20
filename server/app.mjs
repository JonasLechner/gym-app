import express from 'express';
import { parseCookie } from 'cookie';
import { createAccounts, isToken, randomToken, SESSION_SECONDS } from './db/accounts.mjs';
import { readSnapshot } from './db/snapshot.mjs';
import {
  listExerciseConflicts,
  parseExerciseMutation,
  pushExercise,
  resolveExerciseConflict,
} from './db/exercise-sync.mjs';
import { listWorkoutConflicts, pushWorkout, resolveWorkoutConflict } from './db/workout-sync.mjs';
import {
  parseWorkoutMutation,
  parseConflictResolution,
  SyncError,
} from './db/workout-sync-input.mjs';

const FLOW_SECONDS = 600;
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;

export function createApp({ origin, db, google, onError = () => {} }) {
  const url = new URL(origin);
  const secure = url.protocol === 'https:';
  if (
    origin !== url.origin ||
    (!secure &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw new Error('APP_ORIGIN must be an HTTPS origin or an HTTP loopback origin.');
  const app = express();
  const accounts = createAccounts(db);
  const prefix = secure ? '__Host-' : '';
  const flowCookie = `${prefix}liftnotes_oauth`;
  const sessionCookie = `${prefix}liftnotes_session`;
  const cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
  const cookies = (req) => parseCookie(req.headers.cookie ?? '');
  app.disable('x-powered-by');
  app.use('/api', (_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });

  app.get('/api/auth/google/start', async (_req, res) => {
    const state = randomToken();
    const nonce = randomToken();
    const { url, codeVerifier } = await google.begin({ state, nonce });
    res.cookie(flowCookie, [state, nonce, codeVerifier, Date.now()].join(':'), {
      ...cookie,
      maxAge: FLOW_SECONDS * 1000,
    });
    res.redirect(302, url);
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    const jar = cookies(req);
    const [state, nonce, codeVerifier, started, extra] = (jar[flowCookie] ?? '').split(':');
    const age = Date.now() - Number(started);
    const { code, state: returnedState, error } = req.query;
    res.clearCookie(flowCookie, cookie);
    if (
      error ||
      extra !== undefined ||
      !isToken(state) ||
      !isToken(nonce) ||
      state !== returnedState ||
      !verifierPattern.test(codeVerifier ?? '') ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > FLOW_SECONDS * 1000 ||
      typeof code !== 'string' ||
      code.length === 0 ||
      code.length > 4096
    )
      return res.status(400).json({ error: 'Sign-in request expired or invalid. Start again.' });
    let identity;
    try {
      identity = await google.verify({ code, codeVerifier, nonce });
    } catch {
      return res.status(401).json({ error: 'Google sign-in could not be verified. Start again.' });
    }
    const { token } = await accounts.signIn(identity, jar[sessionCookie]);
    res.cookie(sessionCookie, token, { ...cookie, maxAge: SESSION_SECONDS * 1000 });
    res.redirect(303, '/');
  });

  const requireOrigin = (req, res, next) => {
    if (req.get('origin') !== origin)
      return res.status(403).json({ error: 'Invalid request origin.' });
    next();
  };
  const requireSession = async (req, res, next) => {
    const account = await accounts.findSession(cookies(req)[sessionCookie]);
    if (!account) return res.status(401).json({ error: 'Sign in required.' });
    const expectedAccount = req.get('x-liftnotes-account');
    if (expectedAccount !== undefined && expectedAccount !== account.id)
      return res.status(403).json({ error: 'The signed-in account changed.' });
    res.locals.account = account;
    next();
  };
  app.post('/api/auth/sign-out', requireOrigin, requireSession, async (req, res) => {
    await accounts.signOut(cookies(req)[sessionCookie]);
    res.clearCookie(sessionCookie, cookie);
    res.sendStatus(204);
  });
  app.get('/api/auth/session', requireSession, (_req, res) => res.json(res.locals.account));
  app.get('/api/sync/snapshot', requireSession, async (_req, res) => {
    res.json(await readSnapshot(db, res.locals.account.id));
  });
  const json = express.json({ limit: '1mb' });
  app.post('/api/sync/workouts', requireOrigin, requireSession, json, async (req, res) => {
    res.json(await pushWorkout(db, res.locals.account.id, parseWorkoutMutation(req.body)));
  });
  app.get('/api/sync/workout-conflicts', requireSession, async (_req, res) => {
    res.json(await listWorkoutConflicts(db, res.locals.account.id));
  });
  app.post(
    '/api/sync/workout-conflicts/:id/resolve',
    requireOrigin,
    requireSession,
    json,
    async (req, res) => {
      const input = parseConflictResolution(req.params.id, req.body);
      res.json(await resolveWorkoutConflict(db, res.locals.account.id, input));
    },
  );
  app.post('/api/sync/exercises', requireOrigin, requireSession, json, async (req, res) => {
    res.json(await pushExercise(db, res.locals.account.id, parseExerciseMutation(req.body)));
  });
  app.get('/api/sync/exercise-conflicts', requireSession, async (_req, res) => {
    res.json(await listExerciseConflicts(db, res.locals.account.id));
  });
  app.post(
    '/api/sync/exercise-conflicts/:id/resolve',
    requireOrigin,
    requireSession,
    json,
    async (req, res) => {
      const input = parseConflictResolution(req.params.id, req.body);
      res.json(await resolveExerciseConflict(db, res.locals.account.id, input));
    },
  );
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route.' }));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyncError) return res.status(error.status).json({ error: error.message });
    if (error.type === 'entity.parse.failed')
      return res.status(400).json({ error: 'Invalid JSON.' });
    if (error.type === 'entity.too.large')
      return res.status(413).json({ error: 'Sync request is too large.' });
    onError(error);
    res.status(500).json({ error: 'LiftNotes could not complete the request.' });
  });
  return app;
}
