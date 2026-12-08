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
} finally { db.close(); }
console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
