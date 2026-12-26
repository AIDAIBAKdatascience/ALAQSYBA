// ALAQSYBA on free plans only: small limits per minute, daily limits, no paid calls. Same pretend providers as providers.test.js.
// This checks our side of the contract. It does not prove that a real provider accepts the requests:
// for that, use Test in AI settings with a real key.
const os = require('os'); const fs = require('fs'); const path = require('path'); const http = require('http');
process.env.LUMEN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-free-'));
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

// ---------- free plan ----------
// A Groq that enforces its free limit: 8,000 tokens per minute per model, counted as prompt + reserved answer.
const LIMIT = 8000; let spentBy = {};
const size = (b) => Math.ceil(b.messages.reduce((a, m) => a + m.content.length, 0) / 3.5) + b.max_completion_tokens;
const strictGroq = (answer) => (req, res, body) => {
  const need = size(body), t = Date.now(), b = (spentBy[body.model] ||= { left: LIMIT, t });
  if (need > LIMIT) return fail(413, { error: { message: `Request too large for model ${body.model} on tokens per minute (TPM): Limit 8000, Requested ${need}` } })(req, res);
  b.left = Math.min(LIMIT, b.left + (t - b.t) / 600 * LIMIT); b.t = t;
  if (b.left < need * 0.5) return fail(429, { error: { message: 'Rate limit reached on tokens per minute (TPM): Limit 8000' } }, { 'retry-after': '1' })(req, res);
  b.left -= need * 0.5; oai(answer(body))(req, res);
};
const OUTLINE = JSON.stringify({ title: 'Vectors', modules: [{ title: 'M', lessons: [{ title: 'Curves', goal: 'g', where: 'F2 p. 3-9', from_sources: true, keywords: ['curve'] }, { title: 'Fields', goal: 'g', keywords: ['field'] }] }] });
const groqTutor = (b) => { const p = b.messages.at(-1).content; return p.includes('Solve these multiple-choice') ? '{"answers":[{"n":1,"correct":[1]},{"n":2,"correct":[]},{"n":3,"correct":[0,1]}]}' : p.includes('Repair the roadmap') ? '{"extend":[{"lesson":"l2","where":"F2 p. 50-60"}],"add":[{"after":"l1","title":"Forgotten part","where":"F1 p. 1-70"}]}' : p.includes('structural digest') || p.includes('curriculum designer') ? OUTLINE : p.includes('large study source') ? JSON.stringify({ sections: [{ title: 'Part', where: p.match(/\[(p\. \d+)/)[1], file: 1, concepts: ['curve'], formulas: ['x^2'] }] }) : p.includes('part 1 of 2') ? '{"title":"Curves","grounding":"g","intuition":["i"],"steps":[{"title":"s","text":"t"}],"formulas":[{"name":"f","latex":"x"}]}' : p.includes('part 2 of 2') ? '{"examples":[{"title":"e","steps":["1"],"answer":"2"}],"mistakes":[],"visual":null,"check":[{"q":"good","options":["a","b"],"answer":1},{"q":"no right option","options":["a","b"],"answer":0},{"q":"two right options","options":["a","b"],"answer":0}],"glossary":[],"notes":""}' : '{"questions":[{"type":"tf","q":"q","answer":true,"cite":"S1"}]}'; };
const bigPdf = async (tag, pages) => { const { PDFDocument, StandardFonts } = require('pdf-lib'); const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica); for (let i = 1; i <= pages; i++) { const p = doc.addPage(); p.drawText(`${tag} page ${i} on the curve and the field`, { x: 30, y: 760, size: 11, font }); for (let k = 0; k < 9; k++) p.drawText(`Line ${k} of ${tag} ${i}: the vector field F and the curve r(t) meet at the point ${i * 31 + k}`, { x: 30, y: 730 - 20 * k, size: 9, font }); p.drawText(`Prof. Example Calculus III ${i} / ${pages}`, { x: 30, y: 20, size: 8, font }); } return Buffer.from(await doc.save()); };
let freeCourse;
test('only Groq: a course from sources far above the free limit is built, part by part, inside the limit', async () => {
  const ids = []; for (const [t, n] of [['Alpha', 70], ['Beta', 60]]) { const d = await upload(t + '.pdf', await bigPdf(t, n)); assert.equal(d.status, 'ready', d.error); ids.push(d.id); }
  await call('PUT', '/api/settings', { ...FREE, disabled: ['gemini', 'anthropic'] }); hits.length = 0; spentBy = {}; on.groq = strictGroq(groqTutor);
  const j = await finished((await call('POST', '/api/courses', { docIds: ids })).body.job);
  assert.equal(j.status, 'done', j.error); assert.equal(count('gemini') + count('anthropic') + count('other'), 0);
  for (const h of hits) assert.ok(size(h.body) <= LIMIT, 'request of ' + size(h.body));
  const maps = hits.map((h) => h.body.messages.at(-1).content).filter((p) => p.includes('large study source')); assert.ok(maps.length >= 3);
  const text = maps.join('\n'); for (const [t, n] of [['Alpha', 70], ['Beta', 60]]) for (let i = 1; i <= n; i++) assert.ok(text.includes(`Line 4 of ${t} ${i}:`), `${t} p. ${i} was not read`);
  assert.ok(!text.includes('Prof. Example'), 'the line printed on every page is left out');
  freeCourse = j.result.courseId;
  const ls = (await call('GET', '/api/courses/' + freeCourse)).body.modules[0].lessons;
  assert.equal(ls[0].where, 'Beta.pdf, p. 3-9', 'the reader sees which file');
  assert.deepEqual(ls.map((l) => [l.id, l.title]), [['l1', 'Curves'], ['l2', 'Forgotten part'], ['l3', 'Fields']], 'a part that the plan skipped is found and added'); assert.equal(ls[2].where, 'Beta.pdf, p. 50-60');
  assert.ok(hits.filter((h) => /curriculum designer|Repair the roadmap/.test(h.body.messages.at(-1).content)).every((h) => h.body.model === 'openai/gpt-oss-120b'), 'the plan waits for the stronger model');
});
test('only Groq: when the limit stops the work halfway, a retry continues from the part that was reached', async () => {
  const d = await upload('Gamma.pdf', await bigPdf('Gamma', 120)); await call('PUT', '/api/settings', { ...FREE, disabled: ['gemini', 'anthropic'] }); hits.length = 0; spentBy = {};
  const ok = strictGroq(groqTutor); let n = 0; on.groq = (...a) => n++ < 2 ? ok(...a) : fail(429, { error: { message: 'Rate limit reached on tokens per day (TPD): Limit 200000' } })(...a);
  const { job } = (await call('POST', '/api/courses', { docIds: [d.id] })).body; let j = await finished(job);
  assert.equal(j.status, 'failed'); assert.match(j.error, /free daily limit of every available AI model is used up.*available again/); assert.ok(count('groq') <= 5, 'each model is asked at most once after its quota is gone');
  for (const k of [...G.cooldown.keys()]) G.cooldown.delete(k); const first = hits[0].body.messages.at(-1).content; hits.length = 0; spentBy = {}; on.groq = ok;
  await call('POST', `/api/jobs/${job}/retry`, {}); j = await finished(job); assert.equal(j.status, 'done', j.error);
  assert.ok(!hits.some((h) => h.body.messages.at(-1).content === first), 'the first part is not read twice');
});
test('only Groq: a lesson is written in two halves, and quizzes in rounds', async () => {
  await call('PUT', '/api/settings', { ...FREE, disabled: ['gemini', 'anthropic'] }); spentBy = {}; on.groq = strictGroq(groqTutor);
  const j = await finished((await call('POST', `/api/courses/${freeCourse}/lessons/l1/generate`, {})).body.job); assert.equal(j.status, 'done', j.error);
  const { lesson } = (await call('GET', `/api/courses/${freeCourse}/lessons/l1`)).body; assert.equal(lesson.intuition[0], 'i'); assert.equal(lesson.examples[0].answer, '2'); assert.ok(lesson.sources.length);
  assert.deepEqual(lesson.check.map((x) => x.q), ['good'], 'questions without exactly one confirmed answer are dropped');
  const q = (await call('POST', '/api/quiz', { courseId: freeCourse, lessonIds: ['l1', 'l3'], n: 12 })).body; assert.equal(q.questions.length, 2, q.error);
  const cites = q.questions.map((x) => +x.cite.slice(1)); assert.ok(cites[1] > cites[0] && cites.every((c) => q.sources.find((x) => x.n === c)), 'citations of the second round point to its own sources');
  for (const h of hits) assert.ok(size(h.body) <= LIMIT);
});
test('free by default: with a paid key saved, nothing is ever sent to the paid provider', async () => {
  db.prepare('DELETE FROM settings').run(); assert.deepEqual([G.settings(uid).budget.paidEnabled, G.settings(uid).budget.preferFree], [false, true]);
  on = { groq: fail(429, { error: { message: 'tokens per day (TPD)' } }), gemini: fail(429, { error: { message: 'per day quota' } }), anthropic: claude('paid answer') };
  await assert.rejects(G.run({ uid, task: 'lesson', prompt: 'x' }), /free daily limit/); assert.equal(count('anthropic'), 0);
  for (const r of Object.values(REG.roles)) { const paid = r.models.map((k) => G.isPaid(model(k), G.settings(uid))); assert.ok(!paid.slice(paid.indexOf(true)).includes(false) || !paid.includes(true), 'free models come first'); }
});
test('Ollama: the status comes from asking it, not from a guess', async () => {
  const state = async () => (await call('GET', '/api/settings')).body.providers.find((p) => p.id === 'ollama').state;
  assert.equal(await state(), 'not running'); assert.match((await call('POST', '/api/providers/ollama/test', {})).body.error, /not running/);
  assert.ok(!G.candidates(uid, 'fast', ['text'], G.settings(uid)).all.some((m) => m.provider === 'ollama'));
  on.other = fail(200, { models: [{ name: 'llama3:8b' }] }); assert.equal(await state(), 'model missing');
  on.other = fail(200, { models: [{ name: 'qwen3:8b' }] }); assert.equal(await state(), 'running'); assert.ok(G.candidates(uid, 'fast', ['text'], G.settings(uid)).all.some((m) => m.provider === 'ollama'));
  on.other = undefined; await state();
});
test('scanned pages without a model that reads PDF: the message says what is missing', async () => {
  await call('PUT', '/api/settings', { ...FREE, disabled: ['gemini', 'anthropic'] });
  await assert.rejects(G.run({ uid, task: 'ocr', prompt: 'x', parts: [{ mime: 'application/pdf', data: '' }] }), /Groq\) can read scanned PDF pages.*free Gemini key/);
});

