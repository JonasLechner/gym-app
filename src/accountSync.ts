import { decodeAccountWorkspace } from './accountWorkspace';

export class AccountRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Kind = 'workout' | 'exercise';
export type Account = { id: string; email: string };
export type ExerciseVersion = {
  name: string;
  category_id: string;
  archived: boolean;
  catalog_id?: string | null;
};
export type WorkoutVersion = {
  training_date: string;
  status: 'draft' | 'finished';
  note?: string | null;
  exercises: {
    id: string;
    exercise_id: string;
    sets: { id: string; weight_kg: string; reps: string; comment?: string | null }[];
  }[];
};

type Base = { mutation_id: string; base_revision: string };
export type SyncCommand =
  | {
      kind: 'workout';
      payload: Base & { workout_id: string } & (
          | { operation: 'delete' }
          | { operation: 'upsert'; workout: WorkoutVersion }
        );
    }
  | { kind: 'exercise'; payload: Base & { exercise_id: string; exercise: ExerciseVersion } };
export type Version =
  | { exercise: ExerciseVersion }
  | { operation: 'delete' }
  | { operation: 'upsert'; workout: WorkoutVersion };
export type Conflict = {
  id: string;
  kind: Kind;
  current_revision: string | null;
  current_version: Version | null;
  incoming_version: Version;
};
export type QueuedCommand = { sequence: number; command: SyncCommand; conflictId?: string };
export type Outbox = {
  list: (accountId: string) => Promise<QueuedCommand[]>;
  add: (accountId: string, command: SyncCommand) => Promise<void>;
  acknowledge: (accountId: string, sequence: number) => Promise<void>;
  markConflict: (accountId: string, sequence: number, conflictId: string) => Promise<void>;
};
export type SyncResult = { result: 'applied' } | { result: 'conflict'; conflict_id: string };

/** Never rebase queued edits automatically. A rejected request leaves that item and later ones intact. */
export async function uploadQueuedChanges(
  accountId: string,
  outbox: Outbox,
  api: {
    send: (accountId: string, command: SyncCommand) => Promise<SyncResult>;
    conflicts: (accountId: string) => Promise<Conflict[]>;
  },
) {
  for (const item of await outbox.list(accountId)) {
    if (item.conflictId) {
      if ((await api.conflicts(accountId)).some((conflict) => conflict.id === item.conflictId))
        return;
      await outbox.acknowledge(accountId, item.sequence);
      continue;
    }
    const result = await api.send(accountId, item.command);
    if (result.result === 'conflict') {
      await outbox.markConflict(accountId, item.sequence, result.conflict_id);
      return;
    }
    await outbox.acknowledge(accountId, item.sequence);
  }
}

const pathFor = (kind: Kind) => `/api/sync/${kind}-conflicts`;

export const sessionEnded = 'liftnotes:session-ended';
function notifySessionEnded() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(sessionEnded));
}

export function createAccountApi(
  request: typeof fetch = globalThis.fetch,
  onSessionEnded = notifySessionEnded,
) {
  async function json(path: string, accountId?: string, payload?: object): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (accountId) headers['x-liftnotes-account'] = accountId;
    if (payload) headers['Content-Type'] = 'application/json';
    const response = await request(path, {
      method: payload ? 'POST' : 'GET',
      headers,
      body: payload ? JSON.stringify(payload) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    });
    if (response.status === 401 || response.status === 403) {
      onSessionEnded();
      throw new AccountRequestError(response.status, 'Sign in again to continue.');
    }
    const body = await response.json();
    if (!response.ok)
      throw new AccountRequestError(
        response.status,
        typeof body?.error === 'string' ? body.error : 'Sync request failed.',
      );
    return body;
  }
  return {
    async signOut(accountId: string) {
      const response = await request('/api/auth/sign-out', {
        method: 'POST',
        headers: { 'x-liftnotes-account': accountId },
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
      });
      if ([204, 401, 403].includes(response.status)) onSessionEnded();
      if (response.status !== 204)
        throw new AccountRequestError(
          response.status,
          'Could not sign out. Refresh and try again.',
        );
    },
    async session(): Promise<Account> {
      const body = (await json('/api/auth/session')) as Partial<Account>;
      if (typeof body?.id !== 'string' || typeof body.email !== 'string')
        throw new Error('Invalid account response.');
      return { id: body.id, email: body.email };
    },
    async workspace(accountId: string) {
      const snapshot = await json('/api/sync/snapshot', accountId);
      return { snapshot, workspace: decodeAccountWorkspace(snapshot) };
    },
    async send(accountId: string, command: SyncCommand): Promise<SyncResult> {
      const body = (await json(
        `/api/sync/${command.kind}s`,
        accountId,
        command.payload,
      )) as Partial<SyncResult>;
      if (body?.result === 'applied') return { result: 'applied' };
      if (body?.result === 'conflict' && typeof body.conflict_id === 'string')
        return { result: 'conflict', conflict_id: body.conflict_id };
      throw new Error('Unexpected sync response; the change is still queued.');
    },
    async conflicts(accountId: string): Promise<Conflict[]> {
      const read = async (kind: Kind) => {
        const body = await json(pathFor(kind), accountId);
        if (
          !Array.isArray(body) ||
          body.some(
            (row) =>
              typeof row?.id !== 'string' || !row.incoming_version || !('current_version' in row),
          )
        )
          throw new Error('Invalid conflict response.');
        return body.map((row) => ({ ...row, kind }) as Conflict);
      };
      const lists = await Promise.all([read('workout'), read('exercise')]);
      return lists.flat();
    },
    async resolve(
      accountId: string,
      conflict: Conflict,
      choice: 'server' | 'incoming',
      mutationId: string,
    ) {
      if (!conflict.current_revision) throw new Error('Refresh this conflict before choosing.');
      const result = (await json(
        `${pathFor(conflict.kind)}/${encodeURIComponent(conflict.id)}/resolve`,
        accountId,
        {
          mutation_id: mutationId,
          expected_revision: conflict.current_revision,
          choice,
        },
      )) as Partial<SyncResult>;
      if (result?.result !== 'applied')
        throw new Error('Could not confirm the conflict resolution.');
    },
  };
}
