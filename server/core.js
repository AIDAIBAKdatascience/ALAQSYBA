// ALAQSYBA Core: deterministic functions. No generative AI here.
// Search, chunking, source references, spaced repetition, mastery and statistics.
const { db, now, J } = require('./db');

const STOP = new Set('the and for with from that this what how why into its are was were has have your about between using use of to in on a an is be by as or it at not can which these those than then there their also such each more most other some any only into when where who will would should could may might must does did done'.split(' '));
function ftsQuery(q) {
  const words = [...new Set(String(q).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])].filter((w) => !STOP.has(w)).slice(0, 24);
  return words.length ? words.map((w) => `"${w}"`).join(' OR ') : null;
}
function search(uid, q, { docIds = null, limit = 8 } = {}) {
  const fq = ftsQuery(q);
  if (!fq) return [];
  let sql = `SELECT c.id, c.doc_id, c.loc, c.ref, c.text, d.name, d.kind, bm25(chunks_fts) AS score FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN documents d ON d.id = c.doc_id WHERE chunks_fts MATCH ? AND c.user_id = ?`;
  const args = [fq, uid];
  if (docIds && docIds.length) { sql += ` AND c.doc_id IN (${docIds.map(() => '?').join(',')})`; args.push(...docIds); }
  sql += ' ORDER BY score LIMIT ?'; args.push(limit);
  try { return db.prepare(sql).all(...args).map((r) => ({ ...r, ref: J(r.ref, {}) })); } catch (e) { console.error('search failed:', e.message); return []; }
}
// Build a numbered source block for a prompt and the matching list the client shows as citations.
function sourceBlock(hits, maxChars = 14000, least = 800) {
  let out = ''; const sources = [];
  for (const h of hits) {
    if (out.length >= maxChars || (least < 800 && maxChars - out.length < least)) break;
    const n = sources.length + 1;
    const text = h.text.slice(0, Math.max(least < 800 ? 0 : 800, maxChars - out.length));
    out += `\n[S${n}] ${h.name}, ${h.loc}\n${text}\n`;
    sources.push({ n, docId: h.doc_id, name: h.name, loc: h.loc, ref: h.ref, kind: h.kind, excerpt: h.text.slice(0, 280) });
  }
  return { text: out, sources };
}
// Split extracted units into chunks that keep their location (page, slide, chapter, timestamp).
function toChunks(units, max = 5000) {
  const out = [];
  for (const u of units) {
    const t = String(u.text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!t) continue;
    if (t.length <= max) { out.push({ ...u, text: t }); continue; }
    let i = 0, part = 1;
    while (i < t.length) {
      let j = Math.min(t.length, i + max);
      if (j < t.length) { const k = t.lastIndexOf('\n', j); if (k > i + max * 0.5) j = k; }
      out.push({ ...u, loc: `${u.loc} (part ${part++})`, text: t.slice(i, j).trim() });
      i = j;
    }
  }
  return out;
}

// Spaced repetition: Leitner boxes with growing intervals.
const BOX = [1, 3, 7, 16, 35, 80];
const dayStr = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dayStr(d); };
function review(card, correct) {
  const box = correct ? Math.min((card.box || 0) + 1, BOX.length - 1) : 0;
  return { box, due: addDays(correct ? BOX[box] : 1) };
}

// Mastery from recent attempts: weighted toward recent answers, slow answers count a little less.
function mastery(uid, courseId) {
  const rows = db.prepare('SELECT lesson_id, correct, ms, created FROM attempts WHERE user_id=? AND course_id=? ORDER BY created DESC LIMIT 2000').all(uid, courseId);
  const by = {};
  for (const r of rows) {
    const b = (by[r.lesson_id] ||= { n: 0, w: 0, s: 0, right: 0, wrong: 0, lastWrong: null });
    if (b.n >= 20) continue;
    const w = Math.pow(0.88, b.n);
    b.w += w; b.s += w * (r.correct ? (r.ms && r.ms > 180000 ? 0.85 : 1) : 0); b.n++;
    r.correct ? b.right++ : (b.wrong++, b.lastWrong ||= r.created);
  }
  for (const k in by) by[k].mastery = by[k].w ? by[k].s / by[k].w : null;
  return by;
}
function mistakes(uid, limit = 200) {
  const rows = db.prepare('SELECT concept, course_id, lesson_id, question, answer, created FROM attempts WHERE user_id=? AND correct=0 ORDER BY created DESC LIMIT ?').all(uid, limit);
  const groups = {};
  for (const r of rows) { const k = (r.concept || 'Other').toLowerCase().trim(); (groups[k] ||= { concept: r.concept || 'Other', count: 0, items: [] }); groups[k].count++; if (groups[k].items.length < 6) groups[k].items.push({ ...r, question: J(r.question, null) }); }
  return Object.values(groups).sort((a, b) => b.count - a.count);
}
function stats(uid) {
  const days = db.prepare('SELECT day, sec FROM activity WHERE user_id=? ORDER BY day DESC LIMIT 400').all(uid);
  const ans = db.prepare("SELECT date(created/1000,'unixepoch','localtime') d, COUNT(*) n, SUM(correct) ok FROM attempts WHERE user_id=? GROUP BY d ORDER BY d DESC LIMIT 400").all(uid);
  const map = {};
  for (const d of days) (map[d.day] ||= { sec: 0, n: 0, ok: 0 }).sec = d.sec;
  for (const a of ans) Object.assign((map[a.d] ||= { sec: 0, n: 0, ok: 0 }), { n: a.n, ok: a.ok });
  let streak = 0; const d = new Date();
  const act = (x) => map[x] && (map[x].n > 0 || map[x].sec >= 120);
  if (!act(dayStr(d))) d.setDate(d.getDate() - 1);
  while (act(dayStr(d))) { streak++; d.setDate(d.getDate() - 1); }
  const tot = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(correct),0) ok FROM attempts WHERE user_id=?').get(uid);
  return { days: map, streak, answered: tot.n, correct: tot.ok, due: db.prepare('SELECT COUNT(*) n FROM cards WHERE user_id=? AND due<=?').get(uid, addDays(0)).n };
}
module.exports = { search, sourceBlock, toChunks, review, mastery, mistakes, stats, addDays, dayStr, BOX };