test('page coverage and small repairs of model answers', () => {
  assert.deepEqual([...jobs.pagesIn('F2 p. 12‑p.14; F3 p.4')], ['2:12', '2:13', '2:14', '3:4']);
  const secs = [{ file: 'a.pdf', where: 'p. 1-9', title: 'A' }, { file: 'b.pdf', where: 'p. 1-9', title: 'B' }];
  assert.deepEqual(jobs.uncovered(secs, ['a.pdf', 'b.pdf'], [{ where: 'F1 p. 1-5' }]).map((x) => x.title), ['B']);
  const t = jobs.tidy({ a: 'Text (cite [S2]) and (S1, S3).', options: ['\\frac{1}{2}', '$x$', 'plain'], latex: '(S1)' });
  assert.deepEqual(t, { a: 'Text [S2] and [S1] [S3].', options: ['$\\frac{1}{2}$', '$x$', 'plain'], latex: '(S1)' });
});
test('formulas weigh more than expected: a size refusal is answered with a smaller request to the same model', async () => {
  await call('PUT', '/api/settings', { ...FREE, disabled: ['gemini', 'anthropic'] }); G.density.clear(); hits.length = 0; let refused = 0;
  const weight = (b) => Math.ceil(b.messages.reduce((a, m) => a + m.content.length, 0) / 2.2) + b.max_completion_tokens;
  on.groq = (req, res, body) => { const n = weight(body); if (n > 8000) { refused++; return fail(413, { error: { message: `Request too large for model x in organization \`org_1\` service tier on tokens per minute (TPM): Limit 8000, Requested ${n}` } })(req, res); } oai('fine')(req, res); };
  const r = await G.run({ uid, task: 'digest', wait: true, minOut: 1800, maxOut: 8000, build: ({ chars }) => ({ prompt: 'x'.repeat(Math.min(chars, 60000)), used: chars }) });
  assert.equal(r.text, 'fine'); assert.equal(refused, 1); assert.equal(hits[0].body.model, hits[1].body.model); assert.ok(r.built.used > 3000);
  hits.length = 0; await G.run({ uid, task: 'digest', wait: true, minOut: 1800, maxOut: 8000, build: ({ chars }) => ({ prompt: 'x'.repeat(Math.min(chars, 60000)) }) }); assert.equal(refused, 1, 'the real weight is remembered');
});

test('Groq refuses JSON it finds invalid: the request is repeated without the strict mode, and LaTeX is read anyway', async () => {
  await call('PUT', '/api/settings', { ...FREE, disabled: ['gemini', 'anthropic'] }); hits.length = 0;
  on.groq = (req, res, body) => body.response_format ? fail(400, { error: { message: 'Failed to generate JSON.', type: 'invalid_request_error', code: 'json_validate_failed' } })(req, res) : oai('{"f":"\\frac{1}{2}"}')(req, res);
  const r = await G.runJSON({ uid, task: 'lesson', prompt: 'x', maxOut: 3000 }); assert.equal(r.data.f, '\\frac{1}{2}'); assert.equal(hits.length, 2);
});
