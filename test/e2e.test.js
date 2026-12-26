// End-to-end API tests with a mock AI provider (no real keys needed). Run: npm test
process.env.LUMEN_TEST = '1';
const os = require('os'); const fs = require('fs'); const path = require('path');
process.env.LUMEN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-test-'));
const test = require('node:test'); const assert = require('node:assert');
const lesson = { title: 'L', grounding: 'g', intuition: ['OLS fits a line [S1].'], formulas: [{ name: 'Slope', latex: '\\beta_1', meaning: 'm' }], examples: [], check: [{ q: 'q', options: ['a', 'b'], answer: 0 }] };
global.__lumenMock = async (req) => {
  const t = (req.system || '') + req.messages.map((m) => m.text).join(' ');
  if (/curriculum designer/.test(t)) return JSON.stringify({ title: 'Stats course', subject: 'Statistics', overview: 'o', objectives: ['x'], prerequisites: [], modules: [{ title: 'M1', lessons: [{ title: 'Regression', goal: 'g', kind: 'core', from_sources: true, where: 'notes.md', keywords: ['OLS', 'residuals'], concepts: ['OLS'], prerequisites: [] }, { title: 'Inference', goal: 'g2', kind: 'core', keywords: ['t statistic'], prerequisites: ['Regression'] }] }], glossary: [] });
  if (/Write one lesson/.test(t)) return JSON.stringify(lesson).replace(/\\\\/g, '\\');
  if (/Transcribe them faithfully/.test(t)) return '[Page 1] A scanned page about $\\sigma^2$ variance.';
  if (/practice questions/.test(t)) return JSON.stringify({ questions: [{ type: 'numeric', q: '2+2?', answer: '4', solution: ['4'] }] });
  if (/ALAQSYBA's tutor/.test(t)) return 'OLS minimises squared residuals [S1].';
  return '{"ok":true}';
};
const { app, jobs } = require('../server/index.js');
let base, server, cookie = '';
const call = async (method, url, body, raw) => { const r = await fetch(base + url, { method, headers: { cookie, ...(raw ? {} : body ? { 'content-type': 'application/json' } : {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const ct = r.headers.get('content-type') || ''; return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text() }; };
const waitJob = async (jid) => { for (let i = 0; i < 100; i++) { await jobs.tick(); const j = (await call('GET', '/api/jobs/' + jid)).body; if (j.status === 'done' || j.status === 'failed') return j; await new Promise((r) => setTimeout(r, 150)); } throw new Error('job timeout ' + JSON.stringify((await call('GET', '/api/jobs/' + jid)).body)); };
const waitDoc = async (did) => { for (let i = 0; i < 100; i++) { await jobs.tick(); const d = (await call('GET', '/api/documents/' + did)).body; if (d.status === 'ready' || d.status === 'failed') return d; await new Promise((r) => setTimeout(r, 150)); } throw new Error('doc timeout'); };
test.before(async () => { server = app.listen(0); base = 'http://127.0.0.1:' + server.address().port; });
test.after(() => { server.close(); jobs.stop(); });

test('auth: protected routes need a session; register and sign in', async () => {
  assert.equal((await call('GET', '/api/documents')).status, 401);
  assert.equal((await call('POST', '/api/auth/register', { email: 'a@b.co', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { email: 'a@b.co', password: 'longpassword' })).status, 200);
  cookie = ''; assert.equal((await call('POST', '/api/auth/login', { email: 'a@b.co', password: 'wrongwrong' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { email: 'a@b.co', password: 'longpassword' })).status, 200);
  assert.equal((await call('POST', '/api/auth/register', { email: 'x@b.co', password: 'longpassword' })).status, 403, 'second signup closed by default');
});
let mdId, pdfId;
test('documents: upload, validate, extract with page references, dedupe, OCR scanned page', async () => {
  const fd = new FormData();
  for (const f of ['t.pdf', 't.pptx', 't.docx', 'notes.md', 'scan.pdf']) fd.append('files', new Blob([fs.readFileSync(path.join(__dirname, f))]), f);
  fd.append('files', new Blob([Buffer.from('not a pdf')]), 'fake.pdf');
  fd.append('files', new Blob([Buffer.from('x')]), 'old.ppt');
  const r = await call('POST', '/api/documents', fd, true);
  assert.equal(r.status, 200);
  assert.equal(r.body.find((d) => d.name === 'fake.pdf').status, 'rejected');
  assert.match(r.body.find((d) => d.name === 'old.ppt').error, /old \.ppt/);
  const ids = r.body.filter((d) => d.id).map((d) => d.id);
  for (const i of ids) { const d = await waitDoc(i); assert.equal(d.status, 'ready', d.name + ' ' + d.error); }
  pdfId = r.body.find((d) => d.name === 't.pdf').id; mdId = r.body.find((d) => d.name === 'notes.md').id;
  const ch = (await call('GET', `/api/documents/${pdfId}/chunks`)).body; assert.equal(ch[0].loc, 'p. 1'); assert.match(ch[0].text, /Supply and demand/);
  const sl = (await call('GET', `/api/documents/${r.body.find((d) => d.name === 't.pptx').id}/chunks`)).body; assert.equal(sl[0].loc, 'slide 1');
  const sc = (await call('GET', `/api/documents/${r.body.find((d) => d.name === 'scan.pdf').id}/chunks`)).body; assert.match(sc[0].text, /variance/, 'scanned page read through the multimodal AI');
  const again = new FormData(); again.append('files', new Blob([fs.readFileSync(path.join(__dirname, 't.pdf'))]), 'copy.pdf');
  assert.equal((await call('POST', '/api/documents', again, true)).body[0].duplicate, true);
  const s = (await call('GET', '/api/search?q=residuals')).body; assert.equal(s[0].docId, mdId);
});
let cid;
test('course: built in the background; AI fallback after a quota error is recorded', async () => {
  const r = await call('POST', '/api/courses', { docIds: [mdId], level: 'zero' });
  const j = await waitJob(r.body.job); assert.equal(j.status, 'done', j.error);
  cid = j.result.courseId;
  const c = (await call('GET', '/api/courses/' + cid)).body; assert.equal(c.modules[0].lessons.length, 2);
  const u = (await call('GET', '/api/usage')).body;
  assert.ok(u.recent.some((x) => x.model === 'quota' && !x.ok), 'quota failure logged');
  assert.ok(u.recent.some((x) => x.model === 'ok' && x.ok && x.fallback), 'fallback success logged');
});
test('lesson: generated with source citations; tutor answers with sources; progress survives', async () => {
  const g = await call('POST', `/api/courses/${cid}/lessons/l1/generate`, {}); const j = await waitJob(g.body.job); assert.equal(j.status, 'done', j.error);
  const l = (await call('GET', `/api/courses/${cid}/lessons/l1`)).body.lesson;
  assert.equal(l.formulas[0].latex, '\\beta_1', 'single-backslash LaTeX repaired'); assert.ok(l.sources.length >= 1); assert.equal(l.sources[0].docId, mdId);
  const ch = (await call('POST', '/api/chats', { courseId: cid, lessonId: 'l1' })).body;
  const m = (await call('POST', `/api/chats/${ch.id}/message`, { text: 'What does OLS minimise?' })).body;
  assert.match(m.text, /\[S1\]/); assert.ok(m.sources.length);
  assert.equal((await call('GET', `/api/chats/${ch.id}`)).body.messages.length, 2);
  await call('PUT', `/api/courses/${cid}/progress/l1`, { status: 'done', level: 2 });
  await call('POST', '/api/attempts', { courseId: cid, lessonId: 'l1', concept: 'OLS', correct: false, question: { type: 'numeric', q: '2+2', answer: '4' }, answer: '5', source: 'practice', ms: 4000 });
  const c = (await call('GET', '/api/courses/' + cid)).body; assert.equal(c.progress.l1.status, 'done'); assert.equal(c.mastery.l1.wrong, 1);
  assert.equal((await call('GET', '/api/cards')).body.length, 1, 'wrong answer becomes a review card');
  assert.equal((await call('GET', '/api/mistakes')).body[0].concept, 'OLS');
});
test('budget: paid models are skipped when paid use is disabled; no provider gives a clear error', async () => {
  await call('PUT', '/api/settings', { disabled: ['mock'] });
  const r = await call('POST', '/api/practice/questions', { courseId: cid, lessonId: 'l1' });
  assert.equal(r.status, 503); assert.equal(r.body.code, 'no_provider');
  await call('PUT', '/api/settings', { disabled: [] });
  assert.equal((await call('POST', '/api/practice/questions', { courseId: cid, lessonId: 'l1' })).status, 200);
});
test('keys are stored encrypted and never returned', async () => {
  await call('PUT', '/api/keys/openai', { key: 'sk-test-1234567890abcd' });
  const s = (await call('GET', '/api/settings')).body; const p = s.providers.find((x) => x.id === 'openai');
  assert.equal(p.source, 'yours'); assert.equal(p.hint, '…abcd'); assert.ok(!JSON.stringify(s).includes('sk-test'));
});
test('export and delete: deleting a document removes chunks and course links', async () => {
  const e = (await call('GET', '/api/export')).body; assert.ok(e.courses.length && e.chunks.length);
  assert.equal((await call('DELETE', '/api/documents/' + mdId)).status, 200);
  assert.equal((await call('GET', '/api/search?q=residuals')).body.length, 0);
  assert.deepEqual((await call('GET', '/api/courses/' + cid)).body.docIds, []);
});
