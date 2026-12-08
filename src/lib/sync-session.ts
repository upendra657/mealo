/** Pairing and restore invalidate old cursors and any network round using them. */
import { kvGet, kvSet } from './kv';

const GENERATION = 'sync.generation';
export const syncGeneration = async () => (await kvGet<string>(GENERATION)) ?? 'legacy';

// Share this lock with restore and pairing. Network waits never hold it; only
// local reads/writes do, so a late response cannot overwrite a restored library.
export function syncStage<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks.request('mealo-sync-state', work);
}

/** Caller holds syncStage. A failed restore may safely cause a full resync. */
export async function resetSyncState(): Promise<void> {
  await kvSet(GENERATION, crypto.randomUUID());
  for (const key of ['sync.pushCursor', 'sync.medPushCursor', 'sync.pullCursor', 'sync.lastAt', 'sync.rereadForV2']) {
    await kvSet(key, null);
  }
}

export async function assertSyncGeneration(expected: string): Promise<void> {
  if ((await syncGeneration()) !== expected) throw new Error('Pairing or restored data changed. Please sync again.');
}
