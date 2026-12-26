// SQLite storage. One file, owned by you. All tables are scoped by user_id.
// Uses the SQLite built into Node.js (node:sqlite), so nothing has to be compiled on install.
const sqlite = (() => {
  const emit = process.emitWarning;
  process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emit.call(process, w, ...a));
  try { return require('node:sqlite'); } catch { throw new Error(`ALAQSYBA needs Node.js 22.13 or newer (built-in SQLite). This is ${process.version}.`); } finally { process.emitWarning = emit; }
})();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const DATA = process.env.LUMEN_DATA || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA, 'files'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'tmp'), { recursive: true });

const db = new sqlite.DatabaseSync(process.env.LUMEN_DB || path.join(DATA, 'lumen.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
// transaction(fn)() — same call shape as better-sqlite3, with nesting via savepoints.
let depth = 0;
db.transaction = (fn) => (...args) => {
  const sp = 'sp' + depth;
  db.exec(depth ? `SAVEPOINT ${sp}` : 'BEGIN');
  depth++;
  try { const r = fn(...args); depth--; db.exec(depth ? `RELEASE ${sp}` : 'COMMIT'); return r; }
  catch (e) { depth--; db.exec(depth ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK'); throw e; }
};

db.exec(`
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, pass TEXT NOT NULL, created INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER);
CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT, kind TEXT, mime TEXT, size INTEGER, sha256 TEXT, path TEXT, url TEXT, status TEXT, progress REAL DEFAULT 0, units INTEGER, error TEXT, meta TEXT DEFAULT '{}', created INTEGER, updated INTEGER);
CREATE INDEX IF NOT EXISTS documents_user ON documents(user_id);
CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, user_id TEXT NOT NULL, ord INTEGER, loc TEXT, ref TEXT, text TEXT);
CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(doc_id, ord);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(text, content='chunks', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES('delete', old.id, old.text); END;
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, type TEXT, ref_id TEXT, payload TEXT, status TEXT, attempts INTEGER DEFAULT 0, progress REAL DEFAULT 0, message TEXT, log TEXT DEFAULT '', error TEXT, result TEXT, run_after INTEGER DEFAULT 0, created INTEGER, updated INTEGER);
CREATE INDEX IF NOT EXISTS jobs_q ON jobs(status, run_after);
CREATE TABLE IF NOT EXISTS courses(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, data TEXT, created INTEGER, updated INTEGER);
CREATE TABLE IF NOT EXISTS lessons(course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE, lesson_id TEXT, user_id TEXT, data TEXT, updated INTEGER, PRIMARY KEY(course_id, lesson_id));
CREATE TABLE IF NOT EXISTS progress(course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE, lesson_id TEXT, user_id TEXT, data TEXT, updated INTEGER, PRIMARY KEY(course_id, lesson_id));
CREATE TABLE IF NOT EXISTS attempts(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, course_id TEXT, lesson_id TEXT, concept TEXT, correct INTEGER, ms INTEGER, confidence INTEGER, source TEXT, question TEXT, answer TEXT, created INTEGER);
CREATE INDEX IF NOT EXISTS attempts_user ON attempts(user_id, created);
CREATE TABLE IF NOT EXISTS cards(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, course_id TEXT, lesson_id TEXT, kind TEXT, data TEXT, box INTEGER DEFAULT 0, due TEXT, created INTEGER, updated INTEGER);
CREATE INDEX IF NOT EXISTS cards_due ON cards(user_id, due);
CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, course_id TEXT, lesson_id TEXT, title TEXT, mode TEXT, messages TEXT DEFAULT '[]', updated INTEGER);
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT, body TEXT, course_id TEXT, lesson_id TEXT, doc_id TEXT, loc TEXT, updated INTEGER);
CREATE TABLE IF NOT EXISTS usage(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, task TEXT, provider TEXT, model TEXT, in_tok INTEGER, out_tok INTEGER, cost REAL, ok INTEGER, error TEXT, fallback INTEGER DEFAULT 0, ms INTEGER, created INTEGER);
CREATE INDEX IF NOT EXISTS usage_user ON usage(user_id, created);
CREATE TABLE IF NOT EXISTS keys(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT, enc TEXT, hint TEXT, created INTEGER, PRIMARY KEY(user_id, provider));
CREATE TABLE IF NOT EXISTS settings(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data TEXT);
CREATE TABLE IF NOT EXISTS activity(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT, sec INTEGER DEFAULT 0, PRIMARY KEY(user_id, day));
CREATE TABLE IF NOT EXISTS cooldowns(k TEXT PRIMARY KEY, until INTEGER, reason TEXT);
CREATE TABLE IF NOT EXISTS ai_cache(doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, k TEXT, v TEXT, PRIMARY KEY(doc_id, k));
CREATE TABLE IF NOT EXISTS cooldowns(k TEXT PRIMARY KEY, until INTEGER, reason TEXT);
CREATE TABLE IF NOT EXISTS ai_cache(doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, k TEXT, v TEXT, PRIMARY KEY(doc_id, k));
CREATE TABLE IF NOT EXISTS videos(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, data TEXT, updated INTEGER);
`);

// ALAQSYBA is free unless the owner decides otherwise. Settings saved by the first version had paid models on by
// default, so they are switched off once; after that the owner's choice in AI settings stays.
if (db.prepare('PRAGMA user_version').get().user_version < 1) {
  db.exec("UPDATE settings SET data=json_set(data,'$.budget.paidEnabled',json('false'),'$.budget.preferFree',json('true')) WHERE json_valid(data); PRAGMA user_version = 1;");
}

const id = (p = '') => p + crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x');
const now = () => Date.now();
const J = (s, d = null) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };

module.exports = { db, DATA, id, now, J };
