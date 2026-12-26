// A copy of the database and of the key that decrypts saved API keys, once a day, for the last 7 days.
// Uploaded files are not copied: they stay in data/files. To restore: stop ALAQSYBA, copy lumen.db and secret.key
// from data/backups/<date> into data, delete data/lumen.db-wal and data/lumen.db-shm, start ALAQSYBA.
const fs = require('fs'); const path = require('path');
const { db, DATA } = require('./db');
const { dayStr } = require('./core');
const KEEP = 7;
function backup(day = dayStr(new Date())) {
  const root = path.join(DATA, 'backups'), dir = path.join(root, day); if (fs.existsSync(dir)) return false;
  const tmp = dir + '.part'; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  db.prepare('VACUUM INTO ?').run(path.join(tmp, 'lumen.db'));
  const key = path.join(DATA, 'secret.key'); if (fs.existsSync(key)) fs.copyFileSync(key, path.join(tmp, 'secret.key'));
  fs.renameSync(tmp, dir);
  for (const d of fs.readdirSync(root).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x)).sort().slice(0, -KEEP)) fs.rmSync(path.join(root, d), { recursive: true, force: true });
  return true;
}
function start() { const run = () => { try { backup(); } catch (e) { console.error('backup failed:', e.message); } }; run(); return setInterval(run, 3600e3).unref(); }
module.exports = { backup, start };
