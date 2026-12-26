// ALAQSYBA server: auth, documents, courses, AI gateway endpoints, tools data. Run: npm start
require('./env');
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db, DATA, id, now, J } = require('./db');
const { encrypt } = require('./env');
const G = require('./ai/gateway');
const P = require('./prompts');
const X = require('./docs/extract');
const core = require('./core');
const jobs = require('./jobs');

const app = express();
app.disable('x-powered-by');
// A tunnel on this computer (Tailscale, Caddy) is trusted to say who the visitor is; anyone else only with the setting.
app.set('trust proxy', process.env.LUMEN_TRUST_PROXY === '1' ? true : 'loopback');
const MAX_MB = +(process.env.LUMEN_MAX_UPLOAD_MB || 500);
const upload = multer({ defParamCharset: 'utf8', dest: path.join(DATA, 'tmp'), limits: { fileSize: MAX_MB * 1024 * 1024, files: 20 } });

app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' https://cdn.jsdelivr.net; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'" });
  next();
});
app.use(express.json({ limit: '4mb' }));

// ---------- helpers ----------
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  const st = e.status || (e.code === 'no_provider' ? 503 : 500);
  if (st >= 500 && !e.code) console.error(e);
  res.status(st).json({ error: e.message || 'Server error', code: e.code, estimate: e.estimate, fallbacks: e.fallbacks });
});
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((a) => a[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const buckets = new Map();
function limit(key, max, perMs) { const t = now(); const b = buckets.get(key) || { n: 0, t }; if (t - b.t > perMs) { b.n = 0; b.t = t; } b.n++; buckets.set(key, b); return b.n <= max; }
const rl = (max, perMs) => (req, res, next) => limit((req.user?.id || req.ip) + req.baseUrl + req.route?.path, max, perMs) ? next() : res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
const own = (table, idv, uid) => { const r = db.prepare(`SELECT * FROM ${table} WHERE id=? AND user_id=?`).get(idv, uid); if (!r) throw bad('Not found.', 404); return r; };
const getCourse = (cid, uid) => { const r = own('courses', cid, uid); return { id: r.id, ...J(r.data), created: r.created, updated: r.updated }; };
const saveCourse = (c, uid) => { const { id: cid, created, updated, ...data } = c; db.prepare('UPDATE courses SET data=?, updated=? WHERE id=? AND user_id=?').run(JSON.stringify(data), now(), cid, uid); };
const findLesson = (c, lid) => jobs.allLessons(c).find((l) => l.id === lid);

// ---------- auth ----------
const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
const check = (pw, h) => { const [salt, k] = h.split(':'); return crypto.timingSafeEqual(Buffer.from(k, 'hex'), crypto.scryptSync(pw, salt, 64)); };
function session(res, uid) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(token, uid, now() + 30 * 864e5);
  res.setHeader('Set-Cookie', `lumen_s=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}${process.env.LUMEN_SECURE_COOKIE === '1' || res.req.secure ? '; Secure' : ''}`);
}
app.use((req, res, next) => {
  const t = cookies(req).lumen_s;
  if (t) { const s = db.prepare('SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(t, now()); if (s) req.user = s; }
  next();
});
const auth = (req, res, next) => req.user ? next() : res.status(401).json({ error: 'Sign in first.', code: 'auth' });
app.post('/api/auth/register', rl(10, 60e3), wrap(async (req, res) => {
  const { email, password, name } = req.body || {};
  const count = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  if (count > 0 && process.env.LUMEN_ALLOW_SIGNUP !== 'true') throw bad('New accounts are closed on this server. Ask the owner, or set LUMEN_ALLOW_SIGNUP=true.', 403);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email || '')) throw bad('Enter a valid email address.');
  if (!password || password.length < 8) throw bad('Use a password of at least 8 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email.toLowerCase())) throw bad('An account with this email already exists.', 409);
  const uid = id('u');
  db.prepare('INSERT INTO users(id,email,name,pass,created) VALUES(?,?,?,?,?)').run(uid, email.toLowerCase(), String(name || '').slice(0, 80), hash(password), now());
  session(res, uid); res.json({ id: uid, email: email.toLowerCase(), name });
}));
app.post('/api/auth/login', rl(10, 60e3), wrap(async (req, res) => {
  const { email, password } = req.body || {}; const door = 'wrong-password ' + req.ip;
  if (buckets.get(door)?.n >= 20 && now() - buckets.get(door).t < 3600e3) throw bad('Too many wrong passwords. Try again in an hour.', 429);
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(email || '').toLowerCase());
  if (!u || !check(String(password || ''), u.pass)) { limit(door, 20, 3600e3); throw bad('Email or password is wrong.', 401); }
  session(res, u.id); res.json({ id: u.id, email: u.email, name: u.name });
}));
app.post('/api/auth/logout', (req, res) => { const t = cookies(req).lumen_s; if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t); res.setHeader('Set-Cookie', 'lumen_s=; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/me', (req, res) => res.json(req.user ? { user: req.user } : { user: null, signupOpen: db.prepare('SELECT COUNT(*) n FROM users').get().n === 0 || process.env.LUMEN_ALLOW_SIGNUP === 'true' }));

const api = express.Router();
api.use(auth);

// ---------- documents ----------
const docOut = (d) => ({ id: d.id, name: d.name, kind: d.kind, mime: d.mime, size: d.size, url: d.url, status: d.status, progress: d.progress, units: d.units, error: d.error, meta: J(d.meta, {}), created: d.created, updated: d.updated });
api.get('/documents', (req, res) => res.json(db.prepare('SELECT * FROM documents WHERE user_id=? ORDER BY created DESC').all(req.user.id).map(docOut)));
api.post('/documents', rl(30, 60e3), upload.array('files', 20), wrap(async (req, res) => {
  const out = [];
  for (const f of req.files || []) {
    try {
      const { kind, ext, mime } = X.kindOf(f.originalname);
      const head = Buffer.alloc(4096); const fd = fs.openSync(f.path, 'r'); const nread = fs.readSync(fd, head, 0, 4096, 0); fs.closeSync(fd);
      X.validate(head.subarray(0, nread), kind, ext);
      const sha = crypto.createHash('sha256').update(fs.readFileSync(f.path)).digest('hex');
      const dup = db.prepare('SELECT * FROM documents WHERE user_id=? AND sha256=?').get(req.user.id, sha);
      if (dup) { fs.unlinkSync(f.path); out.push({ ...docOut(dup), duplicate: true }); continue; }
      const did = id('d'); const dest = path.join(DATA, 'files', did + ext);
      fs.renameSync(f.path, dest);
      db.prepare('INSERT INTO documents(id,user_id,name,kind,mime,size,sha256,path,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(did, req.user.id, f.originalname.slice(0, 200), kind, mime, f.size, sha, dest, 'queued', now(), now());
      jobs.enqueue(req.user.id, 'process_doc', did);
      out.push(docOut(db.prepare('SELECT * FROM documents WHERE id=?').get(did)));
    } catch (e) { try { fs.unlinkSync(f.path); } catch {} out.push({ name: f.originalname, error: e.message, status: 'rejected' }); }
  }
  res.json(out);
}));
api.post('/documents/link', rl(30, 60e3), wrap(async (req, res) => {
  const url = String(req.body?.url || '').trim();
  let u; try { u = new URL(url); } catch { throw bad('That is not a valid link.'); }
  if (!/^https?:$/.test(u.protocol)) throw bad('Only http and https links are supported.');
  const yt = /(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(u.hostname);
  const did = id('d');
  db.prepare('INSERT INTO documents(id,user_id,name,kind,mime,url,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?)').run(did, req.user.id, yt ? 'YouTube: ' + url : url, yt ? 'youtube' : 'web', yt ? 'video/*' : 'text/html', url, 'queued', now(), now());
  jobs.enqueue(req.user.id, 'process_doc', did);
  res.json(docOut(db.prepare('SELECT * FROM documents WHERE id=?').get(did)));
}));
api.post('/documents/text', wrap(async (req, res) => {
  const text = String(req.body?.text || ''); const name = String(req.body?.name || 'Pasted text').slice(0, 120) + '.txt';
  if (text.trim().length < 20) throw bad('Paste at least a few sentences.');
  const did = id('d'); const dest = path.join(DATA, 'files', did + '.txt'); fs.writeFileSync(dest, text);
  db.prepare('INSERT INTO documents(id,user_id,name,kind,mime,size,sha256,path,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(did, req.user.id, name, 'text', 'text/plain', text.length, crypto.createHash('sha256').update(text).digest('hex'), dest, 'queued', now(), now());
  jobs.enqueue(req.user.id, 'process_doc', did);
  res.json(docOut(db.prepare('SELECT * FROM documents WHERE id=?').get(did)));
}));
api.get('/documents/:id', wrap(async (req, res) => res.json(docOut(own('documents', req.params.id, req.user.id)))));
api.get('/documents/:id/file', wrap(async (req, res) => {
  const d = own('documents', req.params.id, req.user.id);
  if (!d.path || !fs.existsSync(d.path)) throw bad('The original file is not stored for this item.', 404);
  res.setHeader('Content-Type', d.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${/^(application\/pdf|image\/|video\/|audio\/|text\/plain)/.test(d.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(d.name)}`);
  res.sendFile(path.resolve(d.path));
}));
api.get('/documents/:id/chunks', wrap(async (req, res) => { own('documents', req.params.id, req.user.id); res.json(db.prepare('SELECT id, ord, loc, ref, text FROM chunks WHERE doc_id=? ORDER BY ord').all(req.params.id).map((c) => ({ ...c, ref: J(c.ref, {}) }))); }));
api.post('/documents/:id/reprocess', wrap(async (req, res) => {
  const d = own('documents', req.params.id, req.user.id);
  // A document that was read completely is read afresh; an unfinished one continues where it stopped.
  if (d.status === 'ready' && !J(d.meta, {}).ocrMissing) db.prepare('DELETE FROM ai_cache WHERE doc_id=?').run(d.id);
  db.prepare("UPDATE documents SET status='queued', error=NULL WHERE id=?").run(d.id);
  res.json({ job: jobs.enqueue(req.user.id, 'process_doc', d.id, { confirmed: req.body?.confirmed === true }) });
}));
api.delete('/documents/:id', wrap(async (req, res) => {
  const d = own('documents', req.params.id, req.user.id);
  db.transaction(() => {
    db.prepare('DELETE FROM documents WHERE id=?').run(d.id); // chunks and index rows cascade
    db.prepare("DELETE FROM jobs WHERE ref_id=? AND type='process_doc'").run(d.id);
    for (const c of db.prepare('SELECT id, data FROM courses WHERE user_id=?').all(req.user.id)) { const x = J(c.data); if (x.docIds?.includes(d.id)) { x.docIds = x.docIds.filter((i) => i !== d.id); db.prepare('UPDATE courses SET data=? WHERE id=?').run(JSON.stringify(x), c.id); } }
    db.prepare('DELETE FROM notes WHERE doc_id=? AND user_id=?').run(d.id, req.user.id);
  })();
  if (d.path) try { fs.unlinkSync(d.path); } catch {}
  res.json({ ok: true });
}));
api.get('/search', wrap(async (req, res) => res.json(core.search(req.user.id, String(req.query.q || ''), { docIds: req.query.docs ? String(req.query.docs).split(',') : null, limit: Math.min(+req.query.limit || 12, 40) }).map((h) => ({ docId: h.doc_id, name: h.name, loc: h.loc, ref: h.ref, excerpt: h.text.slice(0, 400) })))));

// ---------- jobs ----------
const jobOut = (j) => ({ id: j.id, type: j.type, refId: j.ref_id, status: j.status, progress: j.progress, message: j.message, error: j.error, attempts: j.attempts, result: J(j.result, null), log: j.log, created: j.created, updated: j.updated, payload: J(j.payload, {}) });
api.get('/jobs', (req, res) => res.json(db.prepare(`SELECT * FROM jobs WHERE user_id=? ${req.query.active ? "AND (status IN ('queued','running') OR updated>?)" : ''} ORDER BY created DESC LIMIT 50`).all(...[req.user.id, ...(req.query.active ? [now() - 120e3] : [])]).map(jobOut)));
api.get('/jobs/:id', wrap(async (req, res) => res.json(jobOut(own('jobs', req.params.id, req.user.id)))));
api.post('/jobs/:id/retry', wrap(async (req, res) => {
  const j = own('jobs', req.params.id, req.user.id); if (j.status !== 'failed') throw bad('Only a failed job can be retried.', 409);
  db.prepare("UPDATE jobs SET status='queued', attempts=0, error=NULL, result=NULL, run_after=0, payload=? WHERE id=?").run(JSON.stringify({ ...J(j.payload, {}), confirmed: req.body?.confirmed === true }), j.id);
  res.json({ ok: true });
}));

// ---------- courses ----------
api.get('/courses', (req, res) => res.json(db.prepare('SELECT id, data, created, updated FROM courses WHERE user_id=? ORDER BY updated DESC').all(req.user.id).map((r) => { const c = J(r.data); const ls = jobs.allLessons(c); const pr = db.prepare('SELECT lesson_id, data FROM progress WHERE course_id=?').all(r.id).map((p) => J(p.data, {})); return { id: r.id, title: c.title, subject: c.subject, overview: c.overview, lessons: ls.length, done: pr.filter((p) => p.status === 'done' || p.status === 'skipped').length, docIds: c.docIds, created: r.created, updated: r.updated }; })));
api.post('/courses', rl(10, 60e3), wrap(async (req, res) => {
  const { docIds = [], level, style, goal, topic } = req.body || {};
  for (const d of docIds) { const r = own('documents', d, req.user.id); if (r.status !== 'ready') throw bad(`"${r.name}" is still being processed. Wait until it is ready.`, 409); }
  if (!docIds.length && !String(topic || '').trim()) throw bad('Choose at least one source or write a topic.');
  res.json({ job: jobs.enqueue(req.user.id, 'build_course', null, { docIds, level, style, goal, topic }) });
}));
api.get('/courses/:id', wrap(async (req, res) => {
  const c = getCourse(req.params.id, req.user.id);
  const progress = Object.fromEntries(db.prepare('SELECT lesson_id, data FROM progress WHERE course_id=?').all(c.id).map((p) => [p.lesson_id, J(p.data, {})]));
  const written = db.prepare('SELECT lesson_id FROM lessons WHERE course_id=?').all(c.id).map((r) => r.lesson_id);
  const docs = (c.docIds || []).map((d) => db.prepare('SELECT id,name,kind,status FROM documents WHERE id=?').get(d)).filter(Boolean);
  res.json({ ...c, progress, written, docs, mastery: core.mastery(req.user.id, c.id) });
}));
api.put('/courses/:id', wrap(async (req, res) => { const c = getCourse(req.params.id, req.user.id); for (const k of ['title', 'modules', 'level', 'style', 'goal']) if (req.body[k] !== undefined) c[k] = req.body[k]; saveCourse(c, req.user.id); res.json({ ok: true }); }));
api.delete('/courses/:id', wrap(async (req, res) => { own('courses', req.params.id, req.user.id); db.prepare('DELETE FROM courses WHERE id=?').run(req.params.id); db.prepare('DELETE FROM cards WHERE course_id=? AND user_id=?').run(req.params.id, req.user.id); res.json({ ok: true }); }));
api.post('/courses/:id/reorganize', rl(10, 60e3), wrap(async (req, res) => {
  const c = getCourse(req.params.id, req.user.id);
  const r = await G.runJSON({ uid: req.user.id, task: 'reorganize', prompt: P.reorganize({ instruction: String(req.body.instruction || ''), course: c }), effort: 'low', minOut: 2500, maxOut: 8000, confirmed: req.body.confirmed });
  let mx = Math.max(0, ...jobs.allLessons(c).map((l) => +l.id.slice(1) || 0)); const old = new Set(jobs.allLessons(c).map((l) => l.id));
  c.modules = (r.data.modules || []).map((m) => ({ title: String(m.title || ''), lessons: (m.lessons || []).map((l) => ({ ...l, id: old.has(l.id) ? l.id : 'l' + (++mx), title: String(l.title || 'Lesson'), keywords: l.keywords || [], concepts: l.concepts || [], prerequisites: l.prerequisites || [] })) })).filter((m) => m.lessons.length);
  saveCourse(c, req.user.id); res.json({ note: r.data.note || 'Updated.', model: r.label });
}));
api.get('/courses/:id/lessons/:lid', wrap(async (req, res) => {
  const c = getCourse(req.params.id, req.user.id); if (!findLesson(c, req.params.lid)) throw bad('Lesson not found.', 404);
  const row = db.prepare('SELECT data FROM lessons WHERE course_id=? AND lesson_id=?').get(c.id, req.params.lid);
  const job = db.prepare("SELECT * FROM jobs WHERE user_id=? AND type='gen_lesson' AND ref_id=? ORDER BY created DESC LIMIT 1").get(req.user.id, c.id + '/' + req.params.lid);
  res.json({ lesson: row ? J(row.data) : null, job: job ? jobOut(job) : null });
}));
api.post('/courses/:id/lessons/:lid/generate', rl(20, 60e3), wrap(async (req, res) => {
  const c = getCourse(req.params.id, req.user.id); if (!findLesson(c, req.params.lid)) throw bad('Lesson not found.', 404);
  const ref = c.id + '/' + req.params.lid;
  const active = db.prepare("SELECT id FROM jobs WHERE user_id=? AND type='gen_lesson' AND ref_id=? AND status IN ('queued','running')").get(req.user.id, ref);
  res.json({ job: active?.id || jobs.enqueue(req.user.id, 'gen_lesson', ref, { courseId: c.id, lessonId: req.params.lid, level: req.body?.level, style: req.body?.style }) });
}));
api.put('/courses/:id/progress/:lid', wrap(async (req, res) => {
  own('courses', req.params.id, req.user.id);
  db.prepare('INSERT INTO progress(course_id,lesson_id,user_id,data,updated) VALUES(?,?,?,?,?) ON CONFLICT(course_id,lesson_id) DO UPDATE SET data=excluded.data, updated=excluded.updated').run(req.params.id, req.params.lid, req.user.id, JSON.stringify(req.body || {}), now());
  res.json({ ok: true });
}));
api.get('/courses/:id/graph', wrap(async (req, res) => {
  const c = getCourse(req.params.id, req.user.id); const m = core.mastery(req.user.id, c.id);
  const pr = Object.fromEntries(db.prepare('SELECT lesson_id, data FROM progress WHERE course_id=?').all(c.id).map((p) => [p.lesson_id, J(p.data, {})]));
  const ls = jobs.allLessons(c); const byTitle = Object.fromEntries(ls.map((l) => [l.title.toLowerCase(), l.id]));
  const nodes = ls.map((l, i) => ({ id: l.id, title: l.title, module: c.modules.findIndex((x) => x.lessons.includes(l)), kind: l.kind, status: pr[l.id]?.status || 'new', mastery: m[l.id]?.mastery ?? null, answered: m[l.id] ? m[l.id].right + m[l.id].wrong : 0, concepts: l.concepts || [], order: i }));
  const edges = []; ls.forEach((l, i) => { const pre = (l.prerequisites || []).map((t) => byTitle[String(t).toLowerCase()]).filter(Boolean); if (pre.length) pre.forEach((p) => edges.push([p, l.id])); else if (i > 0) edges.push([ls[i - 1].id, l.id]); });
  res.json({ title: c.title, nodes, edges });
}));

// ---------- practice, quizzes, grading ----------
const ctxSources = (uid, c, q, max = 9000, limit = 6, tight = false) => c.docIds?.length ? core.sourceBlock(core.search(uid, q, { docIds: c.docIds, limit }), max, tight ? 400 : 800) : { text: '', sources: [] };
api.post('/practice/questions', rl(30, 60e3), wrap(async (req, res) => {
  const { courseId, lessonId, level = 1, n = 5, avoid = [] } = req.body;
  const c = getCourse(courseId, req.user.id); const l = findLesson(c, lessonId); if (!l) throw bad('Lesson not found.', 404);
  const weak = db.prepare('SELECT concept FROM attempts WHERE user_id=? AND course_id=? AND lesson_id=? AND correct=0 AND concept IS NOT NULL ORDER BY created DESC LIMIT 5').all(req.user.id, courseId, lessonId).map((r) => r.concept).join('; ');
  const r = await G.runJSON({ uid: req.user.id, task: 'questions', minOut: 2500, maxOut: 8000, confirmed: req.body.confirmed, build: ({ chars, tight }) => { const sb = ctxSources(req.user.id, c, [l.title, ...(l.keywords || [])].join(' '), Math.min(9000, chars), 6, tight); return { prompt: P.questions({ course: c, lesson: l, level, n: Math.min(tight ? 6 : 10, n), sources: sb.text, avoid, weak }), sources: sb.sources }; } });
  res.json({ questions: r.data.questions || [], sources: r.built.sources, model: r.label, fallbacks: r.fallbacks });
}));
api.post('/quiz', rl(10, 60e3), wrap(async (req, res) => {
  const { courseId, lessonIds = [], n = 10, difficulty = 'mixed' } = req.body;
  const c = getCourse(courseId, req.user.id); const ls = jobs.allLessons(c).filter((l) => lessonIds.includes(l.id));
  if (!ls.length) throw bad('Choose at least one lesson.');
  const hits = c.docIds?.length ? ls.flatMap((l) => core.search(req.user.id, [l.title, ...(l.keywords || [])].join(' '), { docIds: c.docIds, limit: 2 })) : [];
  const want = Math.max(1, Math.min(40, +n || 10)), asked = { uid: req.user.id, task: 'questions', timeout: 240000, confirmed: req.body.confirmed };
  // A small free limit gives about 6 questions per answer, so a longer quiz is written in rounds.
  const small = await G.isTight(req.user.id, 'questions'), step = small ? 6 : want; const questions = []; let sources = [], model = '';
  for (let done = 0, round = 0; done < want; done += step, round++) {
    const count = Math.min(step, want - done), rounds = Math.ceil(want / step);
    const some = rounds > 1 && ls.length > 1 ? ls.filter((_, k) => k % Math.min(rounds, ls.length) === round % Math.min(rounds, ls.length)) : ls;
    const r = await G.runJSON({ ...asked, wait: small, minOut: 2500, maxOut: small ? 5000 : 14000, build: ({ chars, tight }) => {
      const mine = hits.filter((h) => some === ls || some.some((l) => core.search(req.user.id, [l.title, ...(l.keywords || [])].join(' '), { docIds: c.docIds, limit: 2 }).some((x) => x.id === h.id)));
      const sb = core.sourceBlock(tight ? jobs.lean(mine) : mine, Math.min(24000, chars), tight ? 400 : 800);
      return { prompt: P.quiz({ course: c, lessons: some, n: count, difficulty, sources: sb.text }) + (questions.length ? '\nDo not repeat: ' + questions.slice(-12).map((q) => String(q.q).slice(0, 90)).join(' | ') : ''), sources: sb.sources };
    } });
    // Citations are numbered per round; shift them so they stay correct in the joined list.
    const shift = sources.length; sources = [...sources, ...r.built.sources.map((x) => ({ ...x, n: x.n + shift }))]; model = r.label;
    questions.push(...(r.data.questions || []).map((q) => shift && q.cite ? { ...q, cite: String(q.cite).replace(/S(\d+)/g, (_, k) => 'S' + (+k + shift)) } : q));
  }
  res.json({ questions, sources, model });
}));
api.post('/attempts', wrap(async (req, res) => {
  const b = req.body || {};
  db.prepare('INSERT INTO attempts(user_id,course_id,lesson_id,concept,correct,ms,confidence,source,question,answer,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(req.user.id, b.courseId || null, b.lessonId || null, b.concept ? String(b.concept).slice(0, 200) : null, b.correct ? 1 : 0, b.ms || null, b.confidence ?? null, b.source || null, b.question ? JSON.stringify(b.question).slice(0, 20000) : null, b.answer != null ? JSON.stringify(b.answer).slice(0, 4000) : null, now());
  if (!b.correct && b.question && b.source !== 'review' && b.source !== 'flashcard') db.prepare('INSERT INTO cards(id,user_id,course_id,lesson_id,kind,data,box,due,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id('k'), req.user.id, b.courseId || null, b.lessonId || null, 'question', JSON.stringify(b.question), 0, core.addDays(1), now(), now());
  res.json({ ok: true });
}));
const aiText = (task, promptFn) => wrap(async (req, res) => { const r = await G.run({ uid: req.user.id, task, prompt: promptFn(req.body), minOut: 1200, maxOut: 3000, confirmed: req.body.confirmed }); res.json({ text: r.text, model: r.label, fallbacks: r.fallbacks }); });
const aiJ = (task, promptFn, maxOut = 3000) => wrap(async (req, res) => { const r = await G.runJSON({ uid: req.user.id, task, prompt: promptFn(req.body), minOut: 1200, maxOut, confirmed: req.body.confirmed }); res.json({ ...r.data, model: r.label, fallbacks: r.fallbacks }); });
api.post('/ai/grade', rl(60, 60e3), aiJ('grade', (b) => P.grade(b)));
api.post('/ai/explain-mistake', rl(30, 60e3), aiText('explain', (b) => P.explainMistake(b)));
api.post('/ai/verify', rl(30, 60e3), aiJ('verify', (b) => P.verify(b)));
api.post('/ai/study-plan', rl(20, 60e3), aiText('plan', (b) => P.studyPlan(b)));
api.post('/ai/code', rl(20, 60e3), aiText('explain', (b) => `You are a patient programming tutor. Language: ${b.lang}. ${b.action === 'debug' ? 'The code fails or gives a wrong result. Find the bug, explain why it happens in plain words, and show the corrected code.' : 'Explain this code line by line for a beginner, then say what it prints.'}\nCode:\n\`\`\`\n${String(b.code || '').slice(0, 12000)}\n\`\`\`\nOutput or error:\n${String(b.output || '').slice(0, 4000)}`));
api.post('/ai/interpret', rl(20, 60e3), aiText('explain', (b) => `Interpret these statistical results for a student, first intuitively, then formally. Say what each important number means, which assumptions may be violated given the diagnostics, and what to do next. Do not invent numbers that are not given.\n${String(b.summary || '').slice(0, 12000)}`));
api.post('/ai/visual', rl(20, 60e3), aiJ('visual', (b) => P.visual(String(b.q || '')), 4000));

// ---------- tutor chats ----------
api.get('/chats', (req, res) => res.json(db.prepare('SELECT id, course_id, lesson_id, title, mode, updated, json_array_length(messages) n FROM chats WHERE user_id=? ORDER BY updated DESC LIMIT 200').all(req.user.id)));
api.post('/chats', wrap(async (req, res) => { const cid = id('t'); db.prepare('INSERT INTO chats(id,user_id,course_id,lesson_id,title,mode,messages,updated) VALUES(?,?,?,?,?,?,?,?)').run(cid, req.user.id, req.body.courseId || null, req.body.lessonId || null, String(req.body.title || 'New conversation').slice(0, 120), req.body.mode || 'explain', '[]', now()); res.json({ id: cid }); }));
api.get('/chats/:id', wrap(async (req, res) => { const c = own('chats', req.params.id, req.user.id); res.json({ ...c, messages: J(c.messages, []) }); }));
api.patch('/chats/:id', wrap(async (req, res) => { own('chats', req.params.id, req.user.id); if (req.body.mode) db.prepare('UPDATE chats SET mode=? WHERE id=?').run(req.body.mode, req.params.id); if (req.body.title) db.prepare('UPDATE chats SET title=? WHERE id=?').run(String(req.body.title).slice(0, 120), req.params.id); res.json({ ok: true }); }));
api.delete('/chats/:id', wrap(async (req, res) => { own('chats', req.params.id, req.user.id); db.prepare('DELETE FROM chats WHERE id=?').run(req.params.id); res.json({ ok: true }); }));
api.post('/chats/:id/message', rl(30, 60e3), wrap(async (req, res) => {
  const ch = own('chats', req.params.id, req.user.id); const msgs = J(ch.messages, []);
  const text = String(req.body.text || '').slice(0, 8000); if (!text.trim()) throw bad('Write a question first.');
  const s = G.settings(req.user.id);
  let course = null, lesson = null, sb = { text: '', sources: [] };
  if (ch.course_id) { try { course = getCourse(ch.course_id, req.user.id); lesson = ch.lesson_id ? findLesson(course, ch.lesson_id) : null; } catch {} }
  const q = [text, req.body.selection || '', lesson?.title || '', ...(lesson?.keywords || [])].join(' ');
  const docIds = req.body.docIds?.length ? req.body.docIds : course?.docIds || null;
  const hits = core.search(req.user.id, q, { docIds, limit: 6 });
  if (req.body.docId && req.body.loc) { const pin = db.prepare('SELECT c.id, c.doc_id, c.loc, c.ref, c.text, d.name, d.kind FROM chunks c JOIN documents d ON d.id=c.doc_id WHERE c.doc_id=? AND c.loc=? AND c.user_id=?').get(req.body.docId, req.body.loc, req.user.id); if (pin) hits.unshift({ ...pin, ref: J(pin.ref, {}) }); }
  const mistakes = course ? db.prepare('SELECT DISTINCT concept FROM attempts WHERE user_id=? AND course_id=? AND correct=0 AND concept IS NOT NULL ORDER BY created DESC LIMIT 6').all(req.user.id, course.id).map((r) => r.concept).join('; ') : '';
  const notes = lesson ? db.prepare('SELECT body FROM notes WHERE user_id=? AND course_id=? AND lesson_id=? LIMIT 3').all(req.user.id, course.id, lesson.id).map((n) => n.body.slice(0, 800)).join('\n') : '';
  const lessonRow = lesson ? J(db.prepare('SELECT data FROM lessons WHERE course_id=? AND lesson_id=?').get(course.id, lesson.id)?.data, null) : null;
  const system = P.tutorSystem({ course, lesson, level: course?.level || s.teaching.level, style: req.body.style || course?.style || s.teaching.style, mode: ch.mode, mistakes, notes }) + (lessonRow ? `\nWhat the lesson already showed: ${(lessonRow.intuition || []).join(' ').slice(0, 1500)} Formulas: ${(lessonRow.formulas || []).map((f) => f.name + ': ' + f.latex).join('; ')}` : '');
  const userText = (room) => { if (room < 12000) sb = core.sourceBlock(jobs.lean(hits), room, 400); else sb = core.sourceBlock(hits, room); return (req.body.selection ? `About this passage${req.body.loc ? ' (' + req.body.loc + ')' : ''}: "${String(req.body.selection).slice(0, 3000)}"\n\n` : '') + text + (sb.text ? `\n\n<sources>${sb.text}</sources>` : '\n\n(No matching passages were found in the learner\'s sources.)'); };
  const history = msgs.slice(-12).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text.slice(0, 4000) }));
  const r = await G.run({ uid: req.user.id, task: 'tutor', system, minOut: 1500, maxOut: 4000, build: ({ chars, tight }) => {
    if (!tight) return { messages: [...history, { role: 'user', text: userText(12000) }], sources: sb.sources };
    // Little room: the newest messages first, then the sources.
    const old = []; let left = Math.floor(chars * 0.4); for (const m of [...history].reverse()) { const t = m.text.slice(0, 1200); if (t.length > left) break; left -= t.length; old.unshift({ ...m, text: t }); }
    while (old.length && old[0].role !== 'user') old.shift();
    return { messages: [...old, { role: 'user', text: userText(Math.floor(chars * 0.6)) }], sources: sb.sources };
  }, confirmed: req.body.confirmed });
  if (r.truncated) r.text += '\n\n*The answer was cut off at the length limit. Ask me to continue.*';
  msgs.push({ role: 'user', text, selection: req.body.selection || null, loc: req.body.loc || null, t: now() });
  msgs.push({ role: 'assistant', text: r.text, sources: r.built.sources, model: r.label, fallbacks: r.fallbacks, t: now() });
  db.prepare('UPDATE chats SET messages=?, updated=?, title=CASE WHEN title=\'New conversation\' THEN ? ELSE title END WHERE id=?').run(JSON.stringify(msgs.slice(-200)), now(), text.slice(0, 70), ch.id);
  res.json(msgs[msgs.length - 1]);
}));

// ---------- cards (review + flashcards) ----------
api.get('/cards', (req, res) => res.json(db.prepare(`SELECT * FROM cards WHERE user_id=? ${req.query.due ? 'AND due<=?' : ''} ORDER BY due LIMIT 2000`).all(...[req.user.id, ...(req.query.due ? [core.addDays(0)] : [])]).map((c) => ({ ...c, data: J(c.data, {}) }))));
api.post('/cards', wrap(async (req, res) => { const { front, back, deck = 'My cards', courseId = null, lessonId = null } = req.body || {}; if (!String(front || '').trim() || !String(back || '').trim()) throw bad('A card needs a front and a back.'); const kid = id('k'); db.prepare('INSERT INTO cards(id,user_id,course_id,lesson_id,kind,data,box,due,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)').run(kid, req.user.id, courseId, lessonId, 'flash', JSON.stringify({ front: String(front).slice(0, 4000), back: String(back).slice(0, 8000), deck: String(deck).slice(0, 120) }), 0, core.addDays(0), now(), now()); res.json({ id: kid }); }));
api.post('/cards/:id/review', wrap(async (req, res) => { const c = own('cards', req.params.id, req.user.id); const r = core.review(c, !!req.body.correct); db.prepare('UPDATE cards SET box=?, due=?, updated=? WHERE id=?').run(r.box, r.due, now(), c.id); res.json(r); }));
api.delete('/cards/:id', wrap(async (req, res) => { own('cards', req.params.id, req.user.id); db.prepare('DELETE FROM cards WHERE id=?').run(req.params.id); res.json({ ok: true }); }));
api.post('/flashcards/generate', rl(10, 60e3), wrap(async (req, res) => {
  const { courseId, lessonId, docId, n = 12 } = req.body; let title = '', text = '', parts = null;
  if (courseId && lessonId) { const c = getCourse(courseId, req.user.id); const l = findLesson(c, lessonId); title = l.title; const row = db.prepare('SELECT data FROM lessons WHERE course_id=? AND lesson_id=?').get(courseId, lessonId); text = row ? row.data.slice(0, 30000) : ctxSources(req.user.id, c, l.title + ' ' + (l.keywords || []).join(' '), 20000).text; }
  else if (docId) { const d = own('documents', docId, req.user.id); title = d.name; parts = db.prepare('SELECT loc, text FROM chunks WHERE doc_id=? ORDER BY ord').all(docId).map((r) => `[${r.loc}] ${r.text}`); text = parts.join('\n').slice(0, 40000); }
  else throw bad('Choose a lesson or a document.');
  if (!text) throw bad('There is no content to make cards from yet. Open the lesson first so it is written.');
  const r = await G.runJSON({ uid: req.user.id, task: 'flashcards', build: ({ chars, tight }) => ({ prompt: P.flashcards({ title, text: parts ? jobs.evenly(tight ? parts.map((x) => x.replace(/\s+/g, ' ')) : parts, Math.min(40000, chars)) : text.slice(0, Math.min(30000, chars)), n: Math.min(tight ? 20 : 40, n) }) }), minOut: 2000, maxOut: 6000, confirmed: req.body.confirmed });
  const ins = db.prepare('INSERT INTO cards(id,user_id,course_id,lesson_id,kind,data,box,due,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)');
  const cards = (r.data.cards || []).filter((c) => c.front && c.back).map((c) => { const kid = id('k'); ins.run(kid, req.user.id, courseId || null, lessonId || null, 'flash', JSON.stringify({ ...c, deck: title, docId: docId || null }), 0, core.addDays(0), now(), now()); return kid; });
  res.json({ created: cards.length, model: r.label });
}));
api.get('/mistakes', (req, res) => res.json(core.mistakes(req.user.id)));

// ---------- notes ----------
api.get('/notes', (req, res) => res.json(db.prepare('SELECT * FROM notes WHERE user_id=? ORDER BY updated DESC').all(req.user.id)));
api.post('/notes', wrap(async (req, res) => { const nid = id('n'); const b = req.body || {}; db.prepare('INSERT INTO notes(id,user_id,title,body,course_id,lesson_id,doc_id,loc,updated) VALUES(?,?,?,?,?,?,?,?,?)').run(nid, req.user.id, String(b.title || 'Untitled note').slice(0, 200), String(b.body || ''), b.courseId || null, b.lessonId || null, b.docId || null, b.loc || null, now()); res.json({ id: nid }); }));
api.put('/notes/:id', wrap(async (req, res) => { own('notes', req.params.id, req.user.id); db.prepare('UPDATE notes SET title=?, body=?, updated=? WHERE id=?').run(String(req.body.title || 'Untitled note').slice(0, 200), String(req.body.body || ''), now(), req.params.id); res.json({ ok: true }); }));
api.delete('/notes/:id', wrap(async (req, res) => { own('notes', req.params.id, req.user.id); db.prepare('DELETE FROM notes WHERE id=?').run(req.params.id); res.json({ ok: true }); }));

// ---------- video studio ----------
api.get('/videos', (req, res) => res.json(db.prepare('SELECT id, data, updated FROM videos WHERE user_id=? ORDER BY updated DESC').all(req.user.id).map((v) => ({ id: v.id, updated: v.updated, ...J(v.data, {}) }))));
api.post('/videos/storyboard', rl(10, 60e3), wrap(async (req, res) => {
  const { topic, style = 'Minimal editorial presentation', audience, minutes = 3, courseId, lessonId } = req.body || {};
  if (!String(topic || '').trim()) throw bad('Describe what the video should explain.');
  let sb = { text: '', sources: [] };
  if (courseId) { const c = getCourse(courseId, req.user.id); const l = lessonId ? findLesson(c, lessonId) : null; sb = ctxSources(req.user.id, c, topic + ' ' + (l?.title || ''), 10000); }
  const r = await G.runJSON({ uid: req.user.id, task: 'storyboard', effort: 'low', minOut: 3000, build: ({ chars, tight }) => ({ prompt: P.storyboard({ topic, style, audience, minutes: Math.min(tight ? 4 : 15, +minutes || 3), sources: sb.text.slice(0, chars) }) }), maxOut: 12000, timeout: 240000, confirmed: req.body.confirmed });
  const vid = id('v'); const data = { ...r.data, topic, style, audience, minutes, sources: sb.sources, model: r.label, courseId: courseId || null, lessonId: lessonId || null };
  db.prepare('INSERT INTO videos(id,user_id,data,updated) VALUES(?,?,?,?)').run(vid, req.user.id, JSON.stringify(data), now());
  res.json({ id: vid, ...data });
}));
api.put('/videos/:id', wrap(async (req, res) => { own('videos', req.params.id, req.user.id); db.prepare('UPDATE videos SET data=?, updated=? WHERE id=?').run(JSON.stringify(req.body || {}), now(), req.params.id); res.json({ ok: true }); }));
api.post('/videos/:id/scene/:n', rl(20, 60e3), wrap(async (req, res) => {
  const v = own('videos', req.params.id, req.user.id); const d = J(v.data); const n = +req.params.n; const sc = d.scenes?.[n]; if (!sc) throw bad('Scene not found.', 404);
  const r = await G.runJSON({ uid: req.user.id, task: 'storyboard', prompt: `Rewrite scene ${n + 1} of an educational video "${d.title}" (style: ${d.style}). Instruction: ${String(req.body.instruction || 'make it clearer')}.\nCurrent scene: ${JSON.stringify(sc)}\nNeighbouring scenes: ${JSON.stringify([d.scenes[n - 1]?.title, d.scenes[n + 1]?.title])}\nReturn one scene object with the same fields.`, maxOut: 3000 });
  d.scenes[n] = { ...sc, ...r.data }; db.prepare('UPDATE videos SET data=?, updated=? WHERE id=?').run(JSON.stringify(d), now(), v.id); res.json(d.scenes[n]);
}));
api.delete('/videos/:id', wrap(async (req, res) => { own('videos', req.params.id, req.user.id); db.prepare('DELETE FROM videos WHERE id=?').run(req.params.id); res.json({ ok: true }); }));

// ---------- settings, keys, usage ----------
api.get('/settings', wrap(async (req, res) => { const s = G.settings(req.user.id); res.json({ settings: s, providers: await G.status(req.user.id), models: G.REG.models.map((m) => ({ ...m, paid: G.isPaid(m, s) })), roles: G.REG.roles, registryChecked: G.REG.checked }); }));
api.put('/settings', wrap(async (req, res) => { const cur = G.settings(req.user.id); const b = req.body || {}; const next = { ...cur, ...b, budget: { ...cur.budget, ...(b.budget || {}) }, billing: { ...cur.billing, ...(b.billing || {}) }, teaching: { ...cur.teaching, ...(b.teaching || {}) } }; db.prepare('INSERT INTO settings(user_id,data) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(req.user.id, JSON.stringify(next)); res.json({ ok: true }); }));
api.put('/keys/:provider', wrap(async (req, res) => {
  const p = req.params.provider; if (!G.REG.providers[p] || G.REG.providers[p].keyless) throw bad('Unknown provider.');
  const key = String(req.body.key || '').trim(); if (key.length < 10) throw bad('That does not look like an API key.');
  db.prepare('INSERT INTO keys(user_id,provider,enc,hint,created) VALUES(?,?,?,?,?) ON CONFLICT(user_id,provider) DO UPDATE SET enc=excluded.enc, hint=excluded.hint, created=excluded.created').run(req.user.id, p, encrypt(key), '…' + key.slice(-4), now());
  for (const k of [...G.cooldown.keys()]) if (k.split(':')[0] === p) G.cooldown.delete(k);
  res.json({ ok: true });
}));
api.delete('/keys/:provider', wrap(async (req, res) => { db.prepare('DELETE FROM keys WHERE user_id=? AND provider=?').run(req.user.id, req.params.provider); res.json({ ok: true }); }));
api.post('/providers/:provider/test', rl(20, 60e3), wrap(async (req, res) => { try { res.json(await G.test(req.user.id, req.params.provider)); } catch (e) { res.json({ ok: false, error: e.message, kind: e.kind }); } }));
api.get('/usage', (req, res) => {
  const since = now() - (+req.query.days || 30) * 864e5; const uid = req.user.id;
  res.json({
    spent: G.spent(uid), budget: G.settings(uid).budget,
    byModel: db.prepare('SELECT provider, model, COUNT(*) calls, SUM(ok) ok, SUM(in_tok) in_tok, SUM(out_tok) out_tok, SUM(cost) cost, SUM(fallback) fallbacks FROM usage WHERE user_id=? AND created>=? GROUP BY provider, model ORDER BY calls DESC').all(uid, since),
    byDay: db.prepare("SELECT date(created/1000,'unixepoch','localtime') d, COUNT(*) calls, SUM(cost) cost FROM usage WHERE user_id=? AND created>=? GROUP BY d ORDER BY d").all(uid, since),
    recent: db.prepare('SELECT task, provider, model, in_tok, out_tok, cost, ok, error, fallback, ms, created FROM usage WHERE user_id=? ORDER BY created DESC LIMIT 60').all(uid)
  });
});

// ---------- stats, activity, export, account ----------
api.get('/stats', (req, res) => res.json(core.stats(req.user.id)));
api.post('/activity', (req, res) => { const sec = Math.max(0, Math.min(120, +req.body.sec || 0)); db.prepare('INSERT INTO activity(user_id,day,sec) VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET sec=sec+excluded.sec').run(req.user.id, core.dayStr(new Date()), sec); res.json({ ok: true }); });
api.get('/export', (req, res) => {
  const uid = req.user.id; const all = (t) => db.prepare(`SELECT * FROM ${t} WHERE user_id=?`).all(uid);
  const out = { exported: new Date().toISOString(), app: 'ALAQSYBA', user: { email: req.user.email, name: req.user.name },
    documents: all('documents').map(({ path: p, ...d }) => ({ ...d, meta: J(d.meta, {}) })),
    chunks: db.prepare('SELECT doc_id, ord, loc, text FROM chunks WHERE user_id=?').all(uid),
    courses: all('courses').map((c) => ({ ...c, data: J(c.data) })), lessons: all('lessons').map((l) => ({ ...l, data: J(l.data) })), progress: all('progress').map((p) => ({ ...p, data: J(p.data) })),
    attempts: all('attempts'), cards: all('cards').map((c) => ({ ...c, data: J(c.data) })), chats: all('chats').map((c) => ({ ...c, messages: J(c.messages, []) })), notes: all('notes'), videos: all('videos').map((v) => ({ ...v, data: J(v.data) })), activity: all('activity'), settings: G.settings(uid) };
  res.setHeader('Content-Disposition', `attachment; filename="alaqsyba-export-${core.dayStr(new Date())}.json"`);
  res.json(out);
});
api.delete('/account', wrap(async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  if (!check(String(req.body.password || ''), u.pass)) throw bad('Password is wrong.', 401);
  for (const d of db.prepare('SELECT path FROM documents WHERE user_id=?').all(u.id)) if (d.path) try { fs.unlinkSync(d.path); } catch {}
  db.prepare('DELETE FROM usage WHERE user_id=?').run(u.id);
  db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  res.setHeader('Set-Cookie', 'lumen_s=; Path=/; Max-Age=0'); res.json({ ok: true });
}));

app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API route.' }));
app.use((err, req, res, next) => { if (err instanceof multer.MulterError) return res.status(413).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `A file is larger than ${MAX_MB} MB.` : err.message }); next(err); });

// ---------- static files ----------
const NM = path.join(__dirname, '..', 'node_modules');
const vendor = { katex: 'katex/dist', mathjs: 'mathjs/lib/browser', mermaid: 'mermaid/dist', 'fonts/lora': '@fontsource/lora/files', 'fonts/source': '@fontsource/source-sans-3/files', 'fonts/mono': '@fontsource/jetbrains-mono/files' };
for (const [k, v] of Object.entries(vendor)) app.use('/vendor/' + k, express.static(path.join(NM, v), { maxAge: '30d', immutable: true }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: 0 }));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

const PORT = +(process.env.PORT || 3000);
if (require.main === module) {
  const HOST = process.env.HOST || '127.0.0.1';
  // Background work starts only after the port is ours, so two copies never work on one database.
  app.listen(PORT, HOST, () => { jobs.start(); require('./backup').start(); console.log(`ALAQSYBA is running at http://${HOST}:${PORT}`); })
    .on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. ALAQSYBA is probably running: open http://127.0.0.1:${PORT}` : e.message); process.exit(e.code === 'EADDRINUSE' ? 10 : 1); });
}
module.exports = { app, jobs };
