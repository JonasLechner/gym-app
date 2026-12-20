import type { Account } from './accountSync';
import { decodeAccountWorkspace } from './accountWorkspace';

const key = 'liftnotes/account-preview/tab-v1';
export const accountSessionMarker = 'liftnotes/account-preview/session-marker';
type TabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// A tab cache is not proof of authentication. Never use it to authorize requests.
export function readAccountTabCache(storage: TabStorage, marker: string | null = null) {
  const raw = storage.getItem(key);
  if (raw === null) return null;
  const data = JSON.parse(raw);
  if (typeof data?.account?.id !== 'string' || typeof data.account.email !== 'string') {
    throw new Error('Invalid offline account cache.');
  }
  const account: Account = { id: data.account.id, email: data.account.email };
  if ((data.marker ?? null) !== marker) {
    clearAccountTabCache(storage);
    return null;
  }
  return { account, workspace: decodeAccountWorkspace(data.snapshot) };
}

export function writeAccountTabCache(
  storage: TabStorage,
  account: Account,
  snapshot: unknown,
  marker: string | null = null,
) {
  storage.setItem(key, JSON.stringify({ account, snapshot, marker }));
}

export function clearAccountTabCache(storage: TabStorage) {
  storage.removeItem(key);
}
