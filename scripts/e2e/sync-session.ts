import { kvGet, kvSet } from '../../src/lib/kv';
import { createHousehold, joinHousehold, leaveHousehold, pairingCodeFor, seal } from '../../src/lib/household';
import { makeBackup, inspectBackup, restoreBackup, query } from '../../src/db/client';
import { syncLibrary } from '../../src/domain/relay';
import { batchOf } from '../../src/domain/librarysync';

export async function syncSession(check: (name: string, ok: boolean) => void) {
  const keys = ['sync.pushCursor', 'sync.medPushCursor', 'sync.pullCursor', 'sync.lastAt', 'sync.rereadForV2'];
  const dirty = async () => { for (const k of keys) await kvSet(k, 999999); };
  const clean = async () => (await Promise.all(keys.map(k => kvGet(k)))).every(v => v == null);
  const original = await pairingCodeFor();
  const fetch0 = globalThis.fetch;
  try {
    await dirty();
    const a = await createHousehold();
    check('creating a household resets every sync cursor and status', await clean());
    await dirty();
    await joinHousehold(a.code);
    check('joining a household resets every sync cursor and status', await clean());
    await dirty();
    await leaveHousehold();
    check('leaving a household resets every sync cursor and status', await clean());
    await joinHousehold(a.code);
    const backup = await makeBackup();
    await inspectBackup(backup.file);
    await dirty();
    await restoreBackup();
    check('restoring a database resets every sync cursor and status', await clean());

    let release!: () => void;
    let reached!: () => void;
    const blocked = new Promise<void>(r => { release = r; });
    const pulling = new Promise<void>(r => { reached = r; });
    const encrypted = await seal(a.household.key, JSON.stringify(batchOf([{
      t: 'custom_foods', k: 'late-session-fixture', at: Date.now(), del: null,
      f: { slug: 'late-session-fixture', name: 'Late session fixture', per_unit: '100g', energy_kcal: 10, protein_g: 1, fat_g: 0, carbs_g: 1, fibre_g: 0, notes: null },
    }])));
    const body = btoa(String.fromCharCode(...encrypted));
    globalThis.fetch = async url => {
      if (String(url) === '/sync/push') return new Response('{"seq":1}');
      if (!String(url).startsWith('/sync/pull?')) throw new Error('Unexpected sync test request');
      reached();
      await blocked;
      return new Response(JSON.stringify({ batches: [{ seq: 999, body }], cursor: 999, more: false }));
    };
    const pending = syncLibrary();
    await pulling;
    await createHousehold();
    release();
    const result = await pending;
    check('late response from old pairing fails without committing progress', !result.ok && !!result.error?.includes('changed'));
    check('late response cannot move the new household cursors', await clean());
    check('late response cannot insert old-household data', !(await query("SELECT id FROM custom_foods WHERE slug = 'late-session-fixture'")).length);
  } finally {
    globalThis.fetch = fetch0;
    if (original) await joinHousehold(original); else await leaveHousehold();
  }
}
