/**
 * The demo's one server-side piece: a relay between Ask Mealo and a model
 * provider, so a visitor can try the chat without bringing a key.
 *
 * It is copied into the demo's build as `_worker.js` (`npm run build:demo`)
 * and runs only for /ai/* (`demo-routes.json`). Everything else in the demo
 * is still static files that never touch it. The real app has nothing like
 * this and must never get one: there, a key lives in the person's browser
 * and goes from the browser to the provider, with nobody in between.
 *
 * Why it exists at all. A key built into a public site is a key published:
 * anyone can read it out of the page and use it anywhere. So the key is a
 * secret on Cloudflare (`AI_KEY`), set by whoever runs the demo, and the
 * browser is only ever given answers.
 *
 * What it will and will not do, each for the same reason, that this is an
 * open door to somebody's quota:
 *
 *   - One route that reaches the provider, POST /ai/chat/completions.
 *   - Only from the demo's own pages. A browser on another site is turned
 *     away by the Origin check. A script can forge that header; what stops a
 *     script is the quota, below.
 *   - The model is the relay's, whatever the request says.
 *   - Only the fields Ask Mealo sends are passed on. Nothing else a provider
 *     might accept, and never `stream`.
 *   - An answer is capped at the longest one Ask Mealo asks for.
 *   - The body is capped in size.
 *
 * Short-lived per-address and aggregate counters now limit bursts in each
 * Worker isolate. They are not a durable global quota: another isolate or a
 * distributed caller can still exhaust the shared provider allowance. The
 * provider's free-tier account remains the final spending boundary.
 * No questions, answers or addresses are logged. Address counters expire
 * after one minute and are never persisted.
 */

/** Groq's OpenAI-compatible endpoint, unless AI_BASE_URL says otherwise. */
const DEFAULT_BASE = 'https://api.groq.com/openai/v1';
/** The app's own default for Groq (src/llm/providers.ts), unless AI_MODEL says otherwise. */
const DEFAULT_MODEL = 'openai/gpt-oss-20b';
/**
 * The longest answer Ask Mealo asks for is 2,500 tokens, for "Elaborate"
 * (src/ui/Doctor.tsx). A request for more did not come from the app.
 */
const MAX_TOKENS = 2500;
/**
 * A question with its record slice, eleven tool definitions and three rounds
 * of lookups is some tens of kilobytes. This is several times that, and far
 * short of a body built to burn tokens.
 */
const MAX_BODY = 160 * 1024;
// Best-effort per-isolate limits, not a global quota guarantee. Cloudflare sets
// this address header; retain only short-lived counters, never request contents.
const MINUTE = 60_000;
const callers = new Map();
let total = { minute: -1, count: 0 };
function allowed(request, now = Date.now()) {
  const minute = Math.floor(now / MINUTE);
  if (total.minute !== minute) { total = { minute, count: 0 }; callers.clear(); }
  const key = request.headers.get('cf-connecting-ip') || 'unknown';
  const count = callers.get(key) || 0;
  if (count >= 24 || total.count >= 120 || (!callers.has(key) && callers.size >= 1024)) return false;
  callers.set(key, count + 1); total.count++;
  return true;
}

async function boundedText(request) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}
/** The fields Ask Mealo sends (src/llm/adapter.ts), and nothing more. */
const PASSED_ON = ['messages', 'tools', 'tool_choice', 'temperature'];

/** Errors in the shape the app already reads from every provider. */
const fail = (status, message, extra = {}) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });

const OWN_KEY = 'Choose another provider in Dev and use your own key to carry on.';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Reached only if the routes file is missing or wrong. The demo's pages
    // must still be served.
    if (!url.pathname.startsWith('/ai/')) return env.ASSETS.fetch(request);

    // What "Test connection" asks for. It says which model answers and does
    // not reach the provider, so it costs nothing however often it is asked.
    if (url.pathname === '/ai/models' && request.method === 'GET') {
      return new Response(JSON.stringify({ object: 'list', data: [{ id: env.AI_MODEL || DEFAULT_MODEL, object: 'model' }] }), {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
    }
    if (url.pathname !== '/ai/chat/completions') return fail(404, 'There is nothing at this address.');
    if (request.method !== 'POST') return fail(405, 'Only POST is answered here.');
    if (request.headers.get('origin') !== url.origin) return fail(403, 'This relay answers the demo\'s own pages only.');
    if (!env.AI_KEY) return fail(503, `The demo has no shared key set up. ${OWN_KEY}`);

    const text = await boundedText(request);
    if (text === null) return fail(413, 'That request is larger than the demo allows.');
    let asked;
    try {
      asked = JSON.parse(text);
    } catch {
      return fail(400, 'The request was not JSON.');
    }
    if (!asked || typeof asked !== 'object' || !Array.isArray(asked.messages) || asked.messages.length === 0) {
      return fail(400, 'The request had no messages.');
    }
    if (!allowed(request)) return fail(429, `Too many demo requests. Wait a minute. ${OWN_KEY}`, { 'retry-after': '60' });

    const body = { model: env.AI_MODEL || DEFAULT_MODEL, stream: false };
    for (const field of PASSED_ON) if (asked[field] !== undefined) body[field] = asked[field];
    const wanted = Number(asked.max_tokens);
    body.max_tokens = Number.isFinite(wanted) && wanted > 0 ? Math.min(Math.floor(wanted), MAX_TOKENS) : MAX_TOKENS;

    let res;
    try {
      res = await fetch(`${(env.AI_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.AI_KEY}` },
        body: JSON.stringify(body),
      });
    } catch {
      return fail(502, `The model provider could not be reached. ${OWN_KEY}`);
    }

    if (res.status === 429) {
      const wait = res.headers.get('retry-after');
      return fail(429, `The demo's shared allowance is used up for now. Try again later. ${OWN_KEY}`, wait ? { 'retry-after': wait } : {});
    }
    // The key was refused or the account is in trouble. Whatever the provider
    // said about it is the owner's business, not a visitor's.
    if (res.status === 401 || res.status === 403) return fail(502, `The demo's shared key is not working. ${OWN_KEY}`);
    if (!res.ok && res.status !== 400) return fail(502, `The model provider answered with an error (${res.status}). ${OWN_KEY}`);

    // The answer, or a 400 saying what was wrong with the request. The body
    // is passed through as it came; the provider's headers are not.
    return new Response(await res.text(), {
      status: res.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  },
};
