// Provider adapters, gateway and jobs against a local server that answers in each provider's documented format.
// This checks our side of the contract. It does not prove that a real provider accepts the requests:
// for that, use Test in AI settings with a real key.
const os = require('os'); const fs = require('fs'); const path = require('path'); const http = require('http');
process.env.LUMEN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-prov-'));
process.env.LUMEN_POLL_MS = '20'; process.env.LUMEN_MINUTE_MS = '600'; // a "minute" of the free limit lasts 0.6 s here
// Set before the server reads .env, so real keys in .env are never used here.
Object.assign(process.env, { GEMINI_API_KEY: 'fake-gemini', GROQ_API_KEY: 'fake-groq', ANTHROPIC_API_KEY: 'fake-anthropic', OPENAI_API_KEY: '', OPENROUTER_API_KEY: '', LUMEN_TEST: '' });
const test = require('node:test'); const assert = require('node:assert');
const { app, jobs } = require('../server/index.js');
const { REG, model, priceOf } = require('../server/ai/registry');
const G = require('../server/ai/gateway'); const A = require('../server/ai/adapters');
const { db } = require('../server/db');

// ---------- the pretend providers ----------
const hits = []; let on = {};
const sse = (res, events) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`); res.end(); };
const fail = (status, body, headers = {}) => (req, res) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
const gem = (text, finishReason = 'STOP', usage = { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 30 }) => (req, res) => { const h = text.length >> 1; sse(res, [{ candidates: [{ content: { parts: [{ text: text.slice(0, h) }] } }] }, { candidates: [{ content: { parts: [{ text: text.slice(h) }] }, finishReason }], usageMetadata: usage }]); };
const claude = (text, stop = 'end_turn') => (req, res) => sse(res, [{ type: 'message_start', message: { usage: { input_tokens: 1000 } } }, { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hidden' } }, { type: 'content_block_delta', delta: { type: 'text_delta', text } }, { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 500 } }]);
const oai = (text, finish = 'stop') => (req, res) => sse(res, [{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: finish }] }, { choices: [], usage: { prompt_tokens: 50, completion_tokens: 10 } }]);
const fake = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const raw = Buffer.concat(chunks); let body = null; try { body = JSON.parse(raw); } catch {}
    const who = req.url.includes('/upload/') || req.url.startsWith('/up') || req.url.includes('/files/') ? 'files' : req.url.includes(':streamGenerateContent') ? 'gemini' : req.url.includes('/v1/messages') ? 'anthropic' : req.url.includes('/audio/') ? 'whisper' : req.url.startsWith('/groq') ? 'groq' : 'other';
    if (!req.url.endsWith('/api/tags')) hits.push({ who, url: req.url, headers: req.headers, body, size: raw.length });
    (on[who] || fail(404, { error: { message: 'not here' } }))(req, res, body);
  });
});
const count = (who) => hits.filter((h) => h.who === who).length;

let base, server, cookie = '', uid;
const call = async (method, url, body) => { const form = body instanceof FormData; const r = await fetch(base + url, { method, headers: { cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, body: await r.json() }; };
const until = async (f, what, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { await jobs.tick(); const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); } throw new Error('timeout: ' + what); };
let last; const finished = (jid) => until(async () => { const j = (await call('GET', '/api/jobs/' + jid)).body; last = j; return ['done', 'failed'].includes(j.status) && j; }, 'job').catch((e) => { throw new Error(e.message + '\n' + last?.log); });
const upload = async (name, buf) => { const fd = new FormData(); fd.append('files', new Blob([buf]), name); const d = (await call('POST', '/api/documents', fd)).body[0]; assert.ok(d.id, d.error); return until(async () => { const x = (await call('GET', '/api/documents/' + d.id)).body; return ['ready', 'failed'].includes(x.status) && x; }, name); };
const chunksOf = async (d) => (await call('GET', `/api/documents/${d.id}/chunks`)).body;

test.before(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r)); const f = 'http://127.0.0.1:' + fake.address().port;
  for (const p of Object.values(REG.providers)) p.base = f + '/other';
  REG.providers.gemini.base = f; REG.providers.anthropic.base = f; REG.providers.groq.base = f + '/groq'; process.env.OLLAMA_URL = f + '/other';
  server = app.listen(0); base = 'http://127.0.0.1:' + server.address().port;
  uid = (await call('POST', '/api/auth/register', { email: 'a@b.co', password: 'longpassword' })).body.id;
});
// Most tests below check fallback to a paid model, which has to be allowed first: the default is free only.
const PAID = { budget: { paidEnabled: true, preferFree: false, confirmAbove: 0.1 }, roles: { reasoning: ['anthropic:claude-sonnet-5-6', 'openai:gpt-5.4-mini', 'gemini:gemini-3.8-flash', 'groq:openai/gpt-oss-120b'] } };
const FREE = { budget: { paidEnabled: false, preferFree: true, confirmAbove: 0.1 }, roles: {}, disabled: [] };
test.beforeEach(async () => { await call('PUT', '/api/settings', PAID); G.buckets.clear(); hits.length = 0; on = {}; for (const k of [...G.cooldown.keys()]) G.cooldown.delete(k); db.prepare('DELETE FROM usage').run(); });
test.after(() => { server.close(); fake.close(); fake.closeAllConnections?.(); jobs.stop(); });

test('errors are told apart: per-minute limit, daily quota, no credit, bad key, too large', () => {
  const plan = 'You exceeded your current quota, please check your plan and billing details.';
  assert.equal(A.classify(429, `${plan} "quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier"`), 'rate');
  assert.equal(A.classify(429, `${plan} "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"`), 'quota');
  assert.equal(A.classify(429, 'Rate limit reached on tokens per minute (TPM): Limit 8000. Upgrade at https://console.groq.com/settings/billing'), 'rate');
  assert.equal(A.classify(429, 'Rate limit reached on tokens per day (TPD): Limit 200000. code rate_limit_exceeded'), 'quota');
  assert.equal(A.classify(400, 'Your credit balance is too low to access the Anthropic API'), 'quota');
  assert.equal(A.classify(400, 'API key not valid. Please pass a valid API key.'), 'auth');
  assert.equal(A.classify(403, 'You do not have permission to access this video'), 'bad_request', 'a private video must not disable the key');
  assert.equal(A.classify(413, 'Request too large'), 'too_large');
  assert.equal(A.retryAfter(null, '{"retryDelay": "37s"}'), 37000);
  assert.equal(A.retryAfter(null, 'Please try again in 7m12.5s.'), 432500);
  assert.equal(A.retryAfter(null, 'Please try again in 850ms.'), undefined);
});
test('prices: long prompts and announced changes', () => {
  const at = (k, tok, d) => priceOf(model(k), tok, new Date(d));
  assert.equal(at('gemini:gemini-3.8-flash', 1, '2026-12-31T12:00:00Z').out, 3.75);
  assert.equal(at('gemini:gemini-3.8-flash', 1, '2027-01-01T12:00:00Z').out, 7.5);
  assert.equal(at('anthropic:claude-haiku-5-5', 100001, '2026-12-25').in, 0.5);
  for (const r of Object.values(REG.roles)) for (const k of r.models) assert.ok(model(k), k + ' is in a role but not in the model list');
});
test('JSON from models: line breaks survive and single-backslash LaTeX is repaired', () => {
  const r = G.parseJSON('```json\n{"a":"one\\ntwo","b":"\\nu \\neq \\frac{1}{2}","c":"\\\\beta"}\n```');
  assert.deepEqual(r, { a: 'one\ntwo', b: '\\nu \\neq \\frac{1}{2}', c: '\\beta' });
});
test('requests follow each API: streaming, reasoning room, key in a header, usage with reasoning tokens', async () => {
  on = { gemini: gem('hello'), anthropic: claude('hi'), groq: oai('hey') };
  const req = { system: 'sys', messages: [{ role: 'user', text: 'x', parts: [{ uri: 'https://youtu.be/abc' }] }], json: true, maxOut: 1000, effort: 'low' };
  const g = await A.call(model('gemini:gemini-3.8-flash'), 'k1', req);
  assert.deepEqual([g.text, g.inTok, g.outTok], ['hello', 100, 50]);
  const gb = hits[0]; assert.ok(!gb.url.includes('k1')); assert.equal(gb.headers['x-goog-api-key'], 'k1');
  assert.deepEqual(gb.body.contents[0].parts[0], { fileData: { fileUri: 'https://youtu.be/abc' } });
  assert.equal(gb.body.generationConfig.maxOutputTokens, 9000); assert.equal(gb.body.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
  const a = await A.call(model('anthropic:claude-sonnet-5-6'), 'k2', req);
  assert.deepEqual([a.text, a.inTok, a.outTok], ['hi', 1000, 500], 'hidden reasoning is not part of the answer');
  assert.equal(hits[1].body.stream, true); assert.equal(hits[1].body.output_config.effort, 'low'); assert.equal(hits[1].body.temperature, undefined);
  const q = await A.call(model('groq:openai/gpt-oss-120b'), 'k3', req);
  assert.deepEqual([q.text, q.inTok, q.outTok], ['hey', 50, 10]); assert.equal(hits[2].body.max_completion_tokens, 1600, 'low effort needs less room for reasoning');
});
test('Test button: an answer without text is a failure, not "works"', async () => {
  on = { gemini: gem('', 'MAX_TOKENS'), groq: oai('ready'), anthropic: fail(401, { error: { message: 'invalid x-api-key' } }) };
  assert.equal((await call('POST', '/api/providers/gemini/test', {})).body.ok, false);
  assert.equal((await call('POST', '/api/providers/groq/test', {})).body.ok, true);
  const bad = (await call('POST', '/api/providers/anthropic/test', {})).body; assert.equal(bad.kind, 'auth'); assert.ok(!JSON.stringify(bad).includes('fake-anthropic'));
});
test('a cut-off JSON answer is asked again with more room instead of being "repaired"', async () => {
  let n = 0; on.gemini = (...a) => (n++ ? gem('{"cards":[1,2]}') : gem('{"cards":[1,', 'MAX_TOKENS'))(...a);
  const r = await G.runJSON({ uid, task: 'digest', prompt: 'x', maxOut: 1000, only: ['gemini:gemini-3.8-flash'] });
  assert.deepEqual(r.data, { cards: [1, 2] });
  assert.deepEqual(hits.map((h) => h.body.generationConfig.maxOutputTokens), [9000, 10000]);
});
test('per-minute limit: a background task waits and stays on the free model', async () => {
  let n = 0; on.gemini = (...a) => (n++ ? gem('done') : fail(429, { error: { message: 'quota', details: [{ quotaId: 'RequestsPerMinute-FreeTier' }, { retryDelay: '1s' }] } }))(...a); on.anthropic = claude('paid');
  const waits = []; const r = await G.run({ uid, task: 'ocr', prompt: 'x', only: ['gemini:gemini-3.8-flash', 'anthropic:claude-sonnet-5-6'], wait: true, onWait: (ms) => waits.push(ms) });
  assert.equal(r.provider, 'gemini'); assert.equal(waits.length, 1); assert.equal(count('anthropic'), 0);
});
test('daily quota: no second request, and the pause is stored for after a restart', async () => {
  on = { gemini: fail(429, { error: { message: 'You exceeded your current quota', details: [{ quotaId: 'RequestsPerDay-FreeTier' }] } }), anthropic: claude('ok') };
  for (let i = 0; i < 3; i++) await G.run({ uid, task: 'ocr', prompt: 'x', wait: true, only: ['gemini:gemini-3.8-flash', 'anthropic:claude-sonnet-5-6'] });
  assert.equal(count('gemini'), 1); assert.equal(count('anthropic'), 3);
  const row = db.prepare("SELECT * FROM cooldowns WHERE k='gemini:gemini-3.8-flash'").get(); assert.ok(row.until > Date.now() && row.until < Date.now() + 25 * 3600e3);
});
test('Groq free plan: a request above 8K tokens per minute is not sent there', async () => {
  on = { groq: oai('small'), gemini: gem('big') };
  assert.equal((await G.run({ uid, task: 'flashcards', prompt: 'x'.repeat(40000), maxOut: 3000 })).provider, 'gemini'); assert.equal(count('groq'), 0);
  assert.equal((await G.run({ uid, task: 'flashcards', prompt: 'short', maxOut: 6000 })).provider, 'groq');
  assert.ok(hits.at(-1).body.max_completion_tokens < 8000);
});
test('cost confirmation reaches background jobs, and failed calls are still counted', async () => {
  on = { anthropic: claude('{"title":"T","modules":[{"title":"M","lessons":[{"title":"L1"}]}]}'), gemini: gem('no') };
  await call('PUT', '/api/settings', { budget: { confirmAbove: 0.01 } });
  const { job } = (await call('POST', '/api/courses', { topic: 'Regression' })).body;
  const j = await finished(job); assert.equal(j.status, 'failed'); assert.equal(j.result.code, 'confirm', j.error); assert.match(j.error, /may cost up to about \$0\.\d+ on Claude Sonnet/); assert.equal(hits.length, 0, 'nothing is sent before the answer');
  assert.equal((await call('POST', `/api/jobs/${job}/retry`, { confirmed: true })).status, 200);
  assert.equal((await finished(job)).status, 'done'); assert.equal(count('anthropic'), 1);
  assert.equal((await call('POST', `/api/jobs/${job}/retry`, { confirmed: true })).status, 409, 'a finished job is not paid for twice');
  await call('PUT', '/api/settings', { budget: { confirmAbove: 0.1 } });
  on.anthropic = claude('cut', 'max_tokens'); on.gemini = gem('{"a":1}');
  db.prepare('DELETE FROM usage').run();
  await G.runJSON({ uid, task: 'visual', prompt: 'x', maxOut: 1000 });
  const costs = db.prepare("SELECT ok, cost FROM usage WHERE provider='anthropic'").all(); assert.ok(costs.length === 2 && costs.every((c) => !c.ok && Math.abs(c.cost - 0.007) < 1e-9));
});
test('PDF of 340 pages with 20 scanned ones: located text, OCR resumes after a quota stop without re-reading', async () => {
  const { PDFDocument, StandardFonts } = require('pdf-lib'); const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 340; i++) { const p = doc.addPage(); if (i > 20) p.drawText(`Chapter text on page ${i} about heteroskedasticity number ${i}`, { x: 40, y: 700, size: 12, font }); }
  const buf = Buffer.from(await doc.save());
  const pagesIn = (h) => h.body.contents[0].parts[1].text.match(/page numbers ([\d, ]+)/)[1].trim().split(', ');
  const read = (req, res, body) => gem(pagesIn({ body }).map((p) => `[Page ${p}] scanned words ${p}`).join('\n'))(req, res);
  let n = 0; on.gemini = (req, res, body) => (n++ < 1 ? read(req, res, body) : fail(429, { error: { message: 'per day quota' } })(req, res));
  on.anthropic = fail(400, { error: { message: 'credit balance is too low' } });
  let d = await upload('book.pdf', buf);
  assert.equal(d.status, 'ready', 'the text pages are usable at once'); assert.equal(d.units, 340); assert.equal(d.meta.ocr, 8); assert.equal(d.meta.ocrMissing, 12);
  const ch = await chunksOf(d); assert.equal(ch.find((c) => c.loc === 'p. 300').text.includes('page 300'), true); assert.match(ch.find((c) => c.loc === 'p. 3').text, /scanned words 3/);
  for (const k of [...G.cooldown.keys()]) G.cooldown.delete(k); hits.length = 0; on.gemini = read;
  await finished((await call('POST', `/api/documents/${d.id}/reprocess`, {})).body.job);
  d = (await call('GET', '/api/documents/' + d.id)).body; assert.equal(d.meta.ocr, 20); assert.equal(d.meta.ocrMissing, undefined);
  assert.deepEqual(hits.filter((h) => h.who === 'gemini').flatMap(pagesIn).map(Number), [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
});
test('audio: large file goes through the Files API, long transcripts are continued', async () => {
  let polls = 0; const file = (state) => ({ name: 'files/abc', uri: 'https://files.example/abc', mimeType: 'audio/mpeg', state });
  on.files = (req, res) => { if (req.url.includes('/upload/')) { res.writeHead(200, { 'x-goog-upload-url': `http://127.0.0.1:${fake.address().port}/up` }); return res.end('{}'); } fail(200, req.url === '/up' ? { file: file('PROCESSING') } : file(polls++ ? 'ACTIVE' : 'PROCESSING'))(req, res); };
  let n = 0; on.gemini = (...a) => (n++ ? gem('[00:50:00] second half') : gem('[00:00:05] first half', 'MAX_TOKENS'))(...a);
  const d = await upload('lecture.mp3', Buffer.concat([Buffer.from('ID3'), Buffer.alloc(15e6)]));
  assert.equal(d.status, 'ready', d.error); assert.deepEqual((await chunksOf(d)).map((c) => c.loc), ['00:00:05', '00:50:00']);
  assert.equal(hits.find((h) => h.url === '/up').size, 15000003);
  const g = hits.filter((h) => h.who === 'gemini'); assert.equal(g[0].body.contents[0].parts[0].fileData.fileUri, 'https://files.example/abc'); assert.match(g[1].body.contents[0].parts[1].text, /Continue from \[00:00:05\]/);
});
test('audio and MP4: Whisper takes over when Gemini is out of quota', async () => {
  on = { gemini: fail(429, { error: { message: 'quota per day' } }), whisper: fail(200, { duration: 60, text: 'x', segments: [{ start: 0, text: ' Hello' }, { start: 95, text: ' again' }] }) };
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(5000)]);
  const d = await upload('clip.mp4', mp4); assert.equal(d.status, 'ready', d.error); assert.equal(count('whisper'), 1);
  assert.deepEqual((await chunksOf(d)).map((c) => c.loc), ['00:00:00', '00:01:35']);
  const y = (await call('POST', '/api/documents/link', { url: 'https://www.youtube.com/watch?v=abc' })).body;
  const yd = await until(async () => { const x = (await call('GET', '/api/documents/' + y.id)).body; return x.status === 'failed' && x; }, 'youtube'); assert.ok(yd.error); assert.equal(count('whisper'), 1);
});
