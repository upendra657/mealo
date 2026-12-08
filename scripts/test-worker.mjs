/** Real relay SQL with a deterministic write between reads, without live D1. */
import { DatabaseSync } from 'node:sqlite';
import { buildSync } from 'esbuild';
import { readFileSync } from 'node:fs';
const code = buildSync({ entryPoints: ['worker/index.ts'], bundle: true, platform: 'node', format: 'esm', write: false }).outputFiles[0].text;
const worker = (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).default;
let passed = 0;
let failed = 0;
const check = (name, ok) => { ok ? passed++ : failed++; console.log(`${ok ? 'ok' : 'FAIL'} ${name}`); };
const db = new DatabaseSync(':memory:');
db.exec(readFileSync('migrations/0001_batches.sql', 'utf8'));
let betweenReads;
const env = { DB: { prepare(sql) {
  let values = [];
  const read = all => {
    const stmt = db.prepare(sql);
    const result = all ? stmt.all(...values) : stmt.get(...values);
    const hook = betweenReads; betweenReads = undefined; hook?.();
    return result;
  };
  return {
    bind(...args) { values = args; return this; },
    async first() { return read(false) ?? null; },
    async all() { return { results: read(true) }; },
    async run() { const r = db.prepare(sql).run(...values); return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } }; },
  };
} }, ASSETS: { fetch: () => new Response('asset') } };
const household = 'A'.repeat(26);
const insert = device => db.prepare('INSERT INTO batches (household, device, body, at) VALUES (?, ?, ?, ?)').run(household, device, 'ciphertext', Date.now());
const pull = since => worker.fetch(new Request(`https://fixture.invalid/sync/pull?household=${household}&device=reader&since=${since}`), env).then(r => r.json());
try {
  betweenReads = () => insert('writer');
  const first = await pull(0);
  check('empty pull never advances past a concurrently arriving batch', first.cursor === 0);
  const second = await pull(first.cursor);
  check('next pull receives the concurrent batch', second.batches.length === 1 && second.batches[0].body === 'ciphertext');
  insert('reader');
  const own = await pull(second.cursor);
  check('own batches are omitted while their cursor advances', own.batches.length === 0 && own.cursor > second.cursor);
  db.exec('DELETE FROM batches');
  check('retention never moves a cursor backwards', (await pull(own.cursor)).cursor === own.cursor);
  const invalid = await worker.fetch(new Request(`https://fixture.invalid/sync/pull?household=${household}&since=1.5`), env);
  check('fractional cursors are refused', invalid.status === 400);

  const push = body => worker.fetch(new Request('https://fixture.invalid/sync/push', { method: 'POST', body: JSON.stringify({ household, device: 'writer', body }) }), env);
  db.prepare('INSERT INTO batches (household, device, body, at) VALUES (?, ?, zeroblob(?), ?)').run(household, 'held', 32 * 1024 * 1024, Date.now());
  check('global byte cap refuses new writes without evicting retained batches', (await push('new')).status === 507 && db.prepare('SELECT COUNT(*) AS n FROM batches').get().n === 1);
  db.exec('UPDATE batches SET at = 0');
  check('expired batches from all households release capacity', (await push('new')).status === 200 && db.prepare('SELECT COUNT(*) AS n FROM batches').get().n === 1);
  db.exec('DELETE FROM batches');
  db.prepare("WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x < 10000) INSERT INTO batches (household, device, body, at) SELECT 'other-' || x, 'writer', 'x', ? FROM n").run(Date.now());
  check('global row cap also covers invented households', (await push('new')).status === 507);
  db.exec('DELETE FROM batches');
  check('non-string ciphertext is rejected cleanly', (await push({ arbitrary: true })).status === 400);
  check('multibyte payload is bounded by bytes', (await push('界'.repeat(180000))).status === 400);
  check('maximum supported ciphertext still fits the request envelope', (await push('x'.repeat(512 * 1024))).status === 200);
  const beforeOversize = db.prepare('SELECT COUNT(*) AS n FROM batches').get().n;
  let chunks = 0; let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      if (chunks++ === 0) controller.enqueue(new TextEncoder().encode(JSON.stringify({ household, device: 'writer', body: 'valid' })));
      else if (chunks < 24) controller.enqueue(new TextEncoder().encode(' '.repeat(64 * 1024)));
      else controller.close();
    },
    cancel() { cancelled = true; },
  });
  const oversized = await worker.fetch(new Request('https://fixture.invalid/sync/push', { method: 'POST', body: stream, duplex: 'half', headers: { 'content-length': '1' } }), env);
  check('oversized JSON envelope is refused before any database change', oversized.status === 413 && db.prepare('SELECT COUNT(*) AS n FROM batches').get().n === beforeOversize);
  check('over-limit stream is cancelled without reading its remaining chunks', cancelled && chunks < 24);

} finally { db.close(); }
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
